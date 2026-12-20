import { initial } from "./domain";

export const defaults = {
  accent: "lagoon",
  layout: "cards",
  confidence: 0.25,
  size: 640,
  epochs: 30,
  batch: 2,
  device: "cpu",
};
export type Preferences = typeof defaults;

export function readPreferences(key: string, cloud: boolean): Preferences {
  const fallback = { ...defaults, device: cloud ? "colab" : "cpu" };
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "{}");
    const result = { ...fallback };
    if (["lagoon", "iris", "ember"].includes(raw.accent)) result.accent = raw.accent;
    if (raw.layout === "list") result.layout = "list";
    if (Number.isInteger(raw.epochs) && raw.epochs >= 1 && raw.epochs <= 1000) result.epochs = raw.epochs;
    if (Number.isInteger(raw.batch) && raw.batch >= 1 && raw.batch <= 128) result.batch = raw.batch;
    if ([128, 320, 640, 960, 1280].includes(raw.size)) result.size = raw.size;
    if (typeof raw.confidence === "number" && raw.confidence >= 0.01 && raw.confidence <= 0.99)
      result.confidence = raw.confidence;
    if (!cloud && ["cpu", "mps", "0", "colab"].includes(raw.device)) result.device = raw.device;
    return result;
  } catch {
    return fallback;
  }
}
export function defaultModel(prefs: Preferences, cloud: boolean) {
  return cloud
    ? { ...initial, kind: "gemini" as const, model: "gemini-2.5-flash" }
    : { ...initial, confidence: prefs.confidence };
}
