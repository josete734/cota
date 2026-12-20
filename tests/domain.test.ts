import { describe, expect, it } from "vitest";
import { type Box, iou, merge, move, type Prediction, rectangle, votes } from "../app/domain";

const b: Box = { label: "bird", x: 0.25, y: 0.25, w: 0.5, h: 0.5, ref: "1.0" };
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
