import type { Box, Config, Job, Photo, Project, Split } from "./domain";
import { bounds, geographicObjects, tileRaster } from "./geo";
import { catalog, check, exportRows, type ImageRow, normalized, readDataset, summarize } from "./web-data";
import { askModel, getSource, search, validateService } from "./web-services";
import { type Entry, hash, unzip, zip } from "./zip";

type RecordSet = {
  next: number;
  versions?: { id: number; project: number; name: string; created: string; images: number }[];
  projects: Project[];
  images: ImageRow[];
  jobs: (Job & { project: number; heartbeat?: number })[];
};
let db: IDBDatabase;
const controllers = new Map<number, AbortController>();
export function connect(account: string) {
  check(account, "Invalid session.");
  return new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open(`cota-v1-${account}`, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("studio");
    opening.onsuccess = () => {
      db = opening.result;
      resolve();
    };
    opening.onerror = () => reject(new Error("Enable storage in this browser."));
  });
}
function read<T>(key: string) {
  return new Promise<T>((resolve, reject) => {
    const entry = db.transaction("studio").objectStore("studio").get(key);
    entry.onsuccess = () => resolve(entry.result);
    entry.onerror = () => reject(entry.error);
  });
}
export async function readImage(id: number, thumb = false) {
  const result = await read<Blob>(`${thumb ? "thumb" : "image"}-${id}`);
  check(result, "Image not found.");
  return result;
}
async function metadata(): Promise<RecordSet> {
  return (await read<RecordSet>("metadata")) || { next: 1, projects: [], images: [], jobs: [] };
}
// A single read/write transaction checks the latest image version and commits its blobs atomically.
function update<T>(fn: (data: RecordSet, store: IDBObjectStore) => T) {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("studio", "readwrite");
    const store = tx.objectStore("studio"),
      req = store.get("metadata");
    let value: T;
    tx.onabort = () => reject(new Error("Could not save your work. Check available browser storage."));
    tx.oncomplete = () => resolve(value);
    req.onsuccess = () => {
      try {
        const state: RecordSet = req.result || { next: 1, projects: [], images: [], jobs: [] };
        value = fn(state, store);
        store.put(state, "metadata");
      } catch (error) {
        reject(error);
        tx.abort();
      }
    };
  });
}
function project(data: RecordSet, id: number) {
  const p = data.projects.find((item) => item.id === id);
  check(p, "Project not found.");
  return p;
}
function create(name: string, labels: string[]) {
  check(name?.trim() && name.length <= 80, "Enter a project name.");
  const rules = catalog(labels);
  return update((d) => {
    const id = d.next++;
    d.projects.unshift({
      name: name.trim(),
      labels: rules,
      id,
      total: 0,
      approved: 0,
      boxes: 0,
      cover: null,
      description: "",
      favorite: 0,
      archived: 0,
    });
    return { id };
  });
}
async function jpeg(bitmap: ImageBitmap, n: number) {
  const canvas = document.createElement("canvas"),
    ratio = Math.min(1, n / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
  const ctx = canvas.getContext("2d");
  check(ctx);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Unsupported image."))),
      "image/jpeg",
      0.94,
    ),
  );
}
type Input = {
  preserve?: boolean;
  name: string;
  blob: Blob;
  batch?: string;
  boxes?: Box[];
  split?: Split;
  reviewed?: boolean;
  provenance?: Photo["provenance"];
  width?: number;
  height?: number;
};
async function prepare(input: Input) {
  check(input.blob.size <= 32 * 1024 ** 2, "Each image must be 32 MiB or smaller.");
  const head = new Uint8Array(await input.blob.slice(0, 12).arrayBuffer());
  check(
    (head[0] === 255 && head[1] === 216) ||
      (head[0] === 137 && head[1] === 80) ||
      String.fromCharCode(...head.slice(8)) === "WEBP",
    "Choose JPG, PNG or WebP files.",
  );
  const bitmap = await createImageBitmap(input.blob);
  try {
    const { width, height } = bitmap;
    check(
      width * height <= 36_000_000 &&
        (!input.width || input.width === width) &&
        (!input.height || input.height === height),
      "Invalid dimensions or more than 36 megapixels.",
    );
    const photo = input.preserve ? input.blob : await jpeg(bitmap, Infinity),
      thumb = await jpeg(bitmap, 260),
      digest = await hash(photo);
    return { ...input, width, height, photo, thumb, digest };
  } finally {
    bitmap.close();
  }
}
function groupConflict(groups: Map<string, Split>, batch: string, split?: Split) {
  return batch && split && groups.has(batch) && groups.get(batch) !== split;
}
async function add(
  pid: number,
  inputs: Input[],
  restore?: { name: string; labels: string[]; description: string },
) {
  const prepared: Awaited<ReturnType<typeof prepare>>[] = [];
  for (const input of inputs) prepared.push(await prepare(input));
  return update((d, store) => {
    if (restore) {
      pid = d.next++;
      d.projects.unshift({
        id: pid,
        ...restore,
        total: 0,
        approved: 0,
        boxes: 0,
        cover: null,
        archived: 0,
        favorite: 0,
      });
    }
    const p = project(d, pid),
      names = p.labels.map((l) => l.split("=")[0]);
    const existing = d.images.filter((i) => i.project === pid);
    const known = new Set(existing.map((i) => i.digest)),
      groups = new Map(existing.filter((i) => i.batch).map((i) => [i.batch, i.split]));
    let n = groups.size + existing.filter((i) => !i.batch).length;
    let added = 0,
      duplicates = 0,
      boxes = 0;
    for (const entry of prepared) {
      const { digest, name, width, height, batch = "", provenance } = entry;
      check(!groupConflict(groups, batch, entry.split), "All images in a group must use the same split.");
      if (provenance?.provider === "orthophoto") {
        const prior = existing.find((i) => i.batch === batch);
        check(
          !prior || JSON.stringify(prior.provenance?.grid) === JSON.stringify(provenance.grid),
          "This orthophoto already has different bounds or tile size. Use a new project.",
        );
        if (
          existing.some(
            (i) =>
              i.batch === batch && JSON.stringify(i.provenance?.offset) === JSON.stringify(provenance.offset),
          )
        ) {
          duplicates++;
          continue;
        }
      }
      if (known.has(digest)) {
        duplicates++;
        continue;
      }
      const group = groups.get(batch);
      const split =
        group ||
        entry.split ||
        (["train", "val", "train", "train", "train", "train", "val", "train", "train", "test"] as const)[
          n % 10
        ];
      if (!group) n++;
      if (batch) groups.set(batch, split);
      const id = d.next++,
        checked = (entry.boxes || []).map((b) => normalized(b, names));
      check(checked.length <= 5000);
      d.images.push({
        project: pid,
        id,
        digest,
        name,
        width,
        height,
        batch,
        provenance,
        reviewed: Number(!!entry.reviewed),
        version: 0,
        split,
        boxes: checked,
        count: checked.length,
        predictions: 0,
        proposals: [],
      });
      known.add(digest);
      store.put(entry.photo, `image-${id}`);
      store.put(entry.thumb, `thumb-${id}`);
      added++;
      boxes += checked.length;
    }
    return { id: pid, added, duplicates, boxes, duplicate: duplicates > 0 };
  });
}
export async function backup(id: number) {
  const d = await metadata(),
    p = project(d, id);
  const rows = d.images.filter((i) => i.project === id);
  const files: Entry[] = [
    [
      "project.json",
      JSON.stringify({
        format: "cota-web-1",
        name: p.name,
        description: p.description,
        labels: p.labels,
        images: rows.map(({ proposals, ...row }) => row),
      }),
    ],
  ];
  for (const row of rows) files.push([`photos/${row.id}.jpg`, await readImage(row.id)]);
  const data = await zip(files);
  check(
    data.size <= 512 * 1024 * 1024 && files.length <= 10000,
    "The backup exceeds 512 MiB or 10,000 files.",
  );
  return data;
}
export async function restore(file: File) {
  const files = await unzip(file);
  const raw = files.get("project.json");
  check(raw, "Choose a Cota project backup.");
  const data = JSON.parse(await raw.text());
  check(
    data.format === "cota-web-1" &&
      Array.isArray(data.images) &&
      typeof data.name === "string" &&
      data.name.trim() &&
      typeof data.description === "string",
  );
  const labels = catalog(data.labels);
  const inputs: Input[] = [];
  for (const row of data.images as ImageRow[]) {
    const blob = files.get(`photos/${row.id}.jpg`);
    check(
      blob &&
        typeof row.name === "string" &&
        typeof row.batch === "string" &&
        ["train", "val", "test"].includes(row.split) &&
        Array.isArray(row.boxes),
    );
    check((await hash(blob)) === row.digest, "Image does not match the backup.");
    if (row.provenance) {
      const src = row.provenance;
      if (src.provider === "orthophoto") {
        bounds(src.bounds);
        check(
          src.offset?.length === 2 &&
            src.offset.every((v) => Number.isSafeInteger(v) && v >= 0) &&
            src.grid?.length === 5 &&
            /^[a-f0-9]{64}$/.test(src.originalSha256 || ""),
          "Invalid tile metadata.",
        );
        bounds(src.grid.slice(1));
      }
      check(
        ["commons", "met", "synthetic", "orthophoto"].includes(src.provider) &&
          typeof src.source === "string" &&
          (!src.source ||
            /^https:\/\/(commons[.]wikimedia[.]org|www[.]metmuseum[.]org)\//.test(src.source)) &&
          [src.title, src.license, src.author].every((v) => typeof v === "string"),
      );
    }
    inputs.push({
      blob: new Blob([blob], { type: "image/jpeg" }),
      preserve: true,
      name: row.name,
      batch: row.batch,
      split: row.split,
      boxes: row.boxes.map(({ x, y, w, h, label, polygon, keypoints }) => ({
        x,
        y,
        w,
        h,
        label,
        polygon,
        keypoints,
      })),
      reviewed: row.reviewed === 1,
      provenance: row.provenance,
    });
  }
  return add(0, inputs, {
    name: data.name.slice(0, 80),
    description: data.description.slice(0, 180),
    labels,
  });
}
async function sample() {
  const labels = ["Circle", "Triangle", "Square", "Star"];
  const rows: Input[] = [];
  const palette = ["#e35433", "#1f6856", "#326292", "#c4841b", "#a25284"];
  let seed = 72;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 60; i++) {
    const canvas = document.createElement("canvas");
    canvas.width = 600;
    canvas.height = 400;
    const ctx = canvas.getContext("2d");
    check(ctx);
    ctx.fillStyle = ["#f7ecdb", "#dce6e8", "#d2e7db"][i % 3];
    ctx.fillRect(0, 0, 600, 400);
    ctx.fillStyle = "#a5b8bc";
    for (let x = i % 20; x < 600; x += 20) for (let y = i % 17; y < 400; y += 20) ctx.fillRect(x, y, 1, 1);
    const boxes: Box[] = [],
      cells = [0, 1, 2, 3, 4, 5];
    const count = i % 10 === 5 ? 0 : 3 + Number(i < 37);
    for (let j = 0; j < count; j++) {
      const k = Math.floor(rand() * 4),
        cell = cells.splice(Math.floor(rand() * cells.length), 1)[0],
        r = 24 + rand() * 53;
      const x = (cell % 3) * 200 + 85 + rand() * 30,
        y = Math.floor(cell / 3) * 200 + 85 + rand() * 30;
      ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
      ctx.beginPath();
      const xs: number[] = [],
        ys: number[] = [];
      if (!k) ctx.arc(x, y, r, 0, 2 * Math.PI);
      else if (k === 2) ctx.rect(x - r, y - r, 2 * r, 2 * r);
      else {
        const n = k === 1 ? 3 : 10,
          angle = rand() * 6.28;
        for (let v = 0; v < n; v++) {
          const a = angle + (v * 2 * Math.PI) / n,
            t = n === 10 && v % 2 ? r * 0.48 : r;
          xs.push(x + Math.cos(a) * t);
          ys.push(y + Math.sin(a) * t);
          ctx.lineTo(xs[v], ys[v]);
        }
      }
      ctx.fill();
      const left = xs.length ? Math.min(...xs) : x - r,
        top = ys.length ? Math.min(...ys) : y - r;
      boxes.push({
        label: labels[k],
        x: left / 600,
        y: top / 400,
        w: ((xs.length ? Math.max(...xs) : x + r) - left) / 600,
        h: ((ys.length ? Math.max(...ys) : y + r) - top) / 400,
      });
    }
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not create the sample project.")))),
    );
    rows.push({
      name: `shape-${i + 1}.png`,
      blob,
      boxes,
      reviewed: true,
      provenance: { provider: "synthetic", title: "Cota · Browser", source: "", license: "", author: "" },
    });
  }
  return add(0, rows, { name: "Shapes · Synthetic", labels, description: "" });
}
export async function exportData(id: number, kind: string) {
  const d = await metadata();
  return exportRows(
    project(d, id),
    d.images.filter((i) => i.project === id),
    kind,
    readImage,
  );
}
type Payload = {
  project: number;
  name: string;
  labels: string[];
  changes: Partial<Project>;
  version: number;
  id: number;
  boxes: Box[];
  reviewed: boolean;
  split: Split;
  configs: Config[];
  relayCount?: number;
  scope: string;
  job: number;
  provider: string;
  term: string;
  mode?: "prefix";
  page: number;
  revision: string;
  confirmed: boolean;
};
async function predict(args: Payload, data: RecordSet) {
  const p = project(data, args.project);
  const selected = data.images.filter(
    (i) =>
      i.project === p.id &&
      (args.scope === "current" ? i.id === args.id : args.scope === "all" || !i.reviewed),
  );
  check(
    selected.length && args.configs.length && args.configs.length <= 6,
    "Choose images and models first.",
  );
  const authorized = args.relayCount === selected.length;
  for (const config of args.configs) validateService(config, authorized);
  const ids = await update((d) =>
    args.configs.map((c) => {
      const id = d.next++;
      d.jobs.unshift({
        id,
        project: p.id,
        kind: "predict",
        status: "running",
        heartbeat: Date.now(),
        source: `${c.kind} · ${c.model}`,
        done: 0,
        total: selected.length,
        errors: 0,
        created: new Date().toISOString().slice(0, 19).replace("T", " "),
        message: "",
      });
      return id;
    }),
  );
  args.configs.forEach((c, k) => {
    const controller = new AbortController(),
      id = ids[k];
    controllers.set(id, controller);
    async function run() {
      for (const image of selected) {
        if (
          controller.signal.aborted ||
          (await metadata()).jobs.find((j) => j.id === id)?.status !== "running"
        )
          break;
        let boxes: Box[] = [],
          error = "";
        try {
          const bitmap = await createImageBitmap(await readImage(image.id));
          try {
            boxes = await askModel(c, p.labels, await jpeg(bitmap, 1800), controller.signal, authorized);
          } finally {
            bitmap.close();
          }
        } catch (e) {
          error = (e as Error).message;
        }
        await update((d) => {
          const job = d.jobs.find((j) => j.id === id),
            photo = d.images.find((i) => i.id === image.id);
          if (!job || !photo || job.status !== "running") return;
          photo.proposals.unshift({ job: id, source: job.source, boxes, error });
          photo.predictions++;
          job.done++;
          job.heartbeat = Date.now();
          if (error) {
            job.message = error;
            job.errors++;
          }
          if (job.done === job.total || error.startsWith("HTTP 4"))
            job.status = job.errors === job.done ? "error" : job.errors ? "partial" : "done";
        });
        if (error.startsWith("HTTP 4")) break;
      }
    }
    run()
      .catch(() =>
        update((d) => {
          const job = d.jobs.find((j) => j.id === id);
          if (job) job.status = "error";
        }),
      )
      .finally(() => controllers.delete(id));
  });
  return { jobs: ids };
}
async function studio(
  args: Payload & {
    action: string;
    confirm: boolean;
    edits: { id: number; version: number; reviewed: boolean }[];
  },
) {
  const pid = args.project;
  const data = await metadata(),
    p = project(data, pid),
    rows = data.images.filter((i) => i.project === pid);
  const versions = (data.versions || []).filter((v) => v.project === pid);
  if (args.action === "audit_dataset") {
    const coverage = p.labels.map((l) => ({ label: l.split("=")[0], train: 0, val: 0, test: 0 }));
    const counts = new Map(coverage.map((r) => [r.label, r]));
    for (const i of rows)
      if (i.reviewed)
        for (const label of new Set(i.boxes.map((b) => b.label))) {
          const c = counts.get(label);
          if (c) c[i.split]++;
        }
    return {
      coverage,
      images: rows.length,
      pending: rows.filter((i) => !i.reviewed).length,
      trainClasses: coverage.filter((i) => i.train).length,
      sharedClasses: coverage.filter((i) => i.train && i.val).length,
      noExamples: coverage.filter((i) => !i.train && !i.val && !i.test).map((i) => i.label),
      trainOnly: coverage.filter((i) => i.train && !i.val).map((i) => i.label),
    };
  }
  if (args.action === "versions") return { items: versions };
  if (args.action === "restore_version" || args.action === "diff_versions") {
    const version = versions.find((v) => v.id === args.version);
    check(version);
    const saved = await read<{ labels: string[]; rows: ImageRow[] }>(`version-${version.id}`);
    check(saved);
    const previous = new Map(saved.rows.map((i) => [i.id, i]));
    if (args.action === "diff_versions") {
      const changed = (k: keyof ImageRow) =>
        rows
          .filter(
            (i) => previous.has(i.id) && JSON.stringify(previous.get(i.id)?.[k]) !== JSON.stringify(i[k]),
          )
          .map((i) => i.id);
      return {
        added: rows.filter((i) => !previous.has(i.id)).map((i) => i.id),
        split: changed("split"),
        boxes: changed("boxes"),
        reviewed: changed("reviewed"),
      };
    }
    check(args.confirm === true && args.name.trim() && args.name.length <= 80);
    const files = await Promise.all(
      saved.rows.map(async (i) => [await readImage(i.id), await readImage(i.id, true)]),
    );
    return update((d, store) => {
      const id = d.next++;
      d.projects.unshift({ ...p, id, name: args.name, labels: saved.labels, archived: 0, favorite: 0 });
      saved.rows.forEach((i, n) => {
        const iid = d.next++;
        d.images.push({ ...i, id: iid, project: id, version: 0 });
        store.put(files[n][0], `image-${iid}`);
        store.put(files[n][1], `thumb-${iid}`);
      });
      return { project: id };
    });
  }
  check(args.confirm === true);
  check(
    ["create_version", "batch_review"].includes(args.action),
    "Use the local edition for this operation.",
  );
  return update((d, store) => {
    const rows = d.images.filter((i) => i.project === pid);
    const name = args.action === "create_version" ? args.name.trim() : "Before batch review";
    check(name && name.length <= 80);
    const id = d.next++;
    const snapshot = rows.map((i) => ({
      ...i,
      proposals: [],
      predictions: 0,
      boxes: i.boxes.map(({ ref: _ref, ...b }) => b),
    }));
    store.put({ rows: snapshot, labels: project(d, pid).labels }, `version-${id}`);
    d.versions ??= [];
    d.versions.unshift({ id, project: pid, name, created: new Date().toISOString(), images: rows.length });
    if (args.action === "batch_review") {
      check(args.edits.length > 0 && args.edits.length <= 200);
      for (const edit of args.edits) {
        const row = rows.find((i) => i.id === edit.id);
        check(
          row && row.version === edit.version && typeof edit.reviewed === "boolean",
          "Selection changed. Refresh first.",
        );
        row.reviewed = Number(edit.reviewed);
        row.version++;
      }
    }
    return { version: id, checkpoint: id };
  });
}

async function sampleVideo(pid: number, file: File, interval: number, limit: number, change: number) {
  check(
    file.size <= 160 * 1024 ** 2 &&
      interval >= 0.1 &&
      interval <= 600 &&
      Number.isInteger(limit) &&
      limit > 0 &&
      limit <= 300,
    "Check video size and sampling settings.",
  );
  const video = document.createElement("video"),
    canvas = document.createElement("canvas"),
    ctx = canvas.getContext("2d");
  check(ctx);
  video.muted = true;
  video.playsInline = true;
  const wait = (event: string) =>
    new Promise<void>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        video.removeEventListener(event, onload);
        video.removeEventListener("error", fail);
      };
      const onload = () => {
        done();
        resolve();
      };
      const fail = () => {
        done();
        reject(new Error("Cannot decode this video in your browser."));
      };
      const timer = setTimeout(fail, 15000);
      video.addEventListener(event, onload);
      video.addEventListener("error", fail);
    });
  const url = URL.createObjectURL(file);
  try {
    const ready = wait("loadeddata");
    video.src = url;
    await ready;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    check(canvas.width * canvas.height <= 36000000 && Number.isFinite(video.duration));
    const batch = `video-${(await hash(file)).slice(0, 20)}`;
    const preview = document.createElement("canvas");
    preview.width = 48;
    preview.height = 32;
    const small = preview.getContext("2d", { willReadFrequently: true });
    check(small && change >= 0 && change <= 1);
    let last: Uint8ClampedArray | undefined;
    let added = 0,
      skipped = 0;
    for (let n = 0; n < limit && n * interval < video.duration; n++) {
      if (n) {
        const seek = wait("seeked");
        video.currentTime = n * interval;
        await seek;
      }
      if (change) {
        small.drawImage(video, 0, 0, 48, 32);
        const frame = small.getImageData(0, 0, 48, 32).data;
        if (last) {
          let total = 0;
          for (let k = 0; k < frame.length; k++) if (k % 4 !== 3) total += Math.abs(frame[k] - last[k]);
          if (total / (48 * 32 * 3 * 255) < change) {
            skipped++;
            continue;
          }
        }
        last = frame;
      }
      ctx.drawImage(video, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Frame encoding failed."))),
          "image/jpeg",
          0.96,
        ),
      );
      const result = await add(pid, [
        { blob, batch, name: `${batch}-${Math.round(n * interval * 1000)}.jpg` },
      ]);
      added += result.added;
    }
    return { added, skipped };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

export async function request(url: string, body: unknown) {
  const [action, query] = url.split("?"),
    q = new URLSearchParams(query),
    args = body as Payload;
  const pid = Number(q.get("project") || args?.project),
    id = Number(q.get("id") || args?.id);
  if (action === "studio") return studio(body as Parameters<typeof studio>[0]);
  if (action === "geojson")
    return geographicObjects((await metadata()).images.filter((i) => i.project === pid));
  if (action === "import-raster")
    return add(
      pid,
      await tileRaster(body as File, Number(q.get("size")), JSON.parse(q.get("bounds") || "null")),
    );
  if (action === "import-video")
    return sampleVideo(
      pid,
      body as File,
      Number(q.get("interval")),
      Number(q.get("limit")),
      Number(q.get("change")),
    );
  if (action === "project") return create(args.name, args.labels);
  if (action === "sample") return sample();
  if (action === "upload")
    return add(pid, [{ blob: body as File, name: q.get("name") || "Image", batch: q.get("batch") || "" }]);
  if (action === "library") return search(args.provider, args.term, args.page, args.mode);
  if (action === "library-import") {
    check(args.confirmed);
    return add(pid, [await getSource(args.provider, id, args.revision)]);
  }
  if (action === "review")
    return update((d) => {
      const row = d.images.find((i) => i.id === id);
      check(
        row && row.version === args.version,
        "This image changed in another tab. Reopen it before saving.",
      );
      const names = project(d, row.project).labels.map((l) => l.split("=")[0]);
      check(["train", "test", "val"].includes(args.split) && args.boxes.length <= 5000);
      row.boxes = args.boxes.map((b) => normalized(b, names));
      row.count = row.boxes.length;
      row.reviewed = Number(args.reviewed);
      row.version++;
      if (row.batch && row.split !== args.split)
        for (const other of d.images) {
          if (other.id !== id && other.project === row.project && other.batch === row.batch) {
            other.split = args.split;
            other.version++;
          }
        }
      row.split = args.split;
    });
  if (action === "configure" || action === "labels")
    return update((d) => {
      const p = project(d, pid);
      if (action === "labels") {
        const rules = catalog(args.labels);
        check(
          p.labels.every((r, i) => r.split("=")[0] === rules[i]?.split("=")[0]),
          "Keep the existing classes in their original order.",
        );
        p.labels = rules;
      } else {
        const c = args.changes;
        if (c.name !== undefined) {
          check(c.name.trim() && c.name.length <= 80, "Invalid name.");
          p.name = c.name.trim();
        }
        if (c.description !== undefined) p.description = c.description.slice(0, 180);
        if ("archived" in c) p.archived = Number(!!c.archived);
        if ("favorite" in c) p.favorite = Number(!!c.favorite);
      }
      return { id: pid };
    });
  if (action === "stop") {
    controllers.get(args.job)?.abort();
    return update((d) => {
      const job = d.jobs.find((j) => j.id === args.job);
      if (job) job.status = "stopped";
    });
  }
  const d = await metadata();
  if (action === "projects")
    return d.projects.map((p) => {
      const rows = d.images.filter((i) => i.project === p.id);
      return {
        ...p,
        total: rows.length,
        approved: rows.filter((i) => i.reviewed).length,
        cover: rows[0]?.id || null,
        boxes: rows.reduce((n, i) => n + i.count, 0),
      };
    });
  if (action === "predict") return predict(args, d);
  if (action === "detail") {
    const image = d.images.find((i) => i.id === id);
    check(image);
    return { image, predictions: image.proposals };
  }
  const p = project(d, pid),
    rows = d.images.filter((i) => i.project === pid);
  if (action === "list") {
    const expired = (job: (typeof d.jobs)[number]) =>
      job.status === "running" && job.project === pid && (job.heartbeat ?? 0) < Date.now() - 120000;
    if (d.jobs.some(expired))
      d.jobs = await update((state) => {
        for (const job of state.jobs.filter(expired)) {
          job.status = "stopped";
          job.message = "This tab stopped processing the batch. Completed predictions are still available.";
        }
        return state.jobs;
      });
    return {
      images: rows,
      models: ["yolo26n.pt", "yolo11n.pt"],
      jobs: d.jobs.filter((j) => j.project === pid),
    };
  }
  if (action === "summary") return summarize(p, rows);
  if (action === "import-zip") return add(pid, await readDataset(body as Blob, p, q.get("format") || "yolo"));
  throw new Error("This action requires the local service.");
}
