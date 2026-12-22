import { ChartNoAxesCombined, Download, GitCompareArrows } from "lucide-react";
import { useEffect, useState } from "react";
import { api, deviceName, type Job, pending, plural, runName } from "./domain";
import { FileLink } from "./photo";

const fields = { map: "mAP50–95", map50: "mAP50", precision: "Precision", recall: "Recall" };
type Key = keyof typeof fields;
type Scores = Record<Key, number | null>;
type Result = Scores & { classes: (Scores & { name: string })[]; error?: string };
type Point = Scores & { epoch: number; loss: number | null; valLoss: number | null };
export type Run = {
  series: Point[];
  config: null | {
    model?: string;
    version: string;
    device: string;
    batch: number;
    seed: number;
    patience: number;
    mosaic: number;
    flip: number;
    boxes: number;
    images: number;
  };
  validation: Result | null;
  test: Result | null;
};
const keys = Object.keys(fields) as Key[];
const format = (v: number | null | undefined) => (typeof v === "number" ? v.toFixed(3) : "—");

function ScoreTable({ values, title }: { values: Result; title: string }) {
  if (values.error) return <p className="error">{values.error}</p>;
  return (
    <div className="scoreTable">
      <h3>{title}</h3>
      <div className="tableWrap">
        <table>
          <thead>
            <tr>
              <th>Class</th>
              {keys.map((k) => (
                <th key={k}>{fields[k]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[{ ...values, name: "Overall" }, ...values.classes].map((row, i) => (
              <tr key={i === 0 ? "summary" : `class-${row.name}`}>
                <th>{row.name}</th>
                {keys.map((k) => (
                  <td key={k}>{format(row[k])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function comparisonRows(left: Run, right: Run) {
  return (["validation", "test"] as const).flatMap((split) =>
    keys.map((metric) => ({
      split,
      metric,
      label: `${split === "validation" ? "Validation" : "Test"} · ${fields[metric]}`,
      left: left[split]?.[metric] ?? null,
      right: right[split]?.[metric] ?? null,
    })),
  );
}

export function RunComparison({ pid, jobs }: { pid: number; jobs: Job[] }) {
  const candidates = jobs.filter((job) => job.kind === "train" && job.status === "done");
  const [left, setLeft] = useState<number>();
  const [right, setRight] = useState<number>();
  const [runs, setRuns] = useState<{ left?: Run; right?: Run }>({});
  const [error, setError] = useState("");
  useEffect(() => {
    setLeft(candidates[1]?.id);
    setRight(candidates[0]?.id);
  }, [candidates[0]?.id, candidates[1]?.id]);
  useEffect(() => {
    setRuns({});
    setError("");
    if (!left || !right || left === right) return;
    let alive = true;
    Promise.all([api<Run>(`run?project=${pid}&job=${left}`), api<Run>(`run?project=${pid}&job=${right}`)])
      .then(([a, b]) => {
        if (alive) setRuns({ left: a, right: b });
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [pid, left, right]);
  if (candidates.length < 2) return null;
  const configs = [
    [left, runs.left?.config],
    [right, runs.right?.config],
  ] as const;
  return (
    <section className="runComparison" aria-label="Compare runs">
      <div className="row wrap">
        <GitCompareArrows />
        <h2>Compare runs</h2>
        <div className="grow" />
        {(
          [
            ["First run", left, setLeft],
            ["Second run", right, setRight],
          ] as const
        ).map(([label, value, choose]) => (
          <select
            key={label}
            aria-label={label}
            value={value ?? ""}
            onChange={(e) => choose(+e.target.value)}
          >
            {candidates.map((job) => (
              <option value={job.id} key={job.id}>
                #{job.id} · {runName(job.source)}
              </option>
            ))}
          </select>
        ))}
      </div>
      {left === right && <p>Choose two different runs to compare.</p>}
      {error && <p className="error">{error}</p>}
      {runs.left && runs.right && configs.some(([, config]) => !config) && (
        <p>One of these runs has no saved metrics.</p>
      )}
      {runs.left?.config && runs.right?.config && (
        <>
          <div className="compareConfig">
            {configs.map(
              ([id, config]) =>
                config && (
                  <span key={id}>
                    #{id} · {deviceName(config.device)} · {plural(config.images, "image")} · batch{" "}
                    {config.batch}
                  </span>
                ),
            )}
          </div>
          <div className="tableWrap">
            <table className="compareTable">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>#{left}</th>
                  <th>#{right}</th>
                  <th>Difference</th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows(runs.left, runs.right).map((row) => {
                  const delta = row.left !== null && row.right !== null ? row.right - row.left : null;
                  return (
                    <tr key={row.label}>
                      <th>{row.label}</th>
                      <td>{format(row.left)}</td>
                      <td className={delta !== null && delta > 0 ? "better" : ""}>{format(row.right)}</td>
                      <td className={delta === null ? "" : delta > 0 ? "better" : delta < 0 ? "worse" : ""}>
                        {delta === null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(3)}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <small>Difference is the second run minus the first. Compare results on the same split.</small>
        </>
      )}
    </section>
  );
}

export function Metrics({ pid, job }: { pid: number; job: Job }) {
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState("");
  const url = `run?project=${pid}&job=${job.id}&v=${job.done}-${job.status}-${job.message.includes("mAP50") ? 1 : 0}`;
  useEffect(() => {
    let alive = true;
    api<Run>(url)
      .then((r) => {
        if (alive) {
          setRun(r);
          setError("");
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [url]);
  if (error) return <p className="error">{error}</p>;
  if (!run?.config)
    return <p>{pending(job) ? "Preparing training…" : "No detailed metrics for this run."}</p>;
  return <RunDetails run={run} job={job} />;
}

// An epoch without a value leaves a gap. Drawing it as zero would look like a collapsed run.
export function curvePath(values: (number | null)[], max: number) {
  const x = (i: number) => (values.length === 1 ? 300 : (600 * i) / (values.length - 1));
  return values
    .map((v, i) => {
      if (v === null) return "";
      const at = `${x(i)} ${124 - (118 * v) / max}`;
      return i && values[i - 1] !== null ? `L${at}` : `M${at}h0`;
    })
    .join("");
}

export function RunDetails({ run, job }: { run: Run; job?: Job }) {
  const [field, select] = useState<Key | "loss" | "valLoss">("map");
  const [index, focus] = useState<number>();
  const { series, config: c } = run;
  if (!c) return null;
  const values = series.map((p) => p[field] ?? null);
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  const active = index !== undefined && series[index] ? index : series.length - 1;
  const at = series.length === 1 ? 300 : (600 * active) / (series.length - 1);
  const value = values[active];
  return (
    <div className="metrics">
      <div className="row wrap">
        <ChartNoAxesCombined />
        <strong>Dataset {c.version}</strong>
        <small>
          {plural(c.images, "image")} · {plural(c.boxes, "box", "boxes")} · {deviceName(c.device)}
        </small>
        <div className="grow" />
        {job?.status === "done" && (
          <FileLink path={`model?job=${job.id}`}>
            <Download />
            Model and metrics
          </FileLink>
        )}
        {job && series.length > 0 && (
          <FileLink path={`curve?job=${job.id}`}>
            <Download /> CSV
          </FileLink>
        )}
      </div>
      <small>
        Batch {c.batch} · Seed {c.seed} · Patience {c.patience} · Mosaic {c.mosaic} · Flip {c.flip}
      </small>
      {series.length > 0 && (
        <div className="curve">
          <div className="row wrap">
            <select
              aria-label="Metric by epoch"
              value={field}
              onChange={(e) => select(e.target.value as typeof field)}
            >
              {Object.entries({
                ...fields,
                loss: "Box loss · training",
                valLoss: "Box loss · validation",
              }).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
            <div className="grow" />
            <small>Epoch {series[active].epoch}</small>
            <strong>{format(value)}</strong>
          </div>
          <div className="plot">
            <div>
              <small>{max.toFixed(2)}</small>
              <small>{(max / 2).toFixed(2)}</small>
              <small>0</small>
            </div>
            <svg viewBox="0 0 600 132" preserveAspectRatio="none" role="img" aria-label="Training history">
              {[0, 0.25, 0.5, 0.75, 1].map((n) => (
                <path key={n} d={`M0 ${124 - 118 * n}H600`} stroke="var(--rule)" strokeDasharray="3 4" />
              ))}
              <path
                d={curvePath(values, max)}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="2.5"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              <path d={`M${at} 0V130`} stroke="var(--orange)" />
              {value !== null && <circle cx={at} cy={124 - (118 * value) / max} r="4" fill="var(--orange)" />}
            </svg>
          </div>
          <input
            type="range"
            min={0}
            max={series.length - 1}
            value={active}
            aria-label="Explore epochs"
            onChange={(e) => focus(+e.target.value)}
          />
        </div>
      )}
      {run.validation && <ScoreTable title="Validation · best weights" values={run.validation} />}
      {run.test && <ScoreTable title="Test · best weights" values={run.test} />}
    </div>
  );
}
