import { describe, expect, it } from "vitest";
import { connector, remoteConnector } from "../app/agents";
import { buildPackage, parseResult } from "../app/colab";
import { initial, when } from "../app/domain";
import { comparisonRows, curvePath } from "../app/metrics";
import { publicModelConfigs } from "../app/preferences";
import { unzip, zip } from "../app/zip";

const project = { id: 1, labels: ["Ave=bird", "Gato=cat"] };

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

describe("training results", () => {
  it("compares validation and test metrics across two runs", () => {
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
  it("leaves a gap in the curve for epochs without a value", () => {
    expect(curvePath([0, 1, null, 0.5], 1)).toBe("M0 124h0L200 6M600 65h0");
    expect(curvePath([0.5], 1)).toBe("M300 65h0");
  });
  it("reads database dates as UTC", () => {
    const local = new Date(Date.UTC(2026, 11, 22, 9, 5));
    expect(when("2026-12-22 09:05:00")).toBe(
      local.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }),
    );
  });
});

describe("Colab packages", () => {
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
  it("sends only images, labels and training configuration to Colab", async () => {
    const image = { name: "location-private.jpg", batch: "private", boxes: [{ label: "Ave" }] };
    const dataset = await zip([
      ["manifest.json", JSON.stringify({ ...project, images: [image, image] })],
      ["sources.csv", "private"],
      ["images/train/2.jpg", "jpeg"],
      ["labels/train/2.txt", "0 0.5 0.5 0.1 0.1"],
      ["images/val/3.jpg", "jpeg"],
      ["labels/val/3.txt", "0 0.5 0.5 0.1 0.1"],
    ]);
    const { data } = await buildPackage(dataset, {
      epochs: 12,
      size: 320,
      model: "yolo26n.pt",
      options: { seed: 11 },
    });
    const files = await unzip(data);
    expect([...files.keys()].sort()).toEqual([
      "cota.json",
      "images/train/2.jpg",
      "images/val/3.jpg",
      "labels/train/2.txt",
      "labels/val/3.txt",
    ]);
    const conf = (await files.get("cota.json")?.text()) ?? "";
    expect(conf).not.toContain("private");
    expect(JSON.parse(conf)).toMatchObject({
      labels: ["Ave", "Gato"],
      images: 2,
      boxes: 2,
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
    await expect(parseResult(blob, project)).resolves.toEqual(report);
    await expect(parseResult(blob, { ...project, id: 200 })).rejects.toThrow();
  });
});

describe("agent connections", () => {
  const host = (command: string, root: string) => ({
    version: "test",
    protocol: "test",
    prompts: [],
    tools: [],
    host: { command, root, url: "http://127.0.0.1:4918" },
  });
  const unix = host("/opt/O'Brien/.venv/bin/python", "/opt/O'Brien");
  it("generates local read-only defaults, quotes paths and allows a tighter remote cap", () => {
    const read = JSON.parse(connector(unix, "T3 Code", ["read"], 10));
    expect(read.server.env.COTA_MCP_READ_ONLY).toBe("1");
    expect(read.server.env.COTA_MCP_MAX_REMOTE_CALLS).toBe("0");
    for (const client of ["Claude Code", "Codex", "OpenCode", "Antigravity"] as const) {
      const remote = connector(unix, client, ["read", "jobs", "remote"], 7);
      expect(remote).toContain("--env 'COTA_MCP_MAX_REMOTE_CALLS=7'");
      expect(remote).toContain("-- '/opt/O'\\''Brien/.venv/bin/python' -m cota.mcp_server");
    }
    expect(connector({ ...unix, host: undefined }, "OpenCode", ["read"], 1)).toBe("");
  });
  it("uses PowerShell quoting on Windows", () => {
    const text = connector(host("C:\\O'Brien\\python.exe", "C:\\O'Brien"), "Codex", ["read"], 0);
    expect(text).toContain("'--' 'C:\\O''Brien\\python.exe' -m cota.mcp_server");
  });
  it("connects online clients by address only", () => {
    const url = "https://cota.example/mcp";
    expect(remoteConnector("Claude Code", url)).toBe(
      `claude mcp add cota --scope user --transport http ${url}`,
    );
    expect(JSON.parse(remoteConnector("T3 Code", url)).server).toEqual({ url });
  });
});
