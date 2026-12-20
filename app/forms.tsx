import { ArrowRight, Check, Cloud, Cpu, Keyboard, Plus, Scan, Search, Trash2, Upload, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { buildPackage, ColabSteps } from "./colab";
import {
  api,
  type Config,
  type Detail,
  datasetFile,
  initial,
  type Listing,
  type Photo,
  type Project,
  planPartitions,
  type Split,
} from "./domain";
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
export type CommandAction = { id: string; title: string; detail?: string; run: () => void };
export function CommandMenu({
  actions,
  choose,
}: {
  actions: CommandAction[];
  choose: (action: CommandAction) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const normalized = query.trim().toLocaleLowerCase();
  const visible = actions.filter((action) =>
    `${action.title} ${action.detail || ""}`.toLocaleLowerCase().includes(normalized),
  );
  const selected = Math.min(active, Math.max(0, visible.length - 1));
  function move(offset: number) {
    if (visible.length) setActive((selected + offset + visible.length) % visible.length);
  }
  return (
    <div className="commandMenu">
      <div className="find commandSearch">
        <Search />
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded="true"
          aria-controls="command-results"
          aria-label="Buscar herramienta o comando"
          placeholder="¿Qué quieres hacer?"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              move(e.key === "ArrowDown" ? 1 : -1);
            }
            if (e.key === "Enter" && visible[selected]) {
              e.preventDefault();
              choose(visible[selected]);
            }
          }}
        />
        <kbd>↑↓</kbd>
      </div>
      <div className="commandResults" id="command-results" role="listbox" aria-label="Comandos disponibles">
        {visible.map((action, index) => (
          <button
            type="button"
            role="option"
            aria-selected={index === selected}
            className={index === selected ? "active" : ""}
            key={action.id}
            onMouseEnter={() => setActive(index)}
            onFocus={() => setActive(index)}
            onClick={() => choose(action)}
          >
            <span>
              <strong>{action.title}</strong>
              {action.detail && <small>{action.detail}</small>}
            </span>
            <ArrowRight />
          </button>
        ))}
        {!visible.length && (
          <div className="commandEmpty">
            <Search />
            <p>No hay comandos para «{query}».</p>
            <small>Prueba «importar», «entrenar», «dataset» o «configuración».</small>
          </div>
        )}
      </div>
      <small className="commandHint">Enter para ejecutar · Esc para cerrar · ⌘K para volver a abrir</small>
    </div>
  );
}
const shortcutGroups = [
  {
    title: "En todo el estudio",
    rows: [
      ["⌘ / Ctrl + K", "Buscar herramientas y comandos"],
      ["?", "Abrir esta guía"],
      ["Esc", "Cerrar el diálogo o deseleccionar una caja"],
    ],
  },
  {
    title: "En el editor",
    rows: [
      ["← / →", "Imagen anterior o siguiente"],
      ["← / → con caja seleccionada", "Mover 1 px · con Mayús, 10 px"],
      ["B", "Dibujar una caja"],
      ["1–9", "Elegir la clase de la caja o del próximo dibujo"],
      ["⌘ / Ctrl + D", "Duplicar la caja seleccionada"],
      ["Supr / Retroceso", "Eliminar la caja seleccionada"],
      ["H", "Mostrar u ocultar propuestas"],
      ["Enter", "Aprobar y seguir"],
      ["⌘ / Ctrl + S", "Guardar borrador"],
      ["⌘ / Ctrl + Z", "Deshacer · con Mayús, rehacer"],
    ],
  },
];
export function ShortcutGuide() {
  return (
    <div className="shortcutGuide">
      <div className="shortcutIntro">
        <Keyboard />
        <p>Trabaja sin soltar el teclado. En Windows o Linux usa Ctrl en lugar de ⌘.</p>
      </div>
      {shortcutGroups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          {group.rows.map(([key, description]) => (
            <div className="row" key={key}>
              <span>{description}</span>
              <div className="grow" />
              <kbd>{key}</kbd>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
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
  qdivzero: "QDivZero",
  nan: "NaN",
  openai: "OpenAI",
  gemini: "Google Gemini",
  anthropic: "Anthropic",
  compatible: "Compatible con OpenAI",
  detector: "Detector HTTP",
};
const visionModels = {
  qdivzero: [
    ["unlimited:qwen/qwen-3.8-27b", "Qwen 3.8 27B · Unlimited"],
    ["unlimited:qwen/qwen3.6-35b", "Qwen 3.6 35B · Unlimited"],
    ["unlimited:z.ai/glm-5.3-flash", "GLM 5.3 Flash · Pro"],
    ["subscription:moonshotai/kimi-k3.1-pro", "Kimi K3.1 Pro · créditos"],
    ["subscription:openai/gpt-6.1-sol", "GPT-6.1 Sol · créditos"],
    ["subscription:openai/gpt-6.2-sol", "GPT-6.2 Sol · créditos"],
  ],
  nan: [
    ["qwen3.8-flash", "Qwen 3.8 Flash"],
    ["glm5.3-flash", "GLM 5.3 Flash"],
    ["qwen4-35b-a3b", "Qwen 4 35B A3B"],
    ["deepseek-v4-flash", "DeepSeek V4 Flash"],
    ["mimo-v2.6-flash", "MiMo V2.6 Flash"],
    ["qwen3.6", "Qwen 3.6"],
    ["gemma4", "Gemma 4"],
  ],
};
const examples = {
  yolo: "yolo26n.pt",
  qdivzero: visionModels.qdivzero[0][0],
  nan: visionModels.nan[0][0],
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-4-5",
  gemini: "gemini-2.5-flash",
  compatible: "gemma3",
  detector: "mi-detector",
};
function VisionModel({ config, change }: { config: Config; change: (id: string) => void }) {
  const { kind, model } = config;
  const choices = kind === "qdivzero" || kind === "nan" ? visionModels[kind] : undefined;
  const selected = choices?.find(([id]) => id === model);
  return (
    <>
      {choices && (
        <label>
          Modelo de visión
          <select value={selected ? model : ""} onChange={(e) => change(e.target.value)}>
            {choices.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value="">Otro identificador…</option>
          </select>
        </label>
      )}
      {selected ? (
        <small>{model}</small>
      ) : (
        <label>
          {choices ? "Identificador del modelo" : "Modelo de visión"}
          <input
            required
            maxLength={150}
            value={model}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => change(e.target.value)}
          />
        </label>
      )}
      {choices && (
        <small>
          {kind === "nan"
            ? "Usa la clave de inferencia de NaN (sk-)."
            : "El prefijo del modelo determina el plan y el consumo de créditos."}{" "}
          <a
            target="_blank"
            rel="noreferrer"
            href={kind === "nan" ? "https://nan.builders/docs/api" : "https://qdiv0.com/en/docs/unlimited"}
          >
            Ver documentación
          </a>
        </small>
      )}
    </>
  );
}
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
  start: (scope: string, relayCount: number) => Promise<void>;
  hasPhoto: boolean;
}) {
  const [scope, setScope] = useState(hasPhoto ? "current" : "pending");
  const [busy, setBusy] = useState(false);
  const enabled = configs.filter((c) => c.enabled);
  const external = enabled.filter((c) => c.kind !== "yolo");
  const relays = cloud ? enabled.filter((c) => c.kind === "qdivzero").length : 0;
  const [authorizedCount, authorize] = useState(0);
  const count =
    scope === "current"
      ? Number(hasPhoto)
      : scope === "all"
        ? listing.images.length
        : listing.images.filter((i) => !i.reviewed).length;
  function changeConfigs(next: Config[]) {
    authorize(0);
    setConfigs(next);
  }
  function update(id: string, patch: Partial<Config>) {
    changeConfigs(configs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (relays && authorizedCount !== count) return;
        authorize(0);
        setBusy(true);
        try {
          await start(scope, relays ? authorizedCount : 0);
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
                .filter(([k]) => !cloud || ["gemini", "openai", "anthropic", "nan", "qdivzero"].includes(k))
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
                onClick={() => changeConfigs(configs.filter((x) => x.id !== c.id))}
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
                <VisionModel config={c} change={(model) => update(c.id, { model })} />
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
            changeConfigs([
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
        <select
          value={scope}
          onChange={(e) => {
            authorize(0);
            setScope(e.target.value);
          }}
        >
          {hasPhoto && <option value="current">Imagen actual</option>}
          <option value="pending">Todas las pendientes</option>
          <option value="all">Todo el proyecto</option>
        </select>
      </label>
      {relays > 0 ? (
        <section className="relayNotice">
          <strong>
            <Cloud />
            QDivZero vía Cloudflare
          </strong>
          <p>
            El Worker de Cota reenviará a QDivZero una copia de cada imagen, las clases y tu clave API. El
            Worker no guarda estos datos. El proveedor puede cobrar por cada petición.
          </p>
          {external.length > relays && (
            <p>Los demás proveedores recibirán las imágenes y clases directamente desde el navegador.</p>
          )}
          <label className="consent">
            <input
              type="checkbox"
              required
              disabled={!count || busy}
              checked={count > 0 && authorizedCount === count}
              onChange={(e) => authorize(e.target.checked ? count : 0)}
            />
            Autorizo este envío de {count} {count === 1 ? "imagen" : "imágenes"} · {count * relays}{" "}
            {count * relays === 1 ? "petición" : "peticiones"} a QDivZero
          </label>
          <small>En Cota local puedes conectar directamente con QDivZero.</small>
        </section>
      ) : (
        external.length > 0 && (
          <p className="warning">
            Se enviarán copias de las imágenes y clases a los servicios elegidos.{" "}
            {cloud ? "La conexión se hace desde el navegador. Usa una clave propia y restringida." : ""} Puede
            haber costes. Las claves se olvidan al recargar la página.
          </p>
        )
      )}
      <button
        className="primary"
        disabled={busy || !enabled.length || !count || (relays > 0 && authorizedCount !== count)}
        type="submit"
      >
        <Scan />
        Autoetiquetar · {count} × {enabled.length}
      </button>
    </form>
  );
}

export function PartitionForm({ pid, images, finish, report }: Feedback & { pid: number; images: Photo[] }) {
  const approved = images.filter((image) => image.reviewed);
  const [ratios, setRatios] = useState<Record<Split, number>>({ train: 70, val: 20, test: 10 });
  const [busy, setBusy] = useState(false);
  const valid =
    ratios.train > 0 && ratios.val > 0 && ratios.test >= 0 && ratios.train + ratios.val + ratios.test === 100;
  const plan = valid && approved.length ? planPartitions(approved, ratios) : undefined;
  const changed = plan
    ? approved.filter((image) => plan.assignments.get(image.id) !== image.split).length
    : 0;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!plan) return;
        setBusy(true);
        let completed = 0;
        try {
          for (const image of approved) {
            const split = plan.assignments.get(image.id);
            if (!split || split === image.split) continue;
            const detail = await api<Detail>(`detail?id=${image.id}`);
            await api("review", {
              id: image.id,
              version: detail.image.version,
              boxes: detail.image.boxes,
              reviewed: true,
              split,
            });
            completed++;
          }
          finish(pid);
        } catch (e) {
          report(`${completed} imágenes actualizadas antes del error. ${(e as Error).message}`);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>
        Reparte las <strong>{approved.length} imágenes aprobadas</strong> de forma determinista. Las imágenes
        del mismo grupo permanecen juntas. No cambia cajas, clases ni estado de revisión.
      </p>
      <div className="partitionInputs">
        {(["train", "val", "test"] as const).map((split) => (
          <label key={split}>
            {split === "train" ? "Entrenamiento" : split === "val" ? "Validación" : "Prueba"} · %
            <input
              type="number"
              min={split === "test" ? 0 : 1}
              max={100}
              required
              value={ratios[split]}
              onChange={(e) => setRatios({ ...ratios, [split]: Number(e.target.value) })}
            />
          </label>
        ))}
      </div>
      {!valid && (
        <p className="warning">
          Los porcentajes deben sumar 100. Entrenamiento y validación son obligatorios.
        </p>
      )}
      {plan && (
        <div className="partitionPreview">
          <div className="row">
            <strong>Vista previa</strong>
            <div className="grow" />
            <small>
              {plan.groups} grupos · {changed} cambios
            </small>
          </div>
          {(["train", "val", "test"] as const).map((split) => (
            <div className="row" key={split}>
              <span>{split === "train" ? "Entrenamiento" : split === "val" ? "Validación" : "Prueba"}</span>
              <div className="grow" />
              <strong>{plan.counts[split]}</strong>
              <small>{Math.round((plan.counts[split] / approved.length) * 100)} %</small>
            </div>
          ))}
        </div>
      )}
      <small>
        Las imágenes pendientes conservan su partición actual. Revisa la vista previa antes de aplicar.
      </small>
      <button className="primary" disabled={!plan || !changed || busy} type="submit">
        <Check />
        {busy
          ? "Aplicando reparto…"
          : changed
            ? `Aplicar reparto a ${changed} imágenes`
            : "La distribución ya coincide"}
      </button>
    </form>
  );
}

export const trainingPresets = [
  {
    id: "quick",
    name: "Prueba rápida",
    description: "Comprueba el circuito en pocos minutos",
    epochs: 5,
    size: 320,
    batch: 8,
    patience: 5,
  },
  {
    id: "balanced",
    name: "Equilibrado",
    description: "Buen punto de partida para un dataset revisado",
    epochs: 50,
    size: 640,
    batch: 16,
    patience: 30,
  },
  {
    id: "detail",
    name: "Objetos pequeños",
    description: "Más resolución y tiempo de aprendizaje",
    epochs: 150,
    size: 960,
    batch: 8,
    patience: 50,
  },
] as const;

export function Training({
  pid,
  listing,
  finish,
  report,
  prefs,
  cloud,
  colabCli,
}: Feedback & { pid: number; listing: Listing; prefs: Preferences; cloud: boolean; colabCli?: boolean }) {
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
  const [delivery, setDelivery] = useState("notebook");
  const [consent, setConsent] = useState(false);
  const direct = colab && !cloud && colabCli && delivery !== "notebook";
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
          if (colab && !direct) {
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
          await api("train", {
            project: pid,
            model,
            epochs,
            size,
            device: direct ? delivery : device,
            options,
            consent: direct && consent,
          });
          finish();
        } catch (e) {
          report((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset className="presetField">
        <legend>Configuración guiada</legend>
        <div className="presetGrid">
          {trainingPresets.map((preset) => (
            <button
              type="button"
              className="preset"
              key={preset.id}
              onClick={() => {
                setEpochs(preset.epochs);
                setSize(preset.size);
                setOptions((current) => ({ ...current, batch: preset.batch, patience: preset.patience }));
              }}
            >
              <strong>{preset.name}</strong>
              <small>{preset.description}</small>
              <span>
                {preset.epochs} épocas · {preset.size} px · lote {preset.batch}
              </span>
            </button>
          ))}
        </div>
      </fieldset>
      <div className="radios">
        {!cloud && (
          <button
            type="button"
            className="outline"
            aria-pressed={!colab}
            onClick={() => {
              setConsent(false);
              setDevice(prefs.device === "colab" ? "cpu" : prefs.device);
            }}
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
      {colab && !cloud && colabCli && (
        <label>
          Método de conexión
          <select
            value={delivery}
            onChange={(e) => {
              setDelivery(e.target.value);
              setConsent(false);
            }}
          >
            <option value="notebook">Cuaderno de Google · ZIP manual</option>
            <option value="colab-cpu">Desde Cota · CPU de Colab</option>
            <option value="colab-t4">Desde Cota · GPU NVIDIA T4</option>
          </select>
        </label>
      )}
      {direct ? (
        <div className="steps">
          <strong>CLI de Colab detectada · CPU y GPU T4 verificadas</strong>
          <p>
            Comprueba el acceso de Google con <code>colab usage</code> en Terminal. Deja Cota local en marcha.
            Los pesos y las métricas volverán a Actividad.
          </p>
          <small>
            Solo pesos iniciales oficiales. Máximo 160 MiB. La disponibilidad y el consumo dependen de tu
            cuenta.
          </small>
        </div>
      ) : (
        <p>
          {colab
            ? "Descarga las imágenes aprobadas, las cajas y los ajustes en un ZIP. Tú decides cuándo subirlo al cuaderno de Google. La GPU depende de la disponibilidad."
            : "Se guardará una copia de la versión aprobada. Las revisiones posteriores se aplicarán al siguiente entrenamiento."}
        </p>
      )}
      {colab && (cloud || !colabCli) && (
        <small>
          Para lanzar el entrenamiento sin salir del estudio, abre Cota local con la{" "}
          <a target="_blank" rel="noreferrer" href="https://github.com/googlecolab/google-colab-cli">
            CLI oficial de Colab
          </a>{" "}
          instalada.
        </small>
      )}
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
      <div className="trainingData">
        {(["train", "val", "test"] as const).map((split) => {
          const count = valid.filter((i) => i.split === split);
          const boxes = count.reduce((n, image) => n + image.count, 0);
          return (
            <div key={split}>
              <small>{split === "train" ? "Entrenamiento" : split === "val" ? "Validación" : "Prueba"}</small>
              <strong>{count.length}</strong>
              <span>{boxes} cajas</span>
            </div>
          );
        })}
      </div>
      {!ready && (
        <p className="warning">
          Hace falta una imagen aprobada con cajas en entrenamiento y otra en validación. Puedes elegir la
          partición en el editor.
        </p>
      )}
      {direct && (
        <label className="consent warning">
          <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          Autorizo enviar las imágenes aprobadas, las etiquetas y los ajustes a Google y usar{" "}
          {delivery === "colab-t4" ? "una GPU T4" : "CPU"} de mi cuenta. Puede consumir unidades de cómputo.
        </label>
      )}
      <button className="primary" type="submit" disabled={!ready || busy || (direct && !consent)}>
        <Check />
        {busy
          ? "Preparando…"
          : direct
            ? "Entrenar en Google Colab"
            : colab
              ? "Preparar ZIP para Colab"
              : "Iniciar entrenamiento"}
      </button>
    </form>
  );
}
