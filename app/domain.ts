export type Label = string;
export type Point = { x: number; y: number };
export type Box = Point & {
  w: number;
  h: number;
  label: Label;
  score?: number;
  ref?: string;
  polygon?: [number, number][];
  keypoints?: [number, number][];
};
export type Split = "train" | "val" | "test";
export type Photo = {
  id: number;
  name: string;
  width: number;
  height: number;
  batch: string;
  split: Split;
  reviewed: number;
  version: number;
  count: number;
  predictions: number;
  provenance?: {
    provider: string;
    author: string;
    source: string;
    license: string;
    title: string;
    bounds?: number[];
    grid?: number[];
    offset?: number[];
    originalSha256?: string;
  };
};
export type Job = {
  id: number;
  kind: "train" | "predict" | "export" | "benchmark" | "arena";
  source: string;
  status: "done" | "queued" | "running" | "stopping" | "stopped" | "partial" | "error";
  done: number;
  total: number;
  errors: number;
  message: string;
  created: string;
};
export type Listing = { images: Photo[]; jobs: Job[]; models: string[] };
export type Project = {
  id: number;
  name: string;
  labels: string[];
  total: number;
  approved: number;
  boxes: number;
  cover: number | null;
  description: string;
  favorite: number;
  archived: number;
};
export type ProviderAccount = { configured: boolean; models: string[] };
export type Session = {
  cloud: boolean;
  linkedHost?: string;
  computer?: string;
  reset?: string;
  remote?: boolean;
  webAccount?: string;
  authenticated: boolean;
  account: string;
  name: string;
  colabCli?: boolean;
  lan?: boolean;
  accounts?: Partial<Record<Config["kind"], ProviderAccount>>;
};
export type Prediction = { job: number; source: string; boxes: Box[]; error: string };
export type Detail = { image: Photo & { boxes: Box[] }; predictions: Prediction[] };
export type Config = {
  id: string;
  enabled: boolean;
  kind: "yolo" | "openai" | "anthropic" | "gemini" | "qdivzero" | "nan" | "compatible" | "detector";
  model: string;
  confidence: number;
  url: string;
  key: string;
};
export const initial: Config = {
  id: "base",
  kind: "yolo",
  model: "yolo26n.pt",
  confidence: 0.25,
  enabled: true,
  url: "",
  key: "",
};
export const splits = { train: "Training", val: "Validation", test: "Test" };
export const states = {
  done: "Completed",
  queued: "Queued",
  running: "Running",
  stopping: "Stopping",
  stopped: "Stopped",
  partial: "Partial",
  error: "Error",
};
export function pending(j: Job) {
  return ["queued", "running", "stopping"].includes(j.status);
}
export function clamp(n: number, min = 0, max = 1) {
  return Math.max(min, Math.min(n, max));
}
export function rectangle(a: Point, b: Point, label: string): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
    label,
  };
}
export function move(box: Box, dx: number, dy: number) {
  return { ...box, x: clamp(box.x + dx, 0, 1 - box.w), y: clamp(box.y + dy, 0, 1 - box.h) };
}
export function iou(a: Box, b: Box) {
  const intersection =
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return intersection / (a.w * a.h + b.w * b.h - intersection);
}
export function merge(boxes: Box[], proposals: Box[]) {
  const result = boxes.slice();
  for (const b of proposals)
    if (!result.some((a) => (a.ref && a.ref === b.ref) || (a.label === b.label && iou(a, b) >= 0.65)))
      result.push(b);
  return result;
}
export function votes(candidate: Box, source: Prediction, predictions: Prediction[]) {
  const agreeing = new Set(
    predictions
      .filter((p) => p.boxes.some((b) => b.label === candidate.label && iou(candidate, b) >= 0.5))
      .map((p) => p.source),
  );
  agreeing.add(source.source);
  return agreeing.size;
}
export function planPartitions(images: Pick<Photo, "id" | "batch">[], ratios: Record<Split, number>) {
  if (
    !images.length ||
    Object.values(ratios).some((value) => !Number.isFinite(value) || value < 0) ||
    ratios.train <= 0 ||
    ratios.val <= 0 ||
    ratios.train + ratios.val + ratios.test !== 100
  )
    throw new Error("Include training and validation. Percentages must add up to 100.");
  const groups = new Map<string, number[]>();
  for (const image of images) {
    const key = image.batch ? `batch:${image.batch}` : `image:${image.id}`;
    groups.set(key, [...(groups.get(key) || []), image.id]);
  }
  const sorted = [...groups.values()].sort((a, b) => Math.min(...a) - Math.min(...b));
  const counts: Record<Split, number> = { train: 0, val: 0, test: 0 };
  const assignments = new Map<number, Split>();
  let placed = 0;
  for (const ids of sorted) {
    const total = placed + ids.length;
    const split = (["train", "val", "test"] as const).reduce((best, candidate) =>
      (ratios[candidate] * total) / 100 - counts[candidate] > (ratios[best] * total) / 100 - counts[best]
        ? candidate
        : best,
    );
    for (const id of ids) assignments.set(id, split);
    counts[split] += ids.length;
    placed = total;
  }
  return { assignments, counts, groups: sorted.length };
}

export function color(labels: string[], label: string) {
  return ["#a6ef68", "#6ad6ff", "#ffc364", "#ff92c4", "#b5a4ff", "#51f0cf"][
    Math.max(0, labels.indexOf(label)) % 6
  ];
}
type StudioTransport = (path: string, init?: RequestInit) => Promise<Response>;
let remote: StudioTransport | undefined;
export const inStudio = () => !!remote;
export function setHostTransport(transport: StudioTransport) {
  if (offlineStore) throw new Error("Open the host in a separate workspace.");
  remote = transport;
}
export async function studioFile(path: string, signal?: AbortSignal) {
  if (!remote) throw new Error("Open the linked host first.");
  const response = await remote(path, { signal });
  if (!response.ok) throw new Error((await response.json()).error || "Download failed.");
  return response;
}
export async function api<T>(url: string, body?: unknown): Promise<T> {
  if (offlineStore && url !== "session") return (await import("./browser")).request(url, body) as Promise<T>;
  const init: RequestInit =
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: {
            "X-Cota": "1",
            "Content-Type": body instanceof File ? "application/octet-stream" : "application/json",
          },
          body: body instanceof File ? body : JSON.stringify(body),
        };
  // Session checks always go to the original web login. Project traffic never falls back to it.
  const response = remote && url !== "session" ? await remote(url, init) : await fetch(`/api/${url}`, init);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "Operation failed.");
  return value;
}

export async function datasetFile(pid: number, kind: string) {
  if (browserOnly()) return (await import("./browser")).exportData(pid, kind);
  const path = `export?project=${pid}&format=${kind}`;
  if (remote) return (await studioFile(path)).blob();
  const result = await fetch(`/api/${path}`);
  if (!result.ok) throw new Error((await result.json()).error || "Could not prepare the dataset.");
  return result.blob();
}
let offlineStore = false;
export function browserOnly() {
  return offlineStore;
}
export async function activateBrowser(account: string) {
  if (remote) throw new Error("Open browser projects in a separate workspace.");
  await (await import("./browser")).connect(account);
  offlineStore = true;
}
