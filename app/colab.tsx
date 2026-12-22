import { ArrowUpRight, ChartNoAxesCombined, Download, FileUp, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, computerName, type Project } from "./domain";
import { type Run, RunDetails } from "./metrics";
import { download, type Entry, hash, unzip, zip } from "./zip";

export const notebook =
  "https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb";
type TrainingPlan = {
  model: string;
  size: number;
  epochs: number;
  options: Record<string, number | boolean>;
};

export async function buildPackage(dataset: Blob, params: TrainingPlan) {
  const files = await unzip(dataset);
  const manifest = files.get("manifest.json");
  if (!manifest) throw new Error("Dataset manifest missing.");
  const meta = JSON.parse(await manifest.text());
  const labels = meta.labels.map((v: string) => v.split("=")[0]);
  const entries: Entry[] = Array.from(files).filter(([filename]) =>
    /^(images|labels)\/(train|val|test)\/\d+\.(jpg|txt)$/.test(filename),
  );
  const version = (await hash(manifest)).slice(0, 12);
  const config = {
    version,
    labels,
    project: meta.id,
    images: meta.images.length,
    boxes: meta.images.reduce((n: number, i: { boxes: unknown[] }) => n + i.boxes.length, 0),
    model: params.model,
    epochs: params.epochs,
    size: params.size,
    ...params.options,
  };
  return { data: await zip([...entries, ["cota.json", JSON.stringify(config)]]), version };
}
export function ColabSteps({ name }: { name: string }) {
  return (
    <div className="steps">
      <strong>Package ready</strong>
      <ol>
        <li>Open the notebook and select a GPU if available.</li>
        <li>
          Run the cells and select <b>{name}</b> when prompted.
        </li>
        <li>Download the results and import them in Activity.</li>
      </ol>
      <a className="outline" href={notebook} target="_blank" rel="noreferrer">
        Open in Google Colab <ArrowUpRight />
      </a>
    </div>
  );
}

export async function parseResult(blob: Blob, project: Pick<Project, "id" | "labels">) {
  const files = await unzip(blob),
    json = files.get("cota-results.json");
  if (!json || json.size > 3_000_000 || !files.has("best.pt") || !files.has("results.csv"))
    throw new Error("Choose the Cota results ZIP.");
  const run = JSON.parse(await json.text());
  const c = run?.config;
  const names = project.labels.map((l) => l.split("=")[0]);
  if (c?.project !== project.id || JSON.stringify(c?.labels) !== JSON.stringify(names))
    throw new Error("These results belong to a different project or class list.");
  const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const scores = (row: Record<string, unknown>) =>
    row && ["precision", "recall", "map", "map50"].every((k) => row[k] === null || finite(row[k]));
  if (
    typeof c.version !== "string" ||
    !/^[a-f0-9]{12}$/.test(c.version) ||
    c.device !== "Colab" ||
    !["images", "boxes", "seed", "patience", "batch", "flip", "mosaic"].every((k) => finite(c[k])) ||
    !Array.isArray(run.series) ||
    !run.series.length ||
    run.series.length > 1000 ||
    !run.series.every(
      (v: Record<string, unknown>) =>
        scores(v) && finite(v.epoch) && [v.loss, v.valLoss].every((x) => x === null || finite(x)),
    ) ||
    !run.validation ||
    ![run.validation, run.test].every(
      (v) =>
        v == null ||
        (scores(v) &&
          !v.error &&
          Array.isArray(v.classes) &&
          v.classes.every(
            (r: Record<string, unknown>) =>
              scores(r) && names.includes(String(r.name)) && typeof r.name === "string",
          )),
    )
  )
    throw new Error("Invalid Colab report.");
  return run as Run;
}

export function ColabResults({ project, account }: { project: Project; account: string }) {
  const [run, setRun] = useState<Run>();
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const key = `cota.colab.${account}.${project.id}`;
  useEffect(() => {
    try {
      setRun(JSON.parse(localStorage.getItem(key) || "null") || undefined);
    } catch {
      localStorage.removeItem(key);
    }
  }, [key]);
  async function read(file: File) {
    wait(true);
    warn("");
    try {
      const result = await parseResult(file, project);
      setRun(result);
      try {
        localStorage.setItem(key, JSON.stringify(result));
      } catch {
        warn("This browser has no space left for the report. It stays visible until you reload.");
      }
    } catch (e) {
      warn((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <article className="job">
      <div className="row wrap">
        <ChartNoAxesCombined />
        <strong>Google Colab</strong>
        <div className="grow" />
        <label className="outline filePick">
          {busy ? <LoaderCircle className="animate-spin" /> : <FileUp />}Import results
          <input
            type="file"
            accept=".zip"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void read(file);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <p>
        Choose the results ZIP from the notebook to see its metrics here. This browser keeps the latest
        report. The weights stay in your ZIP.
      </p>
      {error && <p className="error">{error}</p>}
      {run && (
        <>
          <RunDetails run={run} />
          <div className="row wrap">
            <button
              type="button"
              className="link"
              onClick={() =>
                download(new Blob([JSON.stringify(run)], { type: "application/json" }), "cota-results.json")
              }
            >
              <Download />
              JSON report
            </button>
            <button
              type="button"
              className="link"
              onClick={() => {
                localStorage.removeItem(key);
                setRun(undefined);
              }}
            >
              Remove report
            </button>
          </div>
        </>
      )}
    </article>
  );
}

type ColabState = {
  status: "connected" | "disconnected" | "missing" | "pending";
  url?: string;
  flow?: string;
};
export function ColabAccount({
  manage,
  remote = false,
  onStatus,
}: {
  manage: boolean;
  remote?: boolean;
  onStatus: (ok: boolean) => void;
}) {
  const [state, set] = useState<ColabState>();
  const [busy, work] = useState(true);
  const [error, fail] = useState("");
  const [confirm, ask] = useState(false);
  const load = useCallback(() => {
    work(true);
    fail("");
    set(undefined);
    api<ColabState>("colab-account", { action: "status" })
      .then((s) => {
        set(s);
        onStatus(s.status === "connected");
      })
      .catch((e) => fail(e.message))
      .finally(() => work(false));
  }, [onStatus]);
  useEffect(load, [load]);
  async function run(action: string, code?: string) {
    if (busy) return;
    work(true);
    fail("");
    ask(false);
    try {
      const next = await api<ColabState>("colab-account", {
        action,
        code,
        flow: state?.flow,
        confirm: action === "disconnect",
      });
      if (next.status === "pending" && !next.url?.startsWith("https://accounts.google.com/"))
        throw new Error("Invalid Google sign-in link.");
      set(next);
      onStatus(next.status === "connected");
    } catch (e) {
      set(undefined);
      fail(e instanceof Error ? e.message : "Could not update Colab.");
    } finally {
      work(false);
    }
  }
  return (
    <div className="providerRow">
      <div className="row wrap">
        <div>
          <strong>Google Colab</strong>
          <small role="status">
            {busy
              ? "Checking…"
              : state
                ? {
                    connected: "Connected",
                    disconnected: "Not connected",
                    missing: "CLI not installed",
                    pending: "Waiting for Google",
                  }[state.status]
                : "Unavailable"}
          </small>
        </div>
        <div className="grow" />
        {manage && state?.status === "disconnected" && (
          <button
            type="button"
            className="outline"
            aria-label="Connect Google Colab"
            disabled={busy}
            onClick={() => run("start")}
          >
            Connect
          </button>
        )}
        {manage && state?.status === "connected" && !confirm && (
          <button
            type="button"
            className="outline"
            aria-label="Disconnect Google Colab"
            disabled={busy}
            onClick={() => ask(true)}
          >
            Disconnect
          </button>
        )}
      </div>
      {state?.status === "missing" && (
        <p>
          To train on Colab from Cota, install the official CLI on {computerName()}, then refresh. It needs a
          system keyring. The notebook works without it. <code>uv tool install google-colab-cli</code>
        </p>
      )}
      {state?.status === "pending" && (
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            const f = e.currentTarget;
            const code = String(new FormData(f).get("code") || "").trim();
            f.reset();
            void run("finish", code);
          }}
        >
          <p>
            Sign in with Google and paste the one-time code within five minutes. This connects the Colab CLI
            on {computerName()}. {remote && "The code passes through Cota Web over HTTPS."}
          </p>
          <a className="outline" target="_blank" rel="noopener noreferrer" href={state.url}>
            Continue with Google <ArrowUpRight />
          </a>
          <label>
            Google authorization code
            <input type="password" autoComplete="off" name="code" maxLength={2048} required />
          </label>
          <div className="row wrap">
            <button type="button" className="outline" disabled={busy} onClick={() => run("cancel")}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              Finish sign-in
            </button>
          </div>
        </form>
      )}
      {confirm && (
        <div>
          <p>
            This signs out the Colab CLI on {computerName()}, including terminal access. It does not stop
            running Google sessions or revoke Google permissions.
          </p>
          <div className="row wrap">
            <button type="button" className="outline" onClick={() => ask(false)}>
              Cancel
            </button>
            <button className="primary" type="button" onClick={() => run("disconnect")}>
              Confirm disconnect
            </button>
          </div>
        </div>
      )}
      {error && (
        <small role="alert" className="error">
          {error}
        </small>
      )}
    </div>
  );
}
