import { ArrowRight, Check, Cloud, Cpu, Plus, Scan, Trash2, Upload, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { buildPackage, ColabSteps } from "./colab";
import { api, type Config, datasetFile, initial, type Listing, type Project } from "./domain";
import type { Preferences } from "./preferences";
import { download } from "./zip";

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="row">
        <h2>{title}</h2>
        <button type="button" title="Cerrar" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
type Feedback = { finish: (id?: number) => void; report: (message: string) => void };
export function ProjectForm({ project, finish, report }: Feedback & { project?: Project }) {
  const [name, setName] = useState(project?.name ?? "");
  const [labels, setLabels] = useState(project?.labels.join("\n") ?? "");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const classes = labels
          .split(/[\n,]/)
          .map((s) => s.trim())
          .filter(Boolean);
        try {
          const result = await api<{ id?: number }>(project ? "labels" : "project", {
            name,
            labels: classes,
            project: project?.id,
          });
          finish(result.id ?? project?.id);
        } catch (e) {
          report((e as Error).message);
        }
      }}
    >
      {!project && (
        <label>
          Nombre del proyecto
          <input
            required
            maxLength={80}
            placeholder="Fauna del bosque"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      )}
      <label>
        Clases
        <textarea
          rows={5}
          value={labels}
          required
          onChange={(e) => setLabels(e.target.value)}
          placeholder={"Persona=person\nCoche=car\nPerro=dog"}
        />
      </label>
      <p>
        Una por línea. Para YOLO preentrenado, añade el nombre inglés después de =. Por ejemplo, «Coche=car».
        Puedes incluir más alias con otro =.
      </p>
      {project && (
        <p>
          Conserva el nombre y el orden de las clases existentes. Puedes editar alias y añadir clases al
          final.
        </p>
      )}
      <button className="primary" type="submit">
        {project ? "Guardar clases" : "Crear proyecto"}
        <ArrowRight />
      </button>
    </form>
  );
}

export function ImportForm({ pid, finish, report }: Feedback & { pid: number }) {
  const [batch, setBatch] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<number>();
  const [result, setResult] = useState("");
  async function upload() {
    let duplicates = 0,
      errors = 0,
      last = "";
    setProgress(0);
    for (const [i, file] of files.entries()) {
      try {
        const query = new URLSearchParams({ project: String(pid), name: file.name, batch: batch.trim() });
        const row = await api<{ duplicate: boolean }>(`upload?${query}`, file);
        if (row.duplicate) duplicates++;
      } catch (e) {
        errors++;
        last = `${file.name} · ${(e as Error).message}`;
      }
      setProgress(i + 1);
    }
    if (duplicates || errors) {
      setResult(
        `${files.length - duplicates - errors} nuevas · ${duplicates} duplicadas · ${errors} fallidas. ${last}`,
      );
      report("");
    } else finish();
  }
  return (
    <div className="form">
      <label className="drop">
        <Upload size={24} />
        {files.length === 1
          ? "1 imagen seleccionada"
          : files.length
            ? `${files.length} imágenes seleccionadas`
            : "Selecciona imágenes"}
        <input
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          disabled={progress !== undefined}
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        />
        <small>JPG, PNG o WebP · 32 MB y 36 Mpx por imagen</small>
      </label>
      <label>
        Grupo de origen (opcional)
        <input
          maxLength={80}
          disabled={progress !== undefined}
          value={batch}
          onChange={(e) => setBatch(e.target.value)}
          placeholder="Vuelo 03, cámara sur…"
        />
      </label>
      <p>
        Las imágenes del mismo grupo siempre comparten partición. Deja el campo vacío para repartir las
        imágenes por separado.
      </p>
      {result ? (
        <>
          <p>{result}</p>
          <button type="button" className="primary" onClick={() => finish()}>
            Terminar
          </button>
        </>
      ) : (
        <button
          type="button"
          className="primary"
          disabled={!files.length || progress !== undefined}
          onClick={upload}
        >
          {progress !== undefined ? `Importando ${progress} de ${files.length}` : "Importar imágenes"}
        </button>
      )}
    </div>
  );
}

const kinds = {
  yolo: "YOLO local",
  openai: "OpenAI",
  gemini: "Google Gemini",
  anthropic: "Anthropic",
  compatible: "Compatible con OpenAI",
  detector: "Detector HTTP",
};
const examples = {
  yolo: "yolo26n.pt",
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-4-5",
  gemini: "gemini-2.5-flash",
  compatible: "gemma3",
  detector: "mi-detector",
};
export function Models({
  cloud,
  configs,
  setConfigs,
  listing,
  start,
  hasPhoto,
}: {
  cloud: boolean;
  configs: Config[];
  setConfigs: (cfg: Config[]) => void;
  listing: Listing;
  start: (scope: string) => Promise<void>;
  hasPhoto: boolean;
}) {
  const [scope, setScope] = useState(hasPhoto ? "current" : "pending");
  const [busy, setBusy] = useState(false);
  const enabled = configs.filter((c) => c.enabled);
  const external = enabled.filter((c) => c.kind !== "yolo");
  const count =
    scope === "current"
      ? Number(hasPhoto)
      : scope === "all"
        ? listing.images.length
        : listing.images.filter((i) => !i.reviewed).length;
  function update(id: string, patch: Partial<Config>) {
    setConfigs(configs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await start(scope);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>Activa uno o varios modelos. Cada uno genera su propia capa de propuestas.</p>
      {configs.map((c) => (
        <fieldset key={c.id}>
          <div className="row">
            <input
              type="checkbox"
              aria-label={`Activar ${kinds[c.kind]}`}
              checked={c.enabled}
              onChange={(e) => update(c.id, { enabled: e.target.checked })}
            />
            {c.kind === "yolo" ? <Cpu /> : <Cloud />}
            <select
              value={c.kind}
              aria-label="Tipo de conexión"
              onChange={(e) => {
                const kind = e.target.value as Config["kind"];
                update(c.id, {
                  kind,
                  model: examples[kind],
                  url: kind === "compatible" ? "http://127.0.0.1:11434/v1/chat/completions" : "",
                  key: "",
                });
              }}
            >
              {Object.entries(kinds)
                .filter(([k]) => !cloud || ["gemini", "openai", "anthropic"].includes(k))
                .map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
            </select>
            {configs.length > 1 && (
              <button
                type="button"
                title="Quitar conexión"
                onClick={() => setConfigs(configs.filter((x) => x.id !== c.id))}
              >
                <Trash2 />
              </button>
            )}
          </div>
          {c.enabled &&
            (c.kind === "yolo" ? (
              <>
                <label>
                  Pesos
                  <select value={c.model} onChange={(e) => update(c.id, { model: e.target.value })}>
                    {listing.models.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Confianza mínima · {Math.round(c.confidence * 100)} %
                  <input
                    type="range"
                    min="0.01"
                    max="0.99"
                    step="0.01"
                    value={c.confidence}
                    onChange={(e) => update(c.id, { confidence: Number(e.target.value) })}
                  />
                </label>
                <small>
                  Los pesos oficiales se descargan si faltan. Añade tus propios archivos .pt de confianza en
                  data/models.
                </small>
              </>
            ) : (
              <>
                <label>
                  Modelo de visión
                  <input required value={c.model} onChange={(e) => update(c.id, { model: e.target.value })} />
                </label>
                {["compatible", "detector"].includes(c.kind) && (
                  <label>
                    URL completa del servicio
                    <input
                      type="url"
                      required
                      value={c.url}
                      placeholder="https://ejemplo.com/detect"
                      onChange={(e) => update(c.id, { url: e.target.value, key: "" })}
                    />
                  </label>
                )}
                <label>
                  Clave API
                  <input
                    type="password"
                    autoComplete="off"
                    required={!["compatible", "detector"].includes(c.kind)}
                    value={c.key}
                    onChange={(e) => update(c.id, { key: e.target.value })}
                    placeholder="Solo en memoria"
                  />
                </label>
              </>
            ))}
        </fieldset>
      ))}
      {configs.length < 6 && (
        <button
          type="button"
          className="outline"
          onClick={() =>
            setConfigs([
              ...configs,
              { ...initial, id: crypto.randomUUID(), kind: "openai", model: examples.openai },
            ])
          }
        >
          <Plus />
          Añadir modelo
        </button>
      )}
      <label>
        Procesar
        <select value={scope} onChange={(e) => setScope(e.target.value)}>
          {hasPhoto && <option value="current">Imagen actual</option>}
          <option value="pending">Todas las pendientes</option>
          <option value="all">Todo el proyecto</option>
        </select>
      </label>
      {external.length > 0 && (
        <p className="warning">
          Se enviarán copias de las imágenes y clases a los servicios elegidos.{" "}
          {cloud ? "La conexión se hace desde el navegador. Usa una clave propia y restringida." : ""} Puede
          haber costes. Las claves se olvidan al recargar la página.
        </p>
      )}
      <button className="primary" disabled={busy || !enabled.length || !count} type="submit">
        <Scan />
        Autoetiquetar · {count} × {enabled.length}
      </button>
    </form>
  );
}

export function Training({
  pid,
  listing,
  finish,
  report,
  prefs,
  cloud,
}: Feedback & { pid: number; listing: Listing; prefs: Preferences; cloud: boolean }) {
  const [model, setModel] = useState("yolo26n.pt"),
    [epochs, setEpochs] = useState(prefs.epochs),
    [size, setSize] = useState(prefs.size),
    [device, setDevice] = useState(prefs.device);
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState({
    batch: prefs.batch,
    seed: 0,
    patience: 20,
    mosaic: 1,
    flip: 0.5,
    evaluate: false,
  });
  const [prepared, packageName] = useState("");
  const colab = device === "colab";
  const valid = listing.images.filter((i) => i.reviewed && i.count);
  const ready = ["train", "val"].every((s) => valid.some((i) => i.split === s));
  if (prepared)
    return (
      <div className="form">
        <ColabSteps name={prepared} />
        <button type="button" className="outline" onClick={() => packageName("")}>
          Cambiar parámetros
        </button>
        <button type="button" className="primary" onClick={() => finish()}>
          Ir a Actividad
        </button>
      </div>
    );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          if (colab) {
            const result = await buildPackage(await datasetFile(pid, "yolo"), {
              model,
              epochs,
              size,
              options,
            });
            const filename = `cota-${result.version}.zip`;
            download(result.data, filename);
            packageName(filename);
            return;
          }
          await api("train", { project: pid, model, epochs, size, device, options });
          finish();
        } catch (e) {
          report((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="radios">
        {!cloud && (
          <button
            type="button"
            className="outline"
            aria-pressed={!colab}
            onClick={() => setDevice(prefs.device === "colab" ? "cpu" : prefs.device)}
          >
            <Cpu />
            Este equipo
          </button>
        )}
        <button
          type="button"
          className="outline"
          aria-pressed={colab}
          onClick={() => {
            setDevice("colab");
            if (!["yolo26n.pt", "yolo11n.pt"].includes(model)) setModel("yolo26n.pt");
          }}
        >
          <Cloud />
          Google Colab
        </button>
      </div>
      <p>
        {colab
          ? "Descarga las imágenes aprobadas, las cajas y los ajustes en un ZIP. Tú decides cuándo subirlo al cuaderno de Google. La GPU depende de la disponibilidad."
          : "Se guardará una copia de la versión aprobada. Las revisiones posteriores se aplicarán al siguiente entrenamiento."}
      </p>
      <label>
        Modelo inicial
        <select value={model} onChange={(e) => setModel(e.target.value)}>
          {(colab ? ["yolo26n.pt", "yolo11n.pt"] : listing.models).map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      <div className="two">
        <label>
          Épocas
          <input
            required
            type="number"
            min={1}
            max={1000}
            value={epochs || ""}
            onChange={(e) => setEpochs(+e.target.value)}
          />
        </label>
        <label>
          Resolución
          <select value={size} onChange={(e) => setSize(+e.target.value)}>
            {[128, 320, 640, 960, 1280].map((n) => (
              <option key={n} value={n}>
                {n} px
              </option>
            ))}
          </select>
        </label>
      </div>
      {!colab && (
        <label>
          Dispositivo
          <select value={device} onChange={(e) => setDevice(e.target.value)}>
            <option value="cpu">CPU</option>
            <option value="mps">Apple Silicon · MPS</option>
            <option value="0">NVIDIA · CUDA 0</option>
          </select>
        </label>
      )}
      <details className="advanced">
        <summary>Ajustes avanzados</summary>
        <div className="two">
          {(
            [
              ["batch", "Tamaño de lote", 1, 128, 1],
              ["patience", "Paciencia", 0, 1000, 1],
              ["seed", "Semilla", 0, 2147483647, 1],
              ["mosaic", "Mosaico", 0, 1, 0.05],
              ["flip", "Volteo horizontal", 0, 1, 0.05],
            ] as const
          ).map(([key, title, min, max, step]) => (
            <label key={key}>
              {title}
              <input
                type="number"
                required
                min={min}
                max={max}
                step={step}
                value={options[key]}
                onChange={(e) => setOptions({ ...options, [key]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
        <small>
          Paciencia 0 desactiva la parada temprana. Mosaico y volteo son probabilidades entre 0 y 1.
        </small>
      </details>
      <label className="consent">
        <input
          type="checkbox"
          checked={options.evaluate}
          disabled={!valid.some((i) => i.split === "test")}
          onChange={(e) => setOptions({ ...options, evaluate: e.target.checked })}
        />
        Evaluar los mejores pesos en prueba
      </label>
      <small>
        {valid.some((i) => i.split === "test")
          ? "Reserva esta evaluación para el modelo final. Ajustar con sus resultados sesga la estimación."
          : "Aprueba imágenes con objetos en prueba para activar la evaluación final."}
      </small>
      {!ready && (
        <p className="warning">
          Hace falta una imagen aprobada con cajas en entrenamiento y otra en validación. Puedes elegir la
          partición en el editor.
        </p>
      )}
      <button className="primary" type="submit" disabled={!ready || busy}>
        <Check />
        {busy ? "Preparando…" : colab ? "Preparar ZIP para Colab" : "Iniciar entrenamiento"}
      </button>
    </form>
  );
}
