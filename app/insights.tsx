import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  CircleAlert,
  Download,
  FileArchive,
  LoaderCircle,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, browserOnly, datasetFile, type Listing, type Split, splits } from "./domain";
import { PhotoImage } from "./photo";
import { download } from "./zip";

type Part = { images: number; boxes: number; negative: number };
type Summary = {
  reviewed: number;
  total: number;
  boxes: number;
  accepted: number;
  negative: number[];
  tiny: number[];
  duplicates: number[];
  ready: boolean;
  groups: number;
  heat: number[][];
  areas: number[];
  counts: Record<Split, Part>;
  classes: ({ name: string; images: number } & Record<Split, number>)[];
  missing: Record<Split, string[]>;
  origins: Record<string, number>;
};
const parts = Object.keys(splits) as Split[];
const palette = { train: "#087c79", val: "#e78c3a", test: "#8988d9" };
const legend = {
  synthetic: "Generador de Cota",
  local: "Local",
  commons: "Wikimedia Commons",
  met: "The Met",
};
const percent = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)} %` : "—");
const fmt = (n: number) => n.toLocaleString("es-ES");
type Open = "train" | "library" | "zip" | "upload" | "labels";
type Props = {
  pid: number;
  listing: Listing;
  open: (name: Open) => void;
  choose: (id: number) => void;
  revision: number;
};
export function Dataset({ pid, listing, open, choose, revision }: Props) {
  const [data, setData] = useState<Summary>();
  const [error, setError] = useState("");
  const [format, setFormat] = useState("all");
  const [group, select] = useState("all");
  const [cap, show] = useState(24);
  const { images } = listing;
  useEffect(() => {
    let alive = true;
    api<Summary>(`summary?project=${pid}&v=${revision}`)
      .then((s) => {
        if (alive) {
          setData(s);
          setError("");
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [pid, revision]);
  if (error) return <p className="page error">{error}</p>;
  if (!data)
    return (
      <div className="loading">
        <LoaderCircle className="animate-spin" />
      </div>
    );
  const approved = images.filter((i) => i.reviewed);
  const pending = images.find((i) => !i.reviewed);
  const rows = approved.filter(
    (i) =>
      group === "all" ||
      i.split === group ||
      (group === "negative" && !i.count) ||
      (group === "duplicates" && data.duplicates.includes(i.id)) ||
      (group === "tiny" && data.tiny.includes(i.id)),
  );
  const peak = Math.max(1, ...data.classes.map((c) => c.train + c.val + c.test));
  const hottest = Math.max(1, ...data.heat.flat());
  const empty = data.total === 0;
  const missing = data.missing.train;
  const issues = [
    [!empty, `${fmt(data.total)} imágenes · ${fmt(data.groups)} grupos aprobados`],
    [!!data.counts.train.boxes, "Objetos aprobados para entrenar"],
    [!!data.counts.val.boxes, "Objetos aprobados para validar"],
    [
      !missing.length,
      missing.length ? `Sin entrenar · ${missing.join(", ")}` : "Todas las clases en entrenamiento",
    ],
    [
      !data.missing.val.length,
      data.missing.val.length
        ? `Sin validar · ${data.missing.val.join(", ")}`
        : "Todas las clases en validación",
    ],
    [!!data.counts.test.boxes, "Prueba reservada con objetos"],
  ] as const;
  const clear = issues.every(([ok]) => ok) && !data.duplicates.length && !data.tiny.length;
  return (
    <main className="page overview">
      <div className="row wrap head">
        <h1>Dataset</h1>
        <div className="grow" />
        <button type="button" className="outline" onClick={() => open("upload")}>
          <Upload />
          Imágenes
        </button>
        <button type="button" className="outline" onClick={() => open("zip")}>
          <FileArchive />
          Importar ZIP
        </button>
        <button type="button" className="primary" onClick={() => open("train")}>
          <Boxes />
          Entrenar YOLO
        </button>
      </div>
      <div className="statGrid">
        {[
          ["Imágenes", data.total, `${data.total - data.reviewed} pendientes`],
          ["Aprobadas", data.reviewed, `${percent(data.reviewed, data.total)} del proyecto`],
          ["Objetos", data.boxes, `${data.accepted} de IA · ${data.boxes - data.accepted} de otras fuentes`],
          ["Negativas", data.negative.length, "Revisadas sin objetos"],
        ].map(([label, n, note]) => (
          <div key={label}>
            <small>{label}</small>
            <strong>{fmt(Number(n))}</strong>
            <small>{note}</small>
          </div>
        ))}
      </div>
      <section className="dashboard">
        <article className="panel distribution">
          <div className="row">
            <h3>Clases y particiones</h3>
            <div className="grow" />
            <button type="button" title="Clases y alias" onClick={() => open("labels")}>
              <SlidersHorizontal />
            </button>
          </div>
          <div className="legend">
            {parts.map((k) => (
              <span key={k}>
                <i style={{ background: palette[k] }} />
                {splits[k]} · {data.counts[k].images}
              </span>
            ))}
          </div>
          <div className="distributionRows">
            {data.classes.map((c) => {
              const n = c.train + c.val + c.test;
              return (
                <div key={c.name} className="classBars">
                  <div className="row">
                    <strong>{c.name}</strong>
                    <small>{c.images} fotos</small>
                    <div className="grow" />
                    <strong>{fmt(n)}</strong>
                  </div>
                  <div className="stack">
                    {parts.map((k) => (
                      <span
                        key={k}
                        title={`${splits[k]} · ${c[k]} cajas`}
                        style={{ background: palette[k], width: `${(c[k] / peak) * 100}%` }}
                      />
                    ))}
                  </div>
                  <small>{parts.map((k) => `${splits[k]} ${fmt(c[k])}`).join(" · ")}</small>
                </div>
              );
            })}
          </div>
        </article>
        <article className="panel readiness">
          <div className="row">
            <span className="signal" />
            <small>Control previo</small>
          </div>
          <h2>
            {data.ready
              ? clear
                ? "Listo para entrenar"
                : "Puedes entrenar con avisos"
              : empty
                ? "Empieza con tus imágenes"
                : "Faltan ejemplos aprobados"}
          </h2>
          {issues.map(([ok, text]) => (
            <div key={text} className="row">
              {ok ? <CheckCircle2 /> : <CircleAlert className="alertIcon" />}
              {text}
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              empty
                ? open("upload")
                : pending
                  ? choose(pending.id)
                  : data.ready
                    ? open("train")
                    : choose(approved[0].id)
            }
          >
            {empty
              ? "Importar imágenes"
              : pending
                ? "Revisar siguiente"
                : data.ready
                  ? "Configurar entrenamiento"
                  : "Revisar particiones"}
            <ArrowRight />
          </button>
        </article>
        <article className="panel geometry">
          <div>
            <h3>Posición de los objetos</h3>
            <small>Centros de las cajas aprobadas</small>
            <div className="heat">
              {data.heat.map((r, y) =>
                r.map((v, x) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: Coordinates identify fixed grid cells.
                    key={`${y}-${x}`}
                    title={`Fila ${y + 1}, columna ${x + 1} · ${v} cajas`}
                    style={{
                      background: v ? `rgba(27,105,73,${0.16 + (0.84 * v) / hottest})` : "#eef1eb",
                      color: v / hottest > 0.53 ? "white" : "#335342",
                    }}
                  >
                    {v || ""}
                  </span>
                )),
              )}
            </div>
          </div>
          <div>
            <h3>Tamaño relativo</h3>
            <small>Área ocupada en la imagen</small>
            {["Pequeño · < 1 %", "Medio · 1–10 %", "Grande · ≥ 10 %"].map((label, i) => (
              <div className="area" key={label}>
                <div className="row">
                  <small>{label}</small>
                  <div className="grow" />
                  <strong>{fmt(data.areas[i])}</strong>
                </div>
                <progress max={Math.max(1, data.boxes)} value={data.areas[i]} />
              </div>
            ))}
          </div>
        </article>
        <article className="panel">
          <h3>Origen y calidad</h3>
          {Object.entries(data.origins).map(([k, n]) => (
            <div className="row sourceLine" key={k}>
              {legend[k as keyof typeof legend] ?? k}
              <div className="grow" />
              <strong>{n}</strong>
            </div>
          ))}
          {!approved.length && <p>Al aprobar imágenes verás aquí su procedencia.</p>}
          <div className="flagList">
            {(["duplicates", "tiny"] as const).map((k) => (
              <button
                type="button"
                key={k}
                disabled={!data[k].length}
                onClick={() => {
                  select(k);
                  document.getElementById("approved")?.scrollIntoView();
                }}
              >
                {data[k].length} fotos con {k === "tiny" ? "cajas de menos de 4 px" : "cajas repetidas"}
                <ArrowUpRight />
              </button>
            ))}
          </div>
        </article>
      </section>
      <section className="panel exportRow row wrap">
        <div>
          <h3>Exportar dataset</h3>
          <small>Imágenes aprobadas, anotaciones, manifiesto y fuentes</small>
        </div>
        <div className="grow" />
        <select
          aria-label="Formato de exportación"
          value={format}
          onChange={(e) => setFormat(e.target.value)}
        >
          <option value="all">Todos los formatos</option>
          <option value="yolo">YOLO Detect · TXT</option>
          <option value="coco">COCO · JSON</option>
          <option value="voc">Pascal VOC · XML</option>
          <option value="csv">CSV · píxeles</option>
        </select>
        {data.reviewed ? (
          <a
            className="outline"
            href={`/api/export?project=${pid}&format=${format}`}
            onClick={async (e) => {
              if (!browserOnly()) return;
              e.preventDefault();
              try {
                download(await datasetFile(pid, format), `cota-${pid}-${format}.zip`);
              } catch (e) {
                window.alert((e as Error).message);
              }
            }}
          >
            <Download />
            Descargar ZIP
          </a>
        ) : (
          <button type="button" disabled>
            Descargar ZIP
          </button>
        )}
      </section>
      <div id="approved" className="row wrap">
        <h3>Imágenes aprobadas</h3>
        <span className="number">{rows.length}</span>
        <div className="grow" />
        <select
          aria-label="Filtrar aprobadas"
          value={group}
          onChange={(e) => {
            select(e.target.value);
            show(24);
          }}
        >
          <option value="all">Todas</option>
          {parts.map((k) => (
            <option key={k} value={k}>
              {splits[k]}
            </option>
          ))}
          <option value="negative">Negativas</option>
          <option value="duplicates">Cajas repetidas</option>
          <option value="tiny">Cajas diminutas</option>
        </select>
      </div>
      <div className="gallery">
        {rows.slice(0, cap).map((i) => (
          <button type="button" key={i.id} onClick={() => choose(i.id)}>
            <PhotoImage id={i.id} thumb />
            <strong className="truncate">{i.name}</strong>
            <small>
              {splits[i.split]} · {i.count} cajas
            </small>
          </button>
        ))}
      </div>
      {rows.length > cap && (
        <button type="button" className="outline" onClick={() => show(cap + 24)}>
          Ver más
        </button>
      )}
    </main>
  );
}
