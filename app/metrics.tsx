import { ChartNoAxesCombined, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Job, pending } from "./domain";

const fields = { map: "mAP50–95", map50: "mAP50", precision: "Precisión", recall: "Sensibilidad" };
type Key = keyof typeof fields;
type Scores = Record<Key, number | null>;
type Result = Scores & { classes: (Scores & { name: string })[]; error?: string };
type Point = Scores & { epoch: number; loss: number | null; valLoss: number | null };
export type Run = {
  series: Point[];
  config: null | {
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
              <th>Clase</th>
              {keys.map((k) => (
                <th key={k}>{fields[k]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[{ ...values, name: "Global" }, ...values.classes].map((row, i) => (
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

export function Metrics({ pid, job }: { pid: number; job: Job }) {
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState("");
  const url = `run?project=${pid}&job=${job.id}&v=${job.done}-${job.status}`;
  useEffect(() => {
    let alive = true;
    api<Run>(url)
      .then((r) => {
        if (alive) setRun(r);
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
    return (
      <p>{pending(job) ? "Preparando el entrenamiento…" : "Sin métricas detalladas para esta ejecución."}</p>
    );
  return <RunDetails run={run} job={job} />;
}
export function RunDetails({ run, job }: { run: Run; job?: Job }) {
  const [field, select] = useState<Key | "loss" | "valLoss">("map");
  const [index, focus] = useState<number>();
  const { series, config: c } = run;
  if (!c) return null;
  const max = Math.max(1, ...series.map((p) => p[field] ?? 0));
  const x = (i: number) => (series.length === 1 ? 300 : (600 * i) / (series.length - 1));
  const y = (p: Point) => 124 - (118 * (p[field] ?? 0)) / max;
  const active = index !== undefined && series[index] ? index : series.length - 1;
  const points = series.map((p, i) => `${x(i)},${y(p)}`).join(" ");
  return (
    <div className="metrics">
      <div className="row wrap">
        <ChartNoAxesCombined />
        <strong>Versión {c.version}</strong>
        <small>
          {c.images} fotos · {c.boxes} cajas
        </small>
        <div className="grow" />
        {job?.status === "done" && (
          <a href={`/api/model?job=${job.id}`}>
            <Download />
            Modelo y métricas
          </a>
        )}
        {job && series.length > 0 && (
          <a href={`/api/curve?job=${job.id}`}>
            <Download /> CSV
          </a>
        )}
      </div>
      <small>
        Lote {c.batch} · Semilla {c.seed} · Paciencia {c.patience} · Mosaico {c.mosaic} · Volteo {c.flip}
      </small>
      {series.length > 0 && (
        <div className="curve">
          <div className="row wrap">
            <select
              aria-label="Métrica por época"
              value={field}
              onChange={(e) => select(e.target.value as typeof field)}
            >
              {Object.entries({
                ...fields,
                loss: "Pérdida de cajas · entrenamiento",
                valLoss: "Pérdida de cajas · validación",
              }).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
            <div className="grow" />
            <small>Época {series[active].epoch}</small>
            <strong>{format(series[active][field])}</strong>
          </div>
          <div className="plot">
            <div>
              <small>{max.toFixed(2)}</small>
              <small>{(max / 2).toFixed(2)}</small>
              <small>0</small>
            </div>
            <svg viewBox="0 0 600 132" preserveAspectRatio="none" role="img" aria-label="Evolución por época">
              {[0, 0.25, 0.5, 0.75, 1].map((n) => (
                <path key={n} d={`M0 ${124 - 118 * n}H600`} stroke="#dce4dc" strokeDasharray="3 4" />
              ))}
              <polyline
                points={points}
                fill="none"
                stroke="#1b6949"
                strokeWidth="2.5"
                vectorEffect="non-scaling-stroke"
              />
              <path d={`M${x(active)} 0V130`} stroke="#f96935" />
              <circle cx={x(active)} cy={y(series[active])} r="4" fill="#f96935" />
            </svg>
          </div>
          <input
            type="range"
            min={0}
            max={series.length - 1}
            value={active}
            aria-label="Explorar épocas"
            onChange={(e) => focus(+e.target.value)}
          />
        </div>
      )}
      {run.validation && <ScoreTable title="Validación · mejores pesos" values={run.validation} />}
      {run.test && <ScoreTable title="Prueba reservada · mejores pesos" values={run.test} />}
    </div>
  );
}
