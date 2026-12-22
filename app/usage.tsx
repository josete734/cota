import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  Cpu,
  Database,
  Download,
  RefreshCw,
  Search,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  api,
  clock,
  computerName,
  deviceName,
  type Job,
  jobKinds,
  kinds,
  pending,
  plural,
  states,
} from "./domain";
import { download } from "./zip";

export type JobUse = {
  id: number;
  project: number;
  projectName: string;
  kind: "train" | "predict";
  provider: string;
  model: string;
  status: Job["status"];
  created: string;
  attempts: number;
  errors: number;
  boxes: number;
  done: number;
  total: number;
  epoch?: number | null;
  fresh?: number | null;
  device?: string | null;
};
type Report = { jobs: JobUse[]; updated: number };
type Model = {
  provider: string;
  model: string;
  attempts: number;
  errors: number;
  boxes: number;
  runs: number;
};
type Meter = {
  model: string;
  total_tokens: number;
  cached_tokens: number;
  prompt_tokens: number;
  completion_tokens: number;
  api_requests: number;
  credits: number;
};
type Account = {
  status: "ready" | "unavailable" | "unconfigured";
  start: string;
  end: string;
  models: Meter[];
  quota?: {
    start: string;
    end: string;
    allowance: number;
    used: number;
    remaining: number;
    limits: { model: string; used: number; limit: number | null; reached: boolean }[];
  } | null;
  daily: Record<string, number>;
  updated: number;
};
const number = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) =>
  Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
const display = (provider: string) => (kinds as Record<string, string>)[provider] || provider;

export function aggregate(jobs: JobUse[]) {
  const models = new Map<string, Model>();
  let attempts = 0,
    errors = 0,
    boxes = 0,
    local = 0,
    fresh = 0;
  const training: JobUse[] = [];
  for (const job of jobs) {
    if (job.kind === "train") {
      training.push(job);
      fresh += job.fresh ?? 0;
      continue;
    }
    const { model, provider } = job;
    const key = `${provider}/${model}`;
    const entry = models.get(key) ?? { model, provider, attempts: 0, errors: 0, boxes: 0, runs: 0 };
    entry.runs++;
    entry.attempts += job.attempts;
    entry.errors += job.errors;
    entry.boxes += job.boxes;
    attempts += job.attempts;
    errors += job.errors;
    boxes += job.boxes;
    if (provider === "yolo") local += job.attempts;
    models.set(key, entry);
  }
  return {
    models: [...models.values()].sort((a, b) => b.attempts - a.attempts),
    training,
    attempts,
    errors,
    boxes,
    local,
    fresh,
  };
}
function useActivity() {
  const [report, set] = useState<Report>(),
    [error, fail] = useState(""),
    [tick, refresh] = useState(0);
  useEffect(() => {
    let live = true,
      loading = false,
      timer: ReturnType<typeof setTimeout>;
    async function load() {
      if (document.hidden || loading || !live) return;
      loading = true;
      clearTimeout(timer);
      let delay = 30000;
      try {
        const data = await api<Report>("usage");
        if (live) {
          set(data);
          fail("");
          if (data.jobs.some(pending)) delay = 12000;
        }
      } catch (e) {
        if (live) fail((e as Error).message);
      } finally {
        loading = false;
        if (live) timer = setTimeout(load, delay);
      }
    }
    if (tick >= 0) void load();
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [tick]);
  return { report, error, reload: () => refresh((v) => v + 1) };
}

export function HostSummary({ onUsage, open }: { onUsage: () => void; open: (project: number) => void }) {
  const { report, error } = useActivity();
  if (error) return <p className="peerWarning">{error}</p>;
  if (!report?.jobs.length) return null;
  const stats = aggregate(report.jobs);
  const job = stats.training.find(pending) ?? stats.training[0];
  return (
    <section className="machineStrip">
      <button type="button" onClick={onUsage}>
        <span className="meterLabel">
          <Activity />
          AI usage <ArrowUpRight />
        </span>
        <strong>
          {number(stats.attempts)} <span>{stats.attempts === 1 ? "prediction" : "predictions"}</span>
        </strong>
        <small>
          Local YOLO · {number(stats.local)} / Other models · {number(stats.attempts - stats.local)} /{" "}
          {plural(stats.errors, "error")}
        </small>
      </button>
      {job && (
        <button type="button" onClick={() => open(job.project)}>
          <span className="meterLabel">
            <Cpu />
            {jobKinds.train} · {states[job.status]}
            <ChevronRight />
          </span>
          <strong>
            {job.model}
            <span>
              {number(job.done)} / {number(job.total)} epochs
            </span>
          </strong>
          <progress aria-label="Training epochs" max={job.total || 1} value={job.done} />
          <small>
            {job.device && `${deviceName(job.device)} · `}
            {job.projectName}
          </small>
        </button>
      )}
    </section>
  );
}

function AccountMeter() {
  const [data, set] = useState<Account>(),
    [error, fail] = useState("");
  const [revision, load] = useState(0);
  useEffect(() => {
    let active = true;
    if (revision >= 0)
      api<Account>("provider-usage")
        .then((value) => {
          if (active) {
            set(value);
            fail("");
          }
        })
        .catch((e) => {
          if (active) fail(e.message);
        });
    return () => {
      active = false;
    };
  }, [revision]);
  if (data?.status === "unconfigured")
    return <p>Connect NaN in Settings → Connections to see its account totals.</p>;
  if (error || data?.status === "unavailable")
    return (
      <div className="peerWarning" role="alert">
        {error || "NaN did not return the account totals. The key may not allow it."}{" "}
        <button type="button" onClick={() => load((i) => i + 1)}>
          Retry
        </button>
      </div>
    );
  if (!data) return <p role="status">Reading your account totals…</p>;
  const models = [...data.models].sort((a, b) => b.total_tokens - a.total_tokens);
  const total = (key: keyof Omit<Meter, "model">) => models.reduce((n, m) => n + m[key], 0);
  const max = Math.max(1, ...Object.values(data.daily));
  const days = Array.from(
    { length: Number(data.end.slice(-2)) },
    (_, i) => data.end.slice(0, -2) + String(i + 1).padStart(2, "0"),
  );
  return (
    <section className="accountMeter">
      <div className="row wrap">
        <h2>NaN account</h2>
        <div className="grow" />
        <small>
          {data.start} – {data.end} UTC · Updated {clock(data.updated)}
        </small>
        <button type="button" title="Refresh account" className="outline" onClick={() => load((i) => i + 1)}>
          <RefreshCw />
        </button>
      </div>
      <p>
        Every application using this account, including activity outside Cota. Totals refresh every five
        minutes.
      </p>
      <div className="tokenBoard">
        <div className="tokenTotals">
          {(
            [
              ["Total tokens", "total_tokens"],
              ["Requests", "api_requests"],
              ["Cached input", "cached_tokens"],
              ["Credits", "credits"],
            ] as const
          ).map(([label, key]) => (
            <div key={key}>
              <small>{label}</small>
              <strong title={number(total(key))}>{compact(total(key))}</strong>
            </div>
          ))}
        </div>
        <div className="meterBars" role="img" aria-label="Daily tokens">
          {days.map((day) => (
            <div
              key={day}
              title={`${day} · ${number(data.daily[day] || 0)} tokens`}
              style={{ height: `${Math.max(3, (100 * (data.daily[day] || 0)) / max)}%` }}
            />
          ))}
        </div>
        <div className="row">
          <small>{data.start}</small>
          <div className="grow" />
          <small>Tokens per day</small>
          <div className="grow" />
          <small>{data.end}</small>
        </div>
      </div>
      <div className="meterTable">
        <table>
          <thead>
            <tr>
              {["Model", "Requests", "Input", "Cached", "Output", "Total tokens", "Credits"].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {models.map((m) => (
              <tr key={m.model}>
                <th>{m.model}</th>
                {(
                  [
                    "api_requests",
                    "prompt_tokens",
                    "cached_tokens",
                    "completion_tokens",
                    "total_tokens",
                    "credits",
                  ] as const
                ).map((k) => (
                  <td key={k}>{number(m[k])}</td>
                ))}
              </tr>
            ))}
            <tr className="meterTotal">
              <th>Total</th>
              {(
                [
                  "api_requests",
                  "prompt_tokens",
                  "cached_tokens",
                  "completion_tokens",
                  "total_tokens",
                  "credits",
                ] as const
              ).map((k) => (
                <td key={k}>{number(total(k))}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {data.quota && (
        <>
          <h2>Credit limits</h2>
          <p>
            {data.quota.start} – {data.quota.end} · {number(data.quota.used)} of{" "}
            {number(data.quota.allowance)} credits used · {number(data.quota.remaining)} remaining
          </p>
          <details className="quotaTable">
            <summary>Limits by model · {plural(data.quota.limits.length, "model")}</summary>
            <div className="meterTable">
              <table>
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Used</th>
                    <th>Limit</th>
                    <th>Available</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.quota.limits]
                    .sort((a, b) => (b.limit ? b.used / b.limit : -1) - (a.limit ? a.used / a.limit : -1))
                    .map((l) => (
                      <tr key={l.model}>
                        <th>{l.model}</th>
                        <td>{number(l.used)}</td>
                        <td>{l.limit === null ? "No model cap" : number(l.limit)}</td>
                        <td>
                          {l.reached
                            ? "Limit reached"
                            : l.limit === null
                              ? "Shared balance"
                              : number(Math.max(0, l.limit - l.used))}
                          {l.limit !== null && l.limit > 0 && (
                            <progress aria-label={l.model} value={l.used} max={l.limit} />
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      <p>Only NaN reports account totals. Cota activity lists the predictions of every provider.</p>
    </section>
  );
}

export function Usage({ open }: { open: (project: number) => void }) {
  const [query, search] = useState("");
  const { report, error, reload } = useActivity();
  const [account, showAccount] = useState(false),
    [days, period] = useState(0),
    [project, select] = useState(0);
  const jobs = report?.jobs || [];
  const projects = new Map(jobs.map((j) => [j.project, j.projectName]));
  const since = days ? Date.now() - days * 86400000 : 0;
  const filtered = jobs.filter(
    (j) =>
      (!project || j.project === project) &&
      (!since || Date.parse(`${j.created.replace(" ", "T")}Z`) >= since) &&
      `${j.projectName} ${display(j.provider)} ${j.model}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const s = aggregate(filtered);
  const max = Math.max(1, ...s.models.map((m) => m.attempts));
  return (
    <main className="desk usage">
      <header className="row wrap deskHead">
        <div>
          <h1>AI usage</h1>
          <p>
            On {computerName()} · {report ? `Updated ${clock(report.updated)}` : "Reading activity…"}
          </p>
        </div>
        <div className="grow" />
        {!account && (
          <>
            <button className="outline" type="button" onClick={reload}>
              <RefreshCw />
              Refresh
            </button>
            <button
              type="button"
              className="outline"
              disabled={!filtered.length}
              onClick={() =>
                download(
                  new Blob([JSON.stringify({ updated: report?.updated, jobs: filtered }, null, 2)], {
                    type: "application/json",
                  }),
                  "cota-activity.json",
                )
              }
            >
              <Download />
              Export JSON
            </button>
          </>
        )}
      </header>
      <div className="meterTabs row wrap">
        <button type="button" aria-pressed={!account} onClick={() => showAccount(false)}>
          <Database />
          Cota activity
        </button>
        <button type="button" aria-pressed={account} onClick={() => showAccount(true)}>
          <Activity />
          NaN account
        </button>
      </div>
      {account ? (
        <AccountMeter />
      ) : (
        <>
          {error && (
            <p role="alert" className="peerWarning">
              {error}
            </p>
          )}
          <div className="row wrap meterFilters">
            <div className="find">
              <Search />
              <input
                aria-label="Find a project or model"
                placeholder="Find a project or model"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <select
              aria-label="Project filter"
              value={project}
              onChange={(e) => select(Number(e.target.value))}
            >
              <option value={0}>All projects</option>
              {[...projects].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select aria-label="Time range" value={days} onChange={(e) => period(Number(e.target.value))}>
              <option value={0}>All time</option>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          </div>
          {report && (
            <>
              <div className="meterStats">
                {[
                  ["Predictions", s.attempts],
                  ["Successful", s.attempts - s.errors],
                  ["Errors", s.errors],
                  ["Boxes returned", s.boxes],
                ].map(([label, value]) => (
                  <div key={label}>
                    <small>{label}</small>
                    <strong>{value.toLocaleString("en-US")}</strong>
                  </div>
                ))}
              </div>
              <h2>Model activity</h2>
              <p>
                Each image processed by a model counts once per run, including failed attempts. These are
                stored results, independent of provider billing.
              </p>
              {s.models.length ? (
                <div className="meterTable">
                  <table>
                    <thead>
                      <tr>
                        {["Provider / model", "Predictions", "Boxes", "Errors", "Jobs"].map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.models.map((m) => (
                        <tr key={`${m.provider}:${m.model}`}>
                          <th>
                            <small>{display(m.provider)}</small>
                            {m.model}
                          </th>
                          <td>
                            <strong>{number(m.attempts)}</strong>
                            <progress value={m.attempts} max={max} aria-label={m.model} />
                          </td>
                          <td>{number(m.boxes)}</td>
                          <td>{number(m.errors)}</td>
                          <td>{m.runs}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p>No predictions match these filters.</p>
              )}
              <h2>Training</h2>
              <p>
                {plural(s.training.length, "run")} · {plural(s.fresh, "epoch")} recorded. Epochs recovered
                when a run resumes count once.
              </p>
              {s.training.map((j) => (
                <button type="button" className="runItem" onClick={() => open(j.project)} key={j.id}>
                  <Cpu />
                  <div>
                    <b>
                      #{j.id} · {j.model}
                    </b>
                    <small>
                      {j.projectName} · {j.device ? deviceName(j.device) : "Unknown device"}
                    </small>
                  </div>
                  <div>
                    <b>
                      {j.done} / {j.total}
                    </b>
                    <small>{states[j.status]}</small>
                  </div>
                  <ChevronRight />
                </button>
              ))}
            </>
          )}
        </>
      )}
    </main>
  );
}
