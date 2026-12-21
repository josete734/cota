import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPackage, parseResult } from "../app/colab";
import { initial, type Project } from "../app/domain";
import { bounds, geographicObjects } from "../app/geo";
import { comparisonRows } from "../app/metrics";
import { publicModelConfigs } from "../app/preferences";
import { catalog, exportRows, type ImageRow, normalized, readDataset, summarize } from "../app/web-data";
import { askModel, validateService } from "../app/web-services";
import { unzip, zip } from "../app/zip";

const p: Project = {
  id: 1,
  name: "Field test",
  labels: ["Ave=bird", "Gato=cat"],
  favorite: 0,
  archived: 0,
  description: "",
  cover: 2,
  total: 2,
  approved: 2,
  boxes: 2,
};
const image: ImageRow = {
  id: 2,
  project: 1,
  version: 0,
  digest: "abc",
  name: "location-private.jpg",
  batch: "private",
  width: 100,
  height: 100,
  split: "train",
  reviewed: 1,
  count: 1,
  proposals: [],
  predictions: 0,
  boxes: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4, label: "Ave" }],
};
const rows: ImageRow[] = [image, { ...image, id: 3, batch: "", split: "val" }];
const photo = () => Promise.resolve(new Blob(["jpeg-test"]));
describe("browser vision providers", () => {
  const nan = {
    ...initial,
    kind: "nan" as const,
    model: "qwen3.8-flash",
    key: "sk-example",
    url: "https://invalid.test",
  };
  const signal = new AbortController().signal;
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("only sends QDivZero to the session-bound relay after explicit approval", async () => {
    const config = { ...nan, kind: "qdivzero" as const, model: "unlimited:qwen/qwen-3.8-27b" };
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ boxes: [{ label: "Ave", box_2d: [200, 100, 600, 400] }] }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(askModel(config, p.labels, await photo(), signal)).rejects.toThrow("Confirm");
    expect(() => validateService({ ...config, model: "../bad" }, true)).toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(await askModel(config, p.labels, await photo(), signal, true)).toEqual(image.boxes);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/qdivzero");
    expect(init).toMatchObject({
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { Authorization: "Bearer sk-example", "X-Cota-Relay": "qdivzero" },
    });
    expect(JSON.parse(String(init.body))).toEqual({
      model: config.model,
      labels: ["Ave", "Gato"],
      image: "anBlZy10ZXN0",
    });
    vi.stubGlobal("fetch", async () => new Response("private", { status: 401 }));
    await expect(askModel(config, p.labels, await photo(), signal, true)).rejects.toThrow(
      "session has expired",
    );
  });
  it("uses NaN directly, omits cookies and separates the key from the prompt", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({
        model: nan.model,
        choices: [{ message: { content: '[{"label":"bird","box_2d":[200,100,600,400]}]' } }],
      }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await askModel(nan, p.labels, await photo(), signal)).toEqual(image.boxes);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.nan.builders/v1/chat/completions");
    expect(init).toMatchObject({
      credentials: "omit",
      redirect: "error",
      headers: { Authorization: "Bearer sk-example" },
    });
    expect(String(init.body)).not.toContain(nan.key);
    expect(JSON.parse(String(init.body)).messages[0].content[1].image_url.url).toBe(
      "data:image/jpeg;base64,anBlZy10ZXN0",
    );
  });
  it("blocks platform tokens, unsupported models and misattributed results", async () => {
    for (const bad of [
      { key: "nan_pat_example" },
      { model: "glm5.3" },
      { model: "../bad" },
      { kind: "detector" as const },
    ]) {
      expect(() => validateService({ ...nan, ...bad })).toThrow();
    }
    vi.stubGlobal("fetch", async () => Response.json({ model: "fallback", choices: [] }));
    await expect(askModel(nan, p.labels, await photo(), signal)).rejects.toThrow("different model");
    vi.stubGlobal("fetch", async () => new Response(nan.key, { status: 401 }));
    await expect(askModel(nan, p.labels, await photo(), signal)).rejects.toThrow(
      /^HTTP 401\. Check your key, model and quota\.$/,
    );
  });
});
describe("model preferences", () => {
  it("persists model choices without API keys or malformed entries", () => {
    const result = publicModelConfigs([
      { ...initial, kind: "nan", model: "glm5.3-flash", key: "private-secret" },
      { ...initial, kind: "unknown", key: "also-private" },
      null,
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ kind: "nan", model: "glm5.3-flash", key: "" });
    expect(JSON.stringify(result)).not.toContain("private");
  });
});

describe("browser studio", () => {
  it("tracks distribution, empty scenes, tiny and duplicate boxes without counting drafts", () => {
    const data = summarize(p, [
      ...rows,
      { ...image, id: 4, reviewed: 0 },
      { ...image, id: 5, split: "test", boxes: [] },
      { ...image, id: 6, boxes: [...image.boxes, ...image.boxes, { ...image.boxes[0], w: 0.01 }] },
    ]);
    expect(data.ready).toBe(true);
    expect(data.negative).toEqual([5]);
    expect(data.tiny).toEqual([6]);
    expect(data.duplicates).toEqual([6]);
    expect(data.boxes).toBe(5);
    expect(data.classImages.Ave).toEqual([2, 3, 6]);
    expect(data.classImages.Gato).toEqual([]);
    expect(data.missing.val).toEqual(["Gato"]);
  });
  it("compares validation and holdout metrics across two runs", () => {
    const result = (map: number) => ({ precision: 0.5, recall: 0.6, map50: 0.7, map, classes: [] });
    const left = { series: [], config: null, validation: result(0.4), test: null };
    const right = { series: [], config: null, validation: result(0.6), test: result(0.5) };
    const rows = comparisonRows(left, right);
    expect(rows).toHaveLength(8);
    expect(rows.find((row) => row.split === "validation" && row.metric === "map")).toMatchObject({
      left: 0.4,
      right: 0.6,
    });
    expect(rows.find((row) => row.split === "test" && row.metric === "map")).toMatchObject({
      left: null,
      right: 0.5,
    });
  });
  it("rejects aliases and invalid geometry", () => {
    expect(() => catalog(["Ave=bird", "Bird"])).toThrow();
    expect(() => normalized({ ...image.boxes[0], x: 0.97 }, ["Ave"])).toThrow();
  });
  it("round trips all four exports and imports each supported annotation format", async () => {
    const blob = await exportRows(p, rows, "all", photo);
    const files = await unzip(blob);
    for (const name of [
      "images/train/2.jpg",
      "labels/val/3.txt",
      "annotations.csv",
      "Annotations/train/2.xml",
      "instances_train.json",
      "sources.csv",
    ])
      expect(files.has(name)).toBe(true);
    for (const kind of ["yolo", "coco"]) {
      const imported = await readDataset(blob, p, kind);
      expect(imported.length).toBe(2);
      expect(imported[0].boxes[0].label).toBe("Ave");
      expect(imported[0].boxes[0].x).toBeCloseTo(0.1);
    }
  });
  it("rejects path traversal, repeated entries and corrupt bytes", async () => {
    await expect(unzip(await zip([["../bad", "bad"]]))).rejects.toThrow();
    await expect(
      unzip(
        await zip([
          ["same", "a"],
          ["same", "b"],
        ]),
      ),
    ).rejects.toThrow();
    const raw = new Uint8Array(await (await zip([["name", "data"]])).arrayBuffer());
    raw[34] ^= 1;
    await expect(unzip(new Blob([raw]))).rejects.toThrow();
  });
  it("sends only approved JPEGs, labels and training configuration to Colab", async () => {
    const original = await exportRows(p, [...rows, { ...image, id: 4, reviewed: 0 }], "yolo", photo);
    const { data } = await buildPackage(original, {
      epochs: 12,
      size: 320,
      model: "yolo26n.pt",
      options: { seed: 11 },
    });
    const files = await unzip(data);
    expect(files.size).toBe(5);
    const conf = await files.get("cota.json")?.text();
    expect(conf).not.toContain("private");
    expect(JSON.parse(conf || "{}")).toMatchObject({
      labels: ["Ave", "Gato"],
      images: 2,
      epochs: 12,
      seed: 11,
    });
  });
  it("verifies the report project and never loads model code", async () => {
    const config = {
      project: 1,
      labels: ["Ave", "Gato"],
      version: "112233445566",
      device: "Colab",
      images: 2,
      boxes: 2,
      seed: 0,
      patience: 20,
      batch: 2,
      flip: 0.5,
      mosaic: 1,
    };
    const scores = { map: 0.6, map50: 0.8, precision: 0.4, recall: 0.8 };
    const report = {
      config,
      validation: { ...scores, classes: [] },
      series: [{ ...scores, epoch: 1, loss: 0.4, valLoss: 0.5 }],
    };
    const blob = await zip([
      ["best.pt", "inert"],
      ["results.csv", "epoch"],
      ["cota-results.json", JSON.stringify(report)],
    ]);
    await expect(parseResult(blob, p)).resolves.toEqual(report);
    await expect(parseResult(blob, { ...p, id: 200 })).rejects.toThrow();
  });
});

describe("shape and classification formats", () => {
  it("keeps relative polygon and landmark positions across a COCO export", async () => {
    const b = normalized(
      {
        ...image.boxes[0],
        polygon: [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        keypoints: [[0.2, 0.3]],
      },
      ["Ave"],
    );
    const input = [{ ...image, boxes: [b] }];
    const file = await exportRows(p, input, "coco", photo);
    const result = await readDataset(file, p, "coco");
    expect(result[0].boxes[0].polygon).toHaveLength(4);
    expect(result[0].boxes[0].keypoints?.[0][1]).toBeCloseTo(0.3);
    for (const kind of ["obb", "segment"]) {
      const files = await unzip(await exportRows(p, input, kind, photo));
      expect((await files.get("labels/train/2.txt")?.text())?.split(" ")).toHaveLength(9);
    }
  });
  it("refuses ambiguous classes and missing shapes", async () => {
    const files = await unzip(await exportRows(p, rows, "classify", photo));
    expect(files.has("train/class-000/2.jpg")).toBe(true);
    await expect(exportRows(p, [{ ...image, boxes: [] }], "classify", photo)).rejects.toThrow("one class");
    await expect(exportRows(p, rows, "segment", photo)).rejects.toThrow("polygon");
    expect(() =>
      normalized(
        {
          ...image.boxes[0],
          polygon: [
            [0, 0],
            [1, 0],
            [1, 2],
          ],
        },
        ["Ave"],
      ),
    ).toThrow("shape");
  });
});

describe("orthophoto export", () => {
  it("maps approved tile coordinates and excludes other photos", () => {
    const geo = {
      ...image,
      provenance: {
        provider: "orthophoto",
        title: "test",
        author: "",
        source: "",
        license: "",
        bounds: [2, 40, 3, 41],
      },
    };
    const output = geographicObjects([geo, { ...geo, id: 42, reviewed: 0 }, rows[1]]);
    expect(output.features).toHaveLength(1);
    const ring = output.features[0].geometry.coordinates[0];
    expect(ring[0]).toEqual([2.1, 40.8]);
    expect(ring[4]).toEqual(ring[0]);
    expect(output.omitted).toBe(1);
  });
  it("rejects unverified and invalid geographic extents", () => {
    expect(() => geographicObjects(rows)).toThrow();
    for (const extent of [[], [1, 2, 3, 1], [0, 0, 200, 90], [1, 2, null, 4]])
      expect(() => bounds(extent)).toThrow();
  });
});

describe("agent profiles", () => {
  it("generates local read-only defaults, quotes paths and allows a tighter remote cap", async () => {
    const { connector } = await import("../app/agents");
    const profile = {
      version: "test",
      protocol: "test",
      prompts: [],
      tools: [],
      host: { command: "/opt/O'Brien/.venv/bin/python", root: "/opt/O'Brien", url: "http://127.0.0.1:4918" },
    };
    const read = JSON.parse(connector(profile, "T3 Code", ["read"], 10));
    expect(read.server.env.COTA_MCP_READ_ONLY).toBe("1");
    expect(read.server.env.COTA_MCP_MAX_REMOTE_CALLS).toBe("0");
    const remote = connector(profile, "OpenCode", ["read", "jobs", "remote"], 7);
    expect(remote).toContain("COTA_MCP_MAX_REMOTE_CALLS=7");
    expect(remote).toContain("O'\\''Brien");
    expect(connector({ ...profile, host: undefined }, "OpenCode", ["read"], 1)).toBe("");
  });
});
