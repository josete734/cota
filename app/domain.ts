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
  suggestions: number;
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
  remote?: boolean;
  webAccount?: string;
  authenticated: boolean;
  account: string;
  name: string;
  own?: boolean;
  colabCli?: boolean;
  devices?: string[];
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
export const jobKinds: Record<Job["kind"], string> = {
  predict: "Auto-labeling",
  train: "Training",
  arena: "Model arena",
  benchmark: "Benchmark",
  export: "Model export",
};
export const devices: Record<string, string> = {
  cpu: "CPU",
  mps: "Apple Silicon · MPS",
  "0": "NVIDIA · CUDA 0",
  "colab-cpu": "Google Colab · CPU",
  "colab-t4": "Google Colab · T4 GPU",
};
export const deviceName = (id: string) => devices[id] ?? id;
export const kinds = {
  yolo: "Local YOLO",
  qdivzero: "QDivZero",
  nan: "NaN",
  openai: "OpenAI",
  gemini: "Google Gemini",
  anthropic: "Anthropic",
  compatible: "OpenAI compatible",
  detector: "HTTP detector",
};
// Jobs store "yolo · yolo26n.pt" or "yolo26n.pt · 640px · cpu".
export function runName(source: string) {
  const [first, ...rest] = source.split(" · ");
  const name = (kinds as Record<string, string>)[first] ?? first;
  return [name, ...rest.map((part) => deviceName(part.replace(/^(\d+)px$/, "$1 px")))].join(" · ");
}
export const origins: Record<string, string> = {
  synthetic: "Cota generator",
  local: "Local",
  commons: "Wikimedia Commons",
  met: "The Met",
  orthophoto: "Orthophoto",
};
export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
// The database keeps UTC dates without a zone.
export const when = (utc: string) =>
  new Date(`${utc.replace(" ", "T")}Z`).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
export const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US");
// The palette and editor shortcuts follow the visitor's keyboard, not the computer running Cota.
export const modKey = () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+");
export function pending(j: Pick<Job, "status">) {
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
let computer = "this computer";
let relayed = false;
// Cota Web goes through Cloudflare, which refuses larger requests.
export const largestFile = (local = "4 GiB") => (relayed ? "100 MB" : local);
export const inStudio = () => !!remote;
export const computerName = () => computer;
export const nameComputer = (name: string) => {
  computer = name;
};
export function setHostTransport(transport: StudioTransport, name: string, relay = false) {
  remote = transport;
  computer = name;
  relayed = relay;
}
export const unreachable = () => `Cannot reach Cota on ${computer}. Check that it is running.`;
async function send(path: string, init?: RequestInit) {
  try {
    // Session checks always go to the original web login. Project traffic never falls back to it.
    return await (remote && path !== "session" ? remote(path, init) : fetch(`/api/${path}`, init));
  } catch (error) {
    // fetch reports an unreachable server as a bare TypeError.
    throw error instanceof TypeError ? new Error(unreachable()) : error;
  }
}
async function reason(response: Response, fallback: string) {
  const value = await response.json().catch(() => undefined);
  return new Error(value?.error || fallback);
}
export async function studioFile(path: string, signal?: AbortSignal) {
  const response = await send(path, { signal });
  if (!response.ok) throw await reason(response, "Download failed.");
  return response;
}
export async function api<T>(path: string, body?: unknown): Promise<T> {
  // The server has the same limits. Checking first avoids a long upload that ends in an error.
  const limit = path.startsWith("upload?") ? 32 : path.startsWith("import-raster?") ? 160 : 4096;
  if (body instanceof File && body.size > limit * 1024 ** 2)
    throw new Error(`This file is larger than ${limit === 4096 ? "4 GiB" : `${limit} MiB`}.`);
  const response = await send(
    path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: {
            "X-Cota": "1",
            "Content-Type": body instanceof File ? "application/octet-stream" : "application/json",
          },
          body: body instanceof File ? body : JSON.stringify(body),
        },
  );
  if (!response.ok) throw await reason(response, "Operation failed.");
  return response.json();
}
export const datasetFile = async (pid: number, kind: string) =>
  (await studioFile(`export?project=${pid}&format=${kind}`)).blob();
