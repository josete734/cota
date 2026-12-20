import {
  Archive,
  ArrowUpRight,
  Boxes,
  ChevronRight,
  CircleCheck,
  Cloud,
  CodeXml,
  Cpu,
  FileDown,
  FileUp,
  Folder,
  FolderOpen,
  Grid2X2,
  Image as ImageIcon,
  Layers,
  List,
  Monitor,
  PencilLine,
  Plus,
  Search,
  Settings,
  Star,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Coast } from "./coast";
import { api, type Project, type Session } from "./domain";
import { Modal } from "./forms";
import { PhotoImage } from "./photo";
import { defaults, type Preferences } from "./preferences";
import { download } from "./zip";

export function Brand() {
  return (
    <div className="brand">
      <svg
        aria-hidden="true"
        viewBox="0 0 36 36"
        width="32"
        height="32"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.5"
      >
        <path d="M13 4H4v9m19-9h9v9M4 23v9h9m10 0h9v-9" />
        <path d="M23 13a7 7 0 1 0 0 10" />
      </svg>
      Cota
    </div>
  );
}
export function SignIn({ error }: { error: string }) {
  return (
    <main className="signin">
      <section>
        <Brand />
        <div className="loginCopy">
          <div className="caption">Estudio de visión · Cometa</div>
          <h1>
            Tus imágenes.
            <br />
            Tu detector.
          </h1>
          <p>
            Entra con tu cuenta de Cometa para etiquetar imágenes y preparar entrenamientos en Google Colab.
          </p>
          <a className="primary" href="/auth/continue">
            Continuar con Cometa <ArrowUpRight />
          </a>
          <div className="loginProviders">
            <a className="outline" href="/auth/google">
              Google
            </a>
            <a className="outline" href="/auth/github">
              <CodeXml />
              GitHub
            </a>
          </div>
          {error && <p className="error">{error}</p>}
        </div>
        <small>
          Proyectos guardados en este navegador ·{" "}
          <a href="https://github.com/josete734/cota">Código abierto ↗</a>
        </small>
      </section>
      <div className="loginArt">
        <Coast portrait />
      </div>
    </main>
  );
}

export function PreferencesForm({
  value,
  session,
  save,
}: {
  value: Preferences;
  session: Session;
  save: (prefs: Preferences) => void;
}) {
  const [p, set] = useState(value);
  const [used, estimate] = useState("");
  useEffect(() => {
    if (!session.cloud || !navigator.storage?.estimate) return;
    navigator.storage
      .estimate()
      .then(({ usage, quota }) => {
        if (usage !== undefined && quota)
          estimate(
            `${(usage / 1024 ** 2).toFixed(1)} MB usados · ${(quota / 1024 ** 3).toFixed(1)} GB de cuota del sitio`,
          );
      })
      .catch(() => {});
  }, [session.cloud]);
  return (
    <form
      className="prefs"
      onSubmit={(e) => {
        e.preventDefault();
        save(p);
      }}
    >
      <div className="identity">
        <span className="avatar">{session.cloud ? <Cloud /> : <Monitor />}</span>
        <div>
          <strong>{session.name}</strong>
          <p>
            {session.cloud
              ? "Datos en este navegador. Exporta una copia antes de borrar los datos del sitio."
              : "Archivos y modelos en el directorio de datos de Cota."}
          </p>
          {used && <small>{used}</small>}
        </div>
      </div>
      {session.lan && (
        <a className="outline" href="/lan">
          <Monitor />
          Red local
          <ArrowUpRight />
        </a>
      )}
      <h3>Apariencia</h3>
      <div className="radios">
        {[
          ["lagoon", "Océano", "#057d77"],
          ["iris", "Índigo", "#5255c9"],
          ["ember", "Arcilla", "#bd4e24"],
        ].map(([accent, title, color]) => (
          <button
            type="button"
            className="outline"
            aria-pressed={p.accent === accent}
            key={accent}
            onClick={() => set({ ...p, accent })}
          >
            <i style={{ background: color }} />
            {title}
          </button>
        ))}
      </div>
      <h3>Entrenamiento por defecto</h3>
      <div className="two">
        <label>
          Motor
          <select value={p.device} onChange={(e) => set({ ...p, device: e.target.value })}>
            {!session.cloud && (
              <>
                <option value="cpu">CPU local</option>
                <option value="mps">Apple · MPS</option>
                <option value="0">NVIDIA · CUDA</option>
              </>
            )}
            <option value="colab">Google Colab</option>
          </select>
        </label>
        <label>
          Resolución
          <select value={p.size} onChange={(e) => set({ ...p, size: +e.target.value })}>
            {[128, 320, 640, 960, 1280].map((n) => (
              <option value={n} key={n}>
                {n} px
              </option>
            ))}
          </select>
        </label>
        <label>
          Épocas
          <input
            required
            type="number"
            value={p.epochs || ""}
            min={1}
            max={1000}
            onChange={(e) => set({ ...p, epochs: +e.target.value })}
          />
        </label>
        <label>
          Tamaño de lote
          <input
            required
            type="number"
            value={p.batch || ""}
            min={1}
            max={128}
            onChange={(e) => set({ ...p, batch: +e.target.value })}
          />
        </label>
      </div>
      {!session.cloud && (
        <label>
          Confianza inicial de YOLO · {Math.round(p.confidence * 100)} %
          <input
            type="range"
            min={1}
            max={99}
            value={Math.round(p.confidence * 100)}
            onChange={(e) => set({ ...p, confidence: +e.target.value / 100 })}
          />
        </label>
      )}
      <div className="row wrap">
        <button
          type="button"
          className="link"
          onClick={() => set({ ...defaults, device: session.cloud ? "colab" : "cpu" })}
        >
          Restablecer
        </button>
        <div className="grow" />
        <button className="primary" type="submit">
          Guardar ajustes
        </button>
      </div>
      {session.cloud && (
        <a href="/auth/logout" className="link">
          Salir de Cota
        </a>
      )}
    </form>
  );
}

type Props = {
  projects: Project[];
  session: Session;
  busy: boolean;
  settings: () => void;
  create: () => void;
  demo: (synthetic: boolean) => void;
  select: (id: number) => void;
  refresh: () => Promise<void>;
  report: (msg: string) => void;
  prefs: Preferences;
  save: (p: Preferences) => void;
};
export function Hub({
  projects,
  session,
  busy,
  settings,
  create,
  demo,
  select,
  refresh,
  report,
  prefs,
  save,
}: Props) {
  const [section, view] = useState("Proyectos");
  const [query, search] = useState("");
  const [editing, edit] = useState<Project>();
  const [copying, copy] = useState(false);
  const [problem, warn] = useState("");
  const [sort, order] = useState("recent");
  const active = projects.filter((p) => !p.archived);
  const pinned = active.filter((p) => p.favorite);
  const archived = projects.filter((p) => p.archived);
  const items = section === "Archivados" ? archived : section === "Favoritos" ? pinned : active;
  const visible = items
    .filter((p) =>
      [p.name, p.description, ...p.labels]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name, "es")
        : sort === "size"
          ? b.total - a.total
          : b.id - a.id,
    );
  const total = active.reduce((a, p) => a + p.total, 0),
    approved = active.reduce((a, p) => a + p.approved, 0);
  async function change(project: number, changes: Record<string, string | boolean>) {
    try {
      await api("configure", { project, changes });
      await refresh();
      edit(undefined);
    } catch (e) {
      (editing ? warn : report)((e as Error).message);
    }
  }
  const menus = [
    ["Proyectos", FolderOpen, active.length],
    ["Favoritos", Star, pinned.length],
    ["Archivados", Archive, archived.length],
  ] as const;
  const bannerKey = `cota.hide-sample.${session.account}`;
  const [hidden, hide] = useState(() => localStorage.getItem(bannerKey) === "yes");
  const cards = prefs.layout === "cards";
  return (
    <div className="hub">
      <aside className="side">
        <Brand />
        <div className="caption">Espacio de trabajo</div>
        <div className="menu">
          {menus.map(([title, Icon, count]) => (
            <button
              key={title}
              type="button"
              aria-pressed={section === title}
              onClick={() => {
                view(title);
                search("");
              }}
            >
              <Icon />
              {title}
              <span>{count}</span>
            </button>
          ))}
        </div>
        {!!pinned.length && (
          <div className="pins">
            <div className="caption">Acceso rápido</div>
            {pinned.slice(0, 6).map((p) => (
              <button type="button" key={p.id} onClick={() => select(p.id)}>
                <Folder />
                <span className="truncate">{p.name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="grow" />
        <div className="sideFoot">
          <a href="https://github.com/josete734/cota" target="_blank" rel="noreferrer">
            <CodeXml />
            GitHub <ArrowUpRight />
          </a>
          <button type="button" onClick={settings} title="Configuración">
            <Settings />
            <span>Configuración</span>
          </button>
        </div>
        <button type="button" className="profile" onClick={settings}>
          <span className="avatar">{session.cloud ? <Cloud /> : <Cpu />}</span>
          <span className="truncate">
            {session.name}
            <small>{session.cloud ? "Cometa · Web" : "Modo local"}</small>
          </span>
          <ChevronRight />
        </button>
      </aside>
      <main className="desk">
        <div className="row deskHead">
          <div>
            <h1>{section}</h1>
            <p>
              {active.length ? (
                <>
                  {total.toLocaleString("es-ES")} imágenes · {approved.toLocaleString("es-ES")} aprobadas ·{" "}
                  {active.reduce((n, p) => p.boxes + n, 0).toLocaleString("es-ES")} objetos
                </>
              ) : (
                "Estudio de visión artificial"
              )}
            </p>
          </div>
          <div className="grow" />
          <label title="Restaurar copia de proyecto" className="outline filePick restore">
            <FileUp />
            <span>{copying ? "Restaurando…" : "Restaurar copia"}</span>
            <input
              aria-label="Restaurar copia de proyecto"
              accept=".zip"
              type="file"
              disabled={copying}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                e.target.value = "";
                copy(true);
                try {
                  const id = session.cloud
                    ? (await (await import("./browser")).restore(file)).id
                    : (await api<{ id: number }>("restore", file)).id;
                  await refresh();
                  select(id);
                } catch (e) {
                  report((e as Error).message);
                } finally {
                  copy(false);
                }
              }}
            />
          </label>
          <button type="button" className="primary" onClick={create}>
            <Plus />
            Nuevo proyecto
          </button>
        </div>
        {section === "Proyectos" && !query && (!active.length || !hidden) && (
          <div className={active.length ? "feature compact" : "feature"}>
            {!!active.length && (
              <button
                type="button"
                className="hideSample"
                aria-label="Ocultar ejemplo"
                title="Ocultar ejemplo"
                onClick={() => {
                  hide(true);
                  localStorage.setItem(bannerKey, "yes");
                }}
              >
                <X />
              </button>
            )}
            <div className="featureCopy">
              <div className="caption">
                <span /> {active.length ? "Proyecto de ejemplo" : "Primer entrenamiento"}
              </div>
              <h2>
                {active.length ? "Entrena con el ejemplo" : "De la primera imagen a tu propio detector."}
              </h2>
              <p>
                {active.length
                  ? "60 imágenes sintéticas, cuatro clases y cajas listas para YOLO."
                  : "Crea un proyecto o prueba el flujo completo con 60 imágenes sintéticas ya etiquetadas."}
              </p>
              <div className="row wrap">
                <button type="button" disabled={busy} onClick={() => demo(true)}>
                  <Boxes />
                  {busy ? "Preparando…" : "Crear ejemplo"}
                  <ChevronRight />
                </button>
                {!session.cloud && (
                  <button type="button" disabled={busy} onClick={() => demo(false)}>
                    Probar con dos fotos
                  </button>
                )}
              </div>
            </div>
            <div className="featureArt">
              <Coast />
            </div>
          </div>
        )}
        {!active.length && section === "Proyectos" && !query ? (
          <div className="onboard">
            <h2>Tu flujo de trabajo</h2>
            <div>
              {(
                [
                  [
                    ImageIcon,
                    "01",
                    "Reúne imágenes",
                    "Importa fotos y anotaciones o empieza con datos sintéticos.",
                  ],
                  [
                    Layers,
                    "02",
                    "Revisa las cajas",
                    "Compara propuestas de IA y decide qué objetos aprobar.",
                  ],
                  [
                    CircleCheck,
                    "03",
                    "Entrena y evalúa",
                    session.cloud
                      ? "Prepara el conjunto para Colab y recupera las métricas."
                      : "Elige tu equipo o Colab y compara las métricas por clase.",
                  ],
                ] as const
              ).map(([Icon, n, title, desc]) => (
                <article key={n}>
                  <Icon />
                  <small>{n}</small>
                  <h3>{title}</h3>
                  <p>{desc}</p>
                </article>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="hubTools">
              {hidden && section === "Proyectos" && (
                <button
                  type="button"
                  title="Mostrar ejemplo"
                  className="outline"
                  onClick={() => {
                    hide(false);
                    localStorage.removeItem(bannerKey);
                  }}
                >
                  <Boxes />
                  Ejemplo
                </button>
              )}
              <div className="find">
                <Search />
                <input
                  placeholder="Buscar proyecto o clase"
                  aria-label="Buscar proyecto o clase"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {query && (
                  <button type="button" aria-label="Limpiar búsqueda" onClick={() => search("")}>
                    <X />
                  </button>
                )}
              </div>
              <div className="grow" />
              <select value={sort} aria-label="Ordenar proyectos" onChange={(e) => order(e.target.value)}>
                <option value="recent">Más recientes</option>
                <option value="name">Nombre</option>
                <option value="size">Más imágenes</option>
              </select>
              <div className="seg">
                {[
                  ["cards", Grid2X2, "Cuadrícula"],
                  ["list", List, "Lista"],
                ].map(([mode, Icon, title]) => (
                  <button
                    type="button"
                    aria-label={String(title)}
                    aria-pressed={prefs.layout === mode}
                    key={String(mode)}
                    onClick={() => save({ ...prefs, layout: String(mode) })}
                  >
                    <Icon />
                  </button>
                ))}
              </div>
            </div>
            <div className={cards ? "projectGrid" : "projectGrid rows"}>
              {visible.map((p) => (
                <article key={p.id} className="projectCard">
                  <button type="button" className="projectMain" onClick={() => select(p.id)}>
                    <span className="cover">
                      {p.cover ? <PhotoImage id={p.cover} thumb /> : <Folder />}
                      <span>
                        {p.labels.length} {p.labels.length === 1 ? "clase" : "clases"}
                      </span>
                    </span>
                    <span className="projectInfo">
                      <strong className="truncate">{p.name}</strong>
                      <small className="truncate">
                        {p.description || p.labels.map((l) => l.split("=")[0]).join(" · ")}
                      </small>
                      <span className="projectStats">
                        <span>{p.total} imágenes</span>
                        <span>{p.boxes} objetos</span>
                      </span>
                      <progress max={Math.max(1, p.total)} value={p.approved} />
                      <small>
                        {p.approved} de {p.total} aprobadas
                      </small>
                    </span>
                  </button>
                  <div className="cardActions">
                    <button
                      type="button"
                      aria-pressed={!!p.favorite}
                      title={p.favorite ? "Quitar de favoritos" : "Añadir a favoritos"}
                      onClick={() => change(p.id, { favorite: !p.favorite })}
                    >
                      <Star fill={p.favorite ? "currentColor" : "none"} />
                    </button>
                    <button
                      type="button"
                      title="Editar proyecto"
                      onClick={() => {
                        warn("");
                        edit(p);
                      }}
                    >
                      <PencilLine />
                    </button>
                    <button
                      type="button"
                      title={p.archived ? "Restaurar proyecto" : "Archivar proyecto"}
                      onClick={() => change(p.id, { archived: !p.archived })}
                    >
                      {p.archived ? <Undo2 /> : <Archive />}
                    </button>
                  </div>
                </article>
              ))}
            </div>
            {!visible.length && (
              <div className="empty">
                <FolderOpen />
                <h2>
                  {query
                    ? "Sin coincidencias"
                    : section === "Archivados"
                      ? "Sin proyectos archivados"
                      : "Sin favoritos"}
                </h2>
                <p>
                  {query
                    ? "Prueba con otro nombre o clase."
                    : section === "Favoritos"
                      ? "Marca una estrella para tener un proyecto a mano."
                      : "Aquí podrás recuperar los proyectos que archives."}
                </p>
              </div>
            )}
          </>
        )}
      </main>
      {editing && (
        <Modal title="Editar proyecto" close={() => edit(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              change(editing.id, { name: editing.name, description: editing.description.trim() });
            }}
          >
            <label>
              Nombre
              <input
                required
                maxLength={80}
                value={editing.name}
                onChange={(e) => edit({ ...editing, name: e.target.value })}
              />
            </label>
            <label>
              Descripción
              <input
                maxLength={180}
                value={editing.description}
                onChange={(e) => edit({ ...editing, description: e.target.value })}
              />
            </label>
            {session.cloud ? (
              <button
                type="button"
                className="outline"
                disabled={copying}
                onClick={async () => {
                  copy(true);
                  warn("");
                  try {
                    download(
                      await (await import("./browser")).backup(editing.id),
                      `cota-proyecto-${editing.id}.zip`,
                    );
                  } catch (e) {
                    warn((e as Error).message);
                  } finally {
                    copy(false);
                  }
                }}
              >
                <FileDown />
                {copying ? "Preparando…" : "Descargar copia del proyecto"}
              </button>
            ) : (
              <a className="outline" href={`/api/backup?project=${editing.id}`}>
                <FileDown />
                Descargar copia del proyecto
              </a>
            )}
            <small>
              Incluye fotos, clases, grupos, cajas, particiones y borradores. Compatible con Cota local y web.
              No incluye claves, trabajos de IA ni informes.
            </small>
            {problem && <p className="error">{problem}</p>}
            <button type="submit" className="primary">
              Guardar cambios
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
