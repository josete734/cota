import { ArrowUpRight, ChartNoAxesCombined, Download, FileUp, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { Project } from "./domain";
import type { Run } from "./metrics";
import { RunDetails } from "./metrics";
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
  if (!manifest) throw new Error("Falta el manifiesto del dataset.");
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
      <strong>Paquete preparado</strong>
      <ol>
        <li>Abre el cuaderno y conecta una GPU si está disponible.</li>
        <li>
          Ejecuta las celdas y selecciona <b>{name}</b> cuando lo pida Google.
        </li>
        <li>Al terminar, descarga los resultados y ábrelos en Actividad.</li>
      </ol>
      <a className="outline" href={notebook} target="_blank" rel="noreferrer">
        Abrir en Google Colab <ArrowUpRight />
      </a>
    </div>
  );
}

export async function parseResult(blob: Blob, project: Pick<Project, "id" | "labels">) {
  const files = await unzip(blob),
    json = files.get("cota-results.json");
  if (!json || json.size > 3_000_000 || !files.has("best.pt") || !files.has("results.csv"))
    throw new Error("Elige el ZIP de resultados de Cota.");
  const run = JSON.parse(await json.text());
  const c = run?.config;
  const names = project.labels.map((l) => l.split("=")[0]);
  if (c?.project !== project.id || JSON.stringify(c?.labels) !== JSON.stringify(names))
    throw new Error("El resultado pertenece a otro proyecto o a otra lista de clases.");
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
    throw new Error("El informe de Colab no es válido.");
  return run as Run;
}

export function ColabResults({ project, account }: { project: Project; account: string }) {
  const [run, setRun] = useState<Run>();
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const key = `cota.colab.${account}.${project.id}`;
  useEffect(() => {
    const data = localStorage.getItem(key);
    if (data) setRun(JSON.parse(data));
  }, [key]);
  async function read(file: File) {
    wait(true);
    warn("");
    try {
      const result = await parseResult(file, project);
      setRun(result);
      localStorage.setItem(key, JSON.stringify(result));
    } catch (e) {
      warn((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <article className="job colabResult">
      <div className="row wrap">
        <ChartNoAxesCombined />
        <strong>Google Colab</strong>
        <div className="grow" />
        <label className="outline filePick">
          {busy ? <LoaderCircle className="animate-spin" /> : <FileUp />}Importar resultados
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
        Selecciona el ZIP que genera el cuaderno. Solo se conserva el último informe en este navegador. Los
        pesos permanecen en tu ZIP.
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
              Informe JSON
            </button>
            <button
              type="button"
              className="link"
              onClick={() => {
                localStorage.removeItem(key);
                setRun(undefined);
              }}
            >
              Quitar informe
            </button>
          </div>
        </>
      )}
    </article>
  );
}
