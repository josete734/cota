import { describe, expect, it } from "vitest";
import { buildPackage, parseResult } from "../app/colab";
import type { Project } from "../app/domain";
import { catalog, exportRows, type ImageRow, normalized, readDataset, summarize } from "../app/web-data";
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
    expect(data.missing.val).toEqual(["Gato"]);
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
