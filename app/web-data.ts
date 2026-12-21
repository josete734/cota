import type { Box, Photo, Prediction, Project, Split } from "./domain";
import { type Entry, unzip, zip } from "./zip";
export type ImageRow = Photo & { project: number; boxes: Box[]; digest: string; proposals: Prediction[] };
export function check(value: unknown, reason = "Invalid data."): asserts value {
  if (!value) throw new Error(reason);
}
export function catalog(labels: string[]) {
  check(Array.isArray(labels) && labels.length && labels.length <= 500, "Enter 1 to 500 classes.");
  const seen = new Set<string>();
  for (const label of labels) {
    check(typeof label === "string" && label.length <= 250);
    for (const name of label.split("=")) {
      const key = name.trim().toLowerCase();
      check(key && key.length <= 80 && !seen.has(key), "Classes and aliases must be unique and nonempty.");
      seen.add(key);
    }
  }
  return labels.map((l) =>
    l
      .split("=")
      .map((v) => v.trim())
      .join("="),
  );
}
export function normalized(box: Box, labels: string[]) {
  const { x, y, w, h, label } = box;
  check(
    labels.includes(label) &&
      [x, y, w, h].every(Number.isFinite) &&
      x >= 0 &&
      y >= 0 &&
      w >= 1e-6 &&
      h >= 1e-6 &&
      x + w <= 1.00000001 &&
      y + h <= 1.00000001,
    "Check the class and box boundaries.",
  );
  for (const name of ["polygon", "keypoints"] as const) {
    const points = box[name];
    if (points !== undefined)
      check(
        Array.isArray(points) &&
          points.length >= (name === "polygon" ? 3 : 1) &&
          points.length <= (name === "polygon" ? 512 : 128) &&
          points.every(
            (p) =>
              Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1),
          ) &&
          (name !== "polygon" || new Set(points.map((p) => p.join(","))).size >= 3),
        "Invalid shape.",
      );
  }
  return {
    label,
    x,
    y,
    w,
    h,
    ...(box.ref ? { ref: box.ref } : {}),
    ...(box.polygon ? { polygon: box.polygon } : {}),
    ...(box.keypoints ? { keypoints: box.keypoints } : {}),
  };
}
export function summarize(p: Project, images: ImageRow[]) {
  const rows = images.filter((i) => i.reviewed);
  const groups = new Set(),
    origins: Record<string, number> = {};
  const heat = Array.from({ length: 6 }, () => Array<number>(10).fill(0));
  const classes = p.labels.map((l) => ({ name: l.split("=")[0], train: 0, val: 0, test: 0, images: 0 }));
  const classImages: Record<string, number[]> = Object.fromEntries(classes.map((c) => [c.name, []]));
  const part = () => ({ images: 0, boxes: 0, negative: 0 });
  const counts = { train: part(), val: part(), test: part() };
  const areas = [0, 0, 0],
    negative: number[] = [],
    duplicates: number[] = [],
    tiny: number[] = [];
  let boxes = 0,
    accepted = 0;
  for (const i of rows) {
    const source = i.provenance?.provider || "local";
    origins[source] = (origins[source] || 0) + 1;
    groups.add(i.batch || i.id);
    const count = counts[i.split];
    count.images++;
    count.boxes += i.boxes.length;
    if (!i.boxes.length) {
      negative.push(i.id);
      count.negative++;
    }
    const names = new Set<string>(),
      seen = new Set<string>();
    for (const b of i.boxes) {
      const row = classes.find((c) => c.name === b.label);
      check(row);
      row[i.split]++;
      if (!names.has(b.label)) {
        row.images++;
        classImages[b.label].push(i.id);
      }
      names.add(b.label);
      boxes++;
      if (b.ref) accepted++;
      const area = b.w * b.h;
      areas[area < 0.01 ? 0 : area < 0.1 ? 1 : 2]++;
      heat[Math.min(5, Math.floor((b.y + b.h / 2) * 6))][Math.min(9, Math.floor((b.x + b.w / 2) * 10))]++;
      if (Math.min(b.w * i.width, b.h * i.height) < 4 && tiny.at(-1) !== i.id) tiny.push(i.id);
      const key = JSON.stringify([b.label, ...[b.x, b.y, b.w, b.h].map((v) => v.toFixed(5))]);
      if (seen.has(key) && duplicates.at(-1) !== i.id) duplicates.push(i.id);
      seen.add(key);
    }
  }
  const missing = (part: Split) => classes.filter((c) => !c[part]).map((c) => c.name);
  return {
    total: images.length,
    reviewed: rows.length,
    groups: groups.size,
    boxes,
    accepted,
    origins,
    heat,
    classes,
    classImages,
    areas,
    negative,
    duplicates,
    tiny,
    counts,
    missing: { train: missing("train"), val: missing("val"), test: missing("test") },
    ready: !!(counts.train.boxes && counts.val.boxes),
  };
}
function csv(values: unknown[]) {
  return values
    .map((v) => {
      const s = String(v ?? "");
      return `"${/^[\s]*[=@+-]/.test(s) ? "'" : ""}${s.replaceAll('"', '""')}"`;
    })
    .join(",");
}
function xml(s: string) {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
const parts = ["train", "val", "test"] as const;
export async function exportRows(
  p: Project,
  rows: ImageRow[],
  kind: string,
  photo: (id: number) => Promise<Blob>,
) {
  const images = rows.filter((i) => i.reviewed);
  check(images.length, "Approve images before exporting.");
  const entries: Entry[] = [],
    labels = p.labels.map((l) => l.split("=")[0]);
  const include = (type: string) => kind === "all" || kind === type;
  const sources = ["image,name,group,sha256,provider,title,author,license,source"],
    annotations = ["filename,width,height,class,xmin,ymin,xmax,ymax,source_ref"];
  const manifest = {
    id: p.id,
    name: p.name,
    labels: p.labels,
    images: images.map(({ proposals, ...i }) => i),
  };
  entries.push(["manifest.json", JSON.stringify(manifest)]);
  if (kind === "classify") {
    entries.push([
      "classes.json",
      JSON.stringify(
        Object.fromEntries(labels.map((label, i) => [`class-${String(i).padStart(3, "0")}`, label])),
      ),
    ]);
    for (const i of images) {
      check(
        new Set(i.boxes.map((b) => b.label)).size === 1,
        `Image #${i.id} must have exactly one class for classification.`,
      );
      entries.push([
        `${i.split}/class-${String(labels.indexOf(i.boxes[0].label)).padStart(3, "0")}/${i.id}.jpg`,
        await photo(i.id),
      ]);
    }
    return zip(entries);
  }
  const shapes = kind === "segment" || kind === "obb";
  if (include("yolo") || shapes)
    entries.push([
      "data.yaml",
      `train: images/train\nval: images/val\n${images.some((i) => i.split === "test") ? "test: images/test\n" : ""}names: ${JSON.stringify(labels)}\n`,
    ]);
  for (const split of parts) {
    const coco = {
      images: [] as object[],
      annotations: [] as object[],
      categories: labels.map((name, i) => ({ name, id: i + 1 })),
    };
    for (const i of images.filter((i) => i.split === split)) {
      const { id, width, height, provenance: src } = i;
      const file = `images/${split}/${id}.jpg`;
      entries.push([file, await photo(id)]);
      sources.push(
        csv([
          file,
          i.name,
          i.batch,
          i.digest,
          src?.provider,
          src?.title,
          src?.author,
          src?.license,
          src?.source,
        ]),
      );
      coco.images.push({ id, file_name: file, width, height });
      const lines = [],
        objects = [];
      for (const b of i.boxes) {
        const index = labels.indexOf(b.label),
          x = b.x * width,
          y = b.y * height,
          w = b.w * width,
          h = b.h * height;
        if (shapes) {
          check(
            b.polygon && (kind !== "obb" || b.polygon.length === 4),
            `Image #${id} needs a polygon for each object and four corners for OBB.`,
          );
          lines.push([index, ...b.polygon.flatMap(([u, v]) => [b.x + b.w * u, b.y + b.h * v])].join(" "));
        } else lines.push([index, b.x + b.w / 2, b.y + b.h / 2, b.w, b.h].join(" "));
        annotations.push(csv([file, width, height, b.label, x, y, x + w, y + h, b.ref]));
        coco.annotations.push({
          id: coco.annotations.length + 1,
          image_id: id,
          category_id: index + 1,
          bbox: [x, y, w, h],
          area: b.polygon
            ? (Math.abs(
                b.polygon.reduce(
                  (s, [u, v], k, pts) =>
                    s + u * pts[(k + 1) % pts.length][1] - v * pts[(k + 1) % pts.length][0],
                  0,
                ),
              ) *
                w *
                h) /
              2
            : w * h,
          ...(b.polygon ? { segmentation: [b.polygon.flatMap(([u, v]) => [x + u * w, y + v * h])] } : {}),
          ...(b.keypoints
            ? {
                keypoints: b.keypoints.flatMap(([u, v]) => [x + u * w, y + v * h, 2]),
                num_keypoints: b.keypoints.length,
              }
            : {}),
          iscrowd: 0,
        });
        objects.push(
          `<object><name>${xml(b.label)}</name><bndbox><xmin>${Math.floor(x) + 1}</xmin><ymin>${Math.floor(y) + 1}</ymin><xmax>${Math.min(width, Math.ceil(x + w))}</xmax><ymax>${Math.min(height, Math.ceil(y + h))}</ymax></bndbox></object>`,
        );
      }
      if (!i.boxes.length) annotations.push(csv([file, width, height, "", "", "", "", "", ""]));
      if (include("yolo") || shapes) entries.push([`labels/${split}/${id}.txt`, lines.join("\n")]);
      if (include("voc"))
        entries.push([
          `Annotations/${split}/${id}.xml`,
          `<annotation><filename>${id}.jpg</filename><size><width>${width}</width><height>${height}</height><depth>3</depth></size>${objects.join("")}</annotation>`,
        ]);
    }
    if (include("coco") && coco.images.length)
      entries.push([`instances_${split}.json`, JSON.stringify(coco)]);
  }
  entries.push(["sources.csv", sources.join("\n")]);
  if (include("csv")) entries.push(["annotations.csv", annotations.join("\n")]);
  return zip(entries);
}
export async function readDataset(blob: Blob, p: Project, kind: string) {
  check(blob.size <= 160 * 1024 ** 2, "ZIP exceeds 160 MiB.");
  const files = await unzip(blob),
    labels = p.labels.map((r) => r.split("=")[0]);
  const alias = (s: string) => {
    const index = p.labels.findIndex((v) => v.toLowerCase().split("=").includes(s?.toLowerCase().trim()));
    check(index >= 0, `Add “${s}” to the project classes.`);
    return labels[index];
  };
  const items: { name: string; blob: Blob; split?: Split; boxes: Box[]; width?: number; height?: number }[] =
    [];
  const splitOf = (name: string) => parts.find((s) => name.split("/").includes(s));
  if (kind === "yolo") {
    const classes = await files.get("classes.txt")?.text();
    const yaml = await files.get("data.yaml")?.text();
    const inline = yaml?.match(/^names:\s*(\[.*\])/m)?.[1];
    check(!yaml || classes || inline, "Add classes.txt or use a JSON list for names in data.yaml.");
    const list: string[] = classes ? classes.trim().split(/\r?\n/) : inline ? JSON.parse(inline) : labels;
    for (const [name, blob] of files) {
      if (!/^images\/.+\.(jpg|jpeg|png|webp)$/i.test(name)) continue;
      const raw = await files.get(name.replace(/^images\//, "labels/").replace(/\.[^.]+$/, ".txt"))?.text();
      const boxes = (raw?.trim() ? raw.trim().split(/\r?\n/) : []).map((line) => {
        const numbers = line.trim().split(/\s+/).map(Number);
        const [index, cx, cy, w, h] = numbers;
        check(numbers.length === 5 && Number.isInteger(index) && list[index]);
        return normalized(
          {
            label: alias(list[index]),
            x: cx - w / 2 >= -1e-8 ? Math.max(0, cx - w / 2) : -1,
            y: cy - h / 2 >= -1e-8 ? Math.max(0, cy - h / 2) : -1,
            w,
            h,
          },
          labels,
        );
      });
      items.push({ name: name.split("/").at(-1) || name, blob, boxes, split: splitOf(name) });
    }
  } else {
    for (const [name, data] of files) {
      if (!name.endsWith(".json") || name === "manifest.json") continue;
      const doc = JSON.parse(await data.text());
      if (!Array.isArray(doc.categories) || !Array.isArray(doc.images) || !Array.isArray(doc.annotations))
        continue;
      const classes = new Map<number, string>(
        doc.categories.map((c: { id: number; name: string }) => [c.id, alias(c.name)]),
      );
      const annotations = new Map<number, Box[]>();
      const dimensions = new Map<number, { width: number; height: number }>(
        doc.images.map((i: { id: number }) => [i.id, i]),
      );
      for (const a of doc.annotations) {
        const size = dimensions.get(a.image_id),
          label = classes.get(a.category_id);
        check(size && label && a.bbox?.length === 4);
        const [x, y, w, h] = a.bbox;
        function relative(raw: number[], stride: number) {
          const points: [number, number][] = [];
          for (let k = 0; k < raw.length; k += stride)
            if (stride === 2 || raw[k + 2] > 0)
              points.push([
                Math.min(1, Math.max(0, (raw[k] - x) / w)),
                Math.min(1, Math.max(0, (raw[k + 1] - y) / h)),
              ]);
          return points;
        }
        const polygon =
          Array.isArray(a.segmentation) && a.segmentation.length === 1 && Array.isArray(a.segmentation[0])
            ? relative(a.segmentation[0], 2)
            : undefined;
        const keypoints = Array.isArray(a.keypoints) ? relative(a.keypoints, 3) : undefined;
        const boxes = annotations.get(a.image_id) || [];
        boxes.push(
          normalized(
            {
              label,
              x: x / size.width,
              y: y / size.height,
              w: w / size.width,
              h: h / size.height,
              polygon,
              keypoints: keypoints?.length ? keypoints : undefined,
            },
            labels,
          ),
        );
        annotations.set(a.image_id, boxes);
      }
      for (const i of doc.images) {
        const filename = String(i.file_name);
        const b = files.get(filename) || files.get(`images/${filename}`);
        check(b, "COCO image missing.");
        items.push({
          name: filename.split("/").at(-1) || filename,
          blob: b,
          split: splitOf(filename),
          boxes: annotations.get(i.id) || [],
          width: i.width,
          height: i.height,
        });
      }
    }
  }
  check(items.length, "Missing images or incorrect ZIP format.");
  return items;
}
