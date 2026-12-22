import { describe, expect, it } from "vitest";
import {
  type Box,
  iou,
  merge,
  move,
  type Prediction,
  planPartitions,
  rectangle,
  runName,
  votes,
} from "../app/domain";

const b: Box = { label: "bird", x: 0.25, y: 0.25, w: 0.5, h: 0.5, ref: "1.0" };
describe("dataset partitions", () => {
  it("balances groups deterministically without splitting a batch", () => {
    const images = Array.from({ length: 20 }, (_, index) => ({
      id: index + 1,
      batch: index < 4 ? "camera-a" : index % 5 === 0 ? "camera-b" : "",
    }));
    const first = planPartitions(images, { train: 70, val: 20, test: 10 });
    const second = planPartitions(images, { train: 70, val: 20, test: 10 });
    expect(first.counts).toEqual({ train: 14, val: 4, test: 2 });
    expect([...first.assignments.entries()]).toEqual([...second.assignments.entries()]);
    const batchSplit = first.assignments.get(1);
    for (const id of [1, 2, 3, 4]) expect(first.assignments.get(id)).toBe(batchSplit);
    expect(first.groups).toBe(15);
  });
  it("rejects invalid ratios and empty datasets", () => {
    expect(() => planPartitions([], { train: 70, val: 20, test: 10 })).toThrow();
    expect(() => planPartitions([{ id: 1, batch: "" }], { train: 90, val: 20, test: 0 })).toThrow();
    expect(() => planPartitions([{ id: 1, batch: "" }], { train: 100, val: 0, test: 0 })).toThrow();
  });
});

describe("job names", () => {
  it("shows the provider, size and device in words", () => {
    expect(runName("yolo · yolo26n.pt")).toBe("Local YOLO · yolo26n.pt");
    expect(runName("yolo26n.pt · 640px · cpu")).toBe("yolo26n.pt · 640 px · CPU");
    expect(runName("yolo11n.pt · 640px · colab-t4 · cota-1")).toBe(
      "yolo11n.pt · 640 px · Google Colab · T4 GPU · cota-1",
    );
    expect(runName("Tracking · image 12")).toBe("Tracking · image 12");
  });
});

describe("review geometry", () => {
  it("normalizes a reverse drag", () => {
    expect(rectangle({ x: 0.75, y: 0.75 }, { x: 0.25, y: 0.25 }, "bird")).toEqual({ ...b, ref: undefined });
  });
  it("keeps a moved box in the image and preserves its origin", () => {
    expect(move(b, 2, -1)).toEqual({ ...b, x: 0.5, y: 0 });
  });
  it("calculates IoU, including disjoint and touching edges", () => {
    expect(iou(b, b)).toBe(1);
    expect(iou(b, { ...b, x: 0.75, w: 0.2 })).toBe(0);
    expect(iou(b, { ...b, w: 0.25 })).toBe(0.5);
  });
  it("keeps edits and different classes when merging overlapping proposals", () => {
    const edited = { ...b, x: 0.28 };
    const other = { ...b, ref: "2.0", label: "fox" };
    expect(merge([edited], [b, other, { ...b, ref: "2.1" }])).toEqual([edited, other]);
  });
  it("counts independent agreeing sources only once", () => {
    const first: Prediction = { job: 1, source: "a", boxes: [b], error: "" };
    expect(
      votes(b, first, [
        first,
        { ...first, job: 2 },
        { ...first, job: 3, source: "b" },
        { ...first, job: 4, source: "c", boxes: [{ ...b, label: "fox" }] },
      ]),
    ).toBe(2);
  });
});
