"use client";
import {
  Activity,
  ArrowRight,
  Boxes,
  Check,
  ChevronDown,
  Circle,
  Database,
  Download,
  FolderPlus,
  Images,
  Layers3,
  LoaderCircle,
  PanelLeft,
  Plus,
  Scan,
  Search,
  Settings2,
  Square,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Detail, initial, type Listing, type Project, pending, splits, states } from "./domain";
import { Editor } from "./editor";
import { ImportForm, Modal, Models, ProjectForm, Training } from "./forms";

const tabs = ["Etiquetar", "Dataset", "Actividad"] as const;
const titles = {
  create: "Nuevo proyecto",
  labels: "Clases y alias",
  upload: "Importar imágenes",
  models: "Modelos de IA",
  train: "Entrenar con YOLO",
};
const blank: Listing = { jobs: [], models: ["yolo26n.pt"], images: [] };

function Brand() {
  return (
    <div className="brand">
      <svg
        aria-hidden="true"
        width="30"
        height="30"
        viewBox="0 0 32 32"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.5"
      >
        <path d="M12 4H4v8m16-8h8v8M4 20v8h8m16-8v8h-8" />
        <path d="M21 13a6 6 0 1 0 0 6" />
      </svg>
      Cota
    </div>
  );
}
function Welcome({ create, demo, busy }: { create: () => void; demo: () => void; busy: boolean }) {
  return (
    <main className="welcome">
      <article>
        <div className="eyebrow">
          <span /> Estudio de visión · Local
        </div>
        <h1>
          De imágenes a<br />
          un detector <em>propio.</em>
        </h1>
        <p>
          Compara las propuestas de varios modelos, corrige cada caja y entrena YOLO con las imágenes que
          apruebes.
        </p>
        <div className="actions">
          <button type="button" className="primary" onClick={create}>
            <Plus />
            Nuevo proyecto
          </button>
          <button type="button" className="outline" onClick={demo} disabled={busy}>
            Probar con dos fotos
            <ArrowRight />
          </button>
        </div>
        <small>El ejemplo usa YOLO26n en tu equipo. No necesita clave API.</small>
      </article>
      <div className="art">
        <svg
          viewBox="0 0 560 480"
          role="img"
          aria-label="Ejemplo ilustrado de un detector de árboles y refugios"
        >
          <defs>
            <pattern id="grid" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="#5c685c" opacity=".23" />
            </pattern>
            <g id="tree">
              <path d="M-3 0v-22h6V0" fill="#524739" />
              <path d="M0-110l-20 47h9l-19 33h11L-36-9h72L19-30h11L11-63h9Z" fill="currentColor" />
              <path d="M0-110l20 47h-9l19 33H19L36-9H0Z" fill="#132f29" opacity=".25" />
            </g>
          </defs>
          <path fill="#d9e3da" d="M0 0h560v480H0z" />
          <circle cx="404" cy="122" r="70" fill="#fff3c9" />
          <path d="M0 207L120 105l50 39 71-80 181 174 95-107 43 40v190H0Z" fill="#a6bcb5" />
          <path d="M241 64l-71 80 37-18 17 10 18-21 25 15 13-7 32 9z" fill="#f3f5e9" />
          <path d="M0 205l90-50 67 22 107 78 87-48 53 24 156-63v224H0Z" fill="#748f7d" />
          <path d="M0 260q111-64 245 18t315-12v214H0" fill="#46705c" />
          <path d="M0 333q140 23 272-17t288-5v169H0Z" fill="#93a669" />
          <path d="M0 405q288-124 560-36v111H0" fill="#bec381" />
          <path d="M170 480q-17-45 109-81t59-67q120 22-4 64t-48 84Z" fill="#ebd5a5" />
          {[
            [-10, 329, 1.3],
            [34, 356, 0.91],
            [99, 363, 1.8],
            [168, 345, 1.15],
            [211, 336, 0.71],
            [503, 318, 1.1],
            [551, 365, 1.72],
            [460, 355, 1.38],
            [430, 388, 0.7],
            [106, 497, 0.93],
            [38, 492, 1.48],
            [516, 512, 1.44],
          ].map(([x, y, s]) => (
            <use
              key={x}
              href="#tree"
              transform={`translate(${x} ${y}) scale(${s})`}
              color={s > 1.3 ? "#143f37" : "#295444"}
            />
          ))}
          <path d="M276 332v-55l35-39 33 39v55Z" fill="#faf2ce" />
          <path d="M344 277h54v55h-54" fill="#cb865b" />
          <path d="M268 280l43-50 57 1 38 49h-64l-31-37-32 37Z" fill="#9a3e24" />
          <path d="M301 332v-33h17v33m39-30v-12h14v12" fill="#372f26" />
          <path fill="url(#grid)" d="M0 0h560v480H0z" />
          <g strokeWidth="2.5" fill="none">
            <path stroke="#bdfa71" d="M32 157h135v211H32z" />
            <path stroke="#ff733c" d="M260 223h152v116H260z" />
          </g>
          <path fill="#bdfa71" d="M31 130h78v28H31z" />
          <path fill="#ff733c" d="M259 196h94v28h-94z" />
          <g fontSize="15" fontWeight="600" fill="#18261e">
            <text x="42" y="149">
              Árbol
            </text>
            <text x="269" y="215">
              Refugio
            </text>
          </g>
        </svg>
      </div>
    </main>
  );
}

export default function Page() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [pid, setPid] = useState<number>();
  const [ready, setReady] = useState(false);
  const [listing, setListing] = useState<Listing>(blank);
  const [id, setId] = useState<number>();
  const [detail, setDetail] = useState<Detail>();
  const [tab, setTab] = useState<(typeof tabs)[number]>("Etiquetar");
  const [modal, setModal] = useState<keyof typeof titles>();
  const [configs, setConfigs] = useState([initial]);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const [notice, setNotice] = useState("");
  const [query, search] = useState("");
  const [filter, setFilter] = useState("all");
  const [showQueue, toggle] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [revision, reload] = useState(0);
  const editing = useRef(false);
  const markDirty = useCallback((changed: boolean) => {
    editing.current = changed;
    setDirty(changed);
  }, []);
  const sequence = useRef(0);
  const project = projects.find((p) => p.id === pid);
  const { images, jobs } = listing;
  const active = jobs.filter(pending);
  const approved = images.filter((i) => i.reviewed);
  const labels = project?.labels.map((s) => s.split("=")[0]) ?? [];
  const current = images.find((i) => i.id === id);
  const visible = images.filter(
    (i) =>
      (filter === "all" || (filter === "pending" ? !i.reviewed : !!i.reviewed)) &&
      i.name.toLowerCase().includes(query.toLowerCase()),
  );
  const index = images.findIndex((i) => i.id === id);
  function leave() {
    return !dirty || window.confirm("Hay cambios sin guardar. ¿Descartarlos?");
  }
  function choosePhoto(target?: number, force = false) {
    if (!force && !leave()) return;
    setDirty(false);
    setId(target);
    toggle(false);
    setTab("Etiquetar");
  }
  function switchProject(target: number) {
    sequence.current++;
    setPid(target);
    localStorage.setItem("cota.project", String(target));
    setListing(blank);
    setConfigs([initial]);
    setDetail(undefined);
    choosePhoto(undefined, true);
    search("");
    setFilter("all");
    report("");
    setNotice("");
  }
  const loadProjects = useCallback(async (target?: number) => {
    const all = await api<Project[]>("projects");
    setProjects(all);
    const preferred = target ?? Number(localStorage.getItem("cota.project"));
    setPid(all.find((p) => p.id === preferred)?.id ?? all[0]?.id);
    setReady(true);
  }, []);
  useEffect(() => {
    loadProjects().catch((e) => {
      report(e.message);
      setReady(true);
    });
  }, [loadProjects]);
  useEffect(() => {
    if (!pid) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const token = ++sequence.current;
    async function refresh() {
      try {
        const data = await api<Listing>(`list?project=${pid}&v=${revision}`);
        if (!alive || token !== sequence.current) return;
        setListing(data);
        const latest = data.jobs[0];
        if (latest?.status === "error" && latest.message) setNotice(`Error en actividad · ${latest.message}`);
        setId((old) => (data.images.some((i) => i.id === old) ? old : data.images[0]?.id));
        if (data.jobs.some(pending)) timer = setTimeout(refresh, 1000);
      } catch (e) {
        if (alive) report((e as Error).message);
      }
    }
    void refresh();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [pid, revision]);
  const detailUrl = id ? `detail?id=${id}&v=${current?.version}-${current?.predictions}-${revision}` : "";
  useEffect(() => {
    if (!detailUrl) return;
    let alive = true;
    api<Detail>(detailUrl)
      .then((data) => {
        if (alive)
          setDetail((old) =>
            old &&
            old.image.id === data.image.id &&
            editing.current &&
            old.image.version !== data.image.version
              ? { ...old, predictions: data.predictions }
              : data,
          );
      })
      .catch((e) => {
        if (alive) report(e.message);
      });
    return () => {
      alive = false;
    };
  }, [detailUrl]);
  useEffect(() => {
    function before(e: BeforeUnloadEvent) {
      if (dirty) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [dirty]);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timeout);
  }, [notice]);
  function open(name: keyof typeof titles) {
    report("");
    setModal(name);
  }
  function finish(target?: number) {
    setModal(undefined);
    report("");
    reload((n) => n + 1);
    if (target) {
      if (pid !== target) switchProject(target);
      loadProjects(target).catch((e) => report(e.message));
    }
  }
  function saved(advance: boolean) {
    if (advance) {
      const next = [...images.slice(index + 1), ...images.slice(0, index)].find((i) => !i.reviewed);
      if (next) choosePhoto(next.id, true);
      else setNotice("Todas las imágenes están revisadas. Ya puedes exportar o entrenar.");
    } else setNotice("Borrador guardado.");
    reload((n) => n + 1);
  }
  async function demo() {
    setBusy(true);
    try {
      const row = await api<{ id: number }>("demo", {});
      finish(row.id);
    } catch (e) {
      report((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function start(scope: string) {
    try {
      await api("predict", { project: pid, id, configs: configs.filter((c) => c.enabled), scope });
      finish();
      setNotice("Autoetiquetado iniciado. Sigue el progreso en Actividad.");
    } catch (e) {
      report((e as Error).message);
    }
  }
  const feedback = { finish, report };
  if (!ready)
    return (
      <main className="loading">
        <Brand />
        <LoaderCircle className="animate-spin" />
      </main>
    );
  return (
    <>
      <header className="top">
        <Brand />
        {project && (
          <>
            <div className="switch">
              <Layers3 />
              <select
                aria-label="Proyecto"
                value={pid}
                onChange={(e) => {
                  if (!leave()) return;
                  if (e.target.value === "new") open("create");
                  else switchProject(Number(e.target.value));
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="new">＋ Nuevo proyecto</option>
              </select>
              <ChevronDown />
            </div>
            <button
              type="button"
              title="Crear proyecto"
              className="new"
              onClick={() => {
                if (leave()) open("create");
              }}
            >
              <FolderPlus />
            </button>
            <nav>
              {tabs.map((name, i) => {
                const Icon = [Scan, Database, Activity][i];
                return (
                  <button
                    type="button"
                    key={name}
                    className={tab === name ? "current" : ""}
                    onClick={() => {
                      if (tab !== name && leave()) {
                        setDirty(false);
                        setTab(name);
                        reload((n) => n + 1);
                      }
                    }}
                  >
                    <Icon />
                    {name}
                    {i === 2 && !!active.length && <span className="dot" />}
                  </button>
                );
              })}
            </nav>
            <div className="grow" />
            <button type="button" title="Clases y alias" onClick={() => open("labels")}>
              <Settings2 />
              <span className="wide">Clases</span>
            </button>
            <button
              type="button"
              className="primary"
              title="Modelos y autoetiquetado"
              onClick={() => open("models")}
            >
              <Boxes />
              <span>{images.length ? "Autoetiquetar" : "Modelos"}</span>
            </button>
          </>
        )}
        {!project && (
          <>
            <div className="grow" />
            <small>YOLO · v0.1</small>
          </>
        )}
      </header>
      {!modal && (error || notice) && (
        <div className={`toast ${error ? "danger" : ""}`} role="status">
          {error || notice}
          <button
            type="button"
            title="Cerrar aviso"
            onClick={() => {
              report("");
              setNotice("");
            }}
          >
            <X />
          </button>
        </div>
      )}
      {!project ? (
        <Welcome create={() => open("create")} demo={demo} busy={busy} />
      ) : tab === "Etiquetar" ? (
        <main className={`studio ${showQueue ? "showQueue" : ""}`}>
          <button type="button" className="toggle" onClick={() => toggle(!showQueue)}>
            <PanelLeft />
            {showQueue ? "Cerrar lista" : "Imágenes"} · {approved.length}/{images.length}
          </button>
          <aside className="rail">
            <div className="section">
              <div className="row">
                <h3>Imágenes</h3>
                <span className="number">{images.length}</span>
                <div className="grow" />
                <button
                  type="button"
                  className="outline"
                  title="Importar imágenes"
                  onClick={() => open("upload")}
                >
                  <Upload />
                </button>
              </div>
              <div className="row justify-between">
                <small>{approved.length} aprobadas</small>
                <small>{images.length ? Math.round((100 * approved.length) / images.length) : 0}%</small>
              </div>
              <progress max={Math.max(images.length, 1)} value={approved.length} />
              <div className="find">
                <Search />
                <input
                  placeholder="Buscar imagen"
                  aria-label="Buscar imagen"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </div>
              <select
                className="w-full"
                aria-label="Filtrar por estado"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="all">Todas</option>
                <option value="pending">Pendientes</option>
                <option value="approved">Aprobadas</option>
              </select>
            </div>
            <div className="scroll">
              {visible.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={`photo ${id === item.id ? "focused" : ""}`}
                  onClick={() => choosePhoto(item.id)}
                >
                  <img alt="" loading="lazy" src={`/api/image?thumb=1&id=${item.id}`} />
                  <span className="truncate">
                    {item.name}
                    <small>
                      {item.reviewed
                        ? `${item.count} cajas`
                        : item.count
                          ? "Borrador"
                          : item.predictions
                            ? "Revisar IA"
                            : "Pendiente"}{" "}
                      · {item.split}
                    </small>
                  </span>
                  {item.reviewed ? <Check className="ok" /> : <Circle className="muted" />}
                </button>
              ))}
              {!visible.length && !!images.length && <p className="p-4">Sin coincidencias.</p>}
            </div>
            <button type="button" className="outline import" onClick={() => open("upload")}>
              <Plus />
              Importar
            </button>
          </aside>
          {!images.length ? (
            <div className="empty">
              <Images />
              <h2>Importa tus primeras imágenes</h2>
              <p>JPG, PNG o WebP · Los originales se quedan en tu equipo.</p>
              <button type="button" className="primary" onClick={() => open("upload")}>
                <Upload />
                Elegir imágenes
              </button>
            </div>
          ) : detail && detail.image.id === id ? (
            <Editor
              key={`${id}.${detail.image.version}`}
              detail={detail}
              labels={labels}
              position={index}
              total={images.length}
              report={report}
              next={(n) => {
                if (images[index + n]) choosePhoto(images[index + n].id);
              }}
              afterSave={saved}
              dirty={markDirty}
              run={() => open("models")}
            />
          ) : (
            <div className="empty">
              <LoaderCircle className="animate-spin" />
            </div>
          )}
        </main>
      ) : tab === "Dataset" ? (
        <main className="page">
          <div className="row wrap">
            <h1>Dataset</h1>
            <div className="grow" />
            {approved.length > 0 && (
              <a className="outline" href={`/api/export?project=${pid}`}>
                <Download />
                YOLO + COCO
              </a>
            )}
            <button type="button" className="primary" onClick={() => open("train")}>
              <Boxes />
              Entrenar YOLO
            </button>
          </div>
          <p>
            Solo se incluyen imágenes aprobadas. El ZIP contiene las fotos, anotaciones, clases y particiones.
          </p>
          <div className="summary">
            {Object.entries(splits).map(([v, n]) => {
              const items = approved.filter((i) => i.split === v);
              return (
                <div key={v}>
                  <small>{n}</small>
                  <strong>{items.length}</strong>
                  <p>
                    {items.reduce((a, b) => a + b.count, 0)} cajas · {items.filter((i) => !i.count).length}{" "}
                    negativas
                  </p>
                </div>
              );
            })}
          </div>
          <div className="row">
            <h3>Imágenes aprobadas</h3>
            <span className="number">
              {approved.length} / {images.length}
            </span>
          </div>
          {!approved.length && <p>Abre Etiquetar y aprueba tus primeras cajas.</p>}
          <div className="gallery">
            {approved.map((item) => (
              <button type="button" key={item.id} onClick={() => choosePhoto(item.id)}>
                <img alt="" loading="lazy" src={`/api/image?thumb=1&id=${item.id}`} />
                <strong className="truncate">{item.name}</strong>
                <small>
                  {splits[item.split]} · {item.count} cajas
                </small>
              </button>
            ))}
          </div>
        </main>
      ) : (
        <main className="page">
          <h1>Actividad</h1>
          <p>Las tareas continúan con el navegador cerrado mientras el servicio local siga activo.</p>
          {!jobs.length && <p>Todavía no hay tareas en este proyecto.</p>}
          {jobs.map((j) => (
            <article className="job" key={j.id}>
              <div className="row wrap">
                <small>#{j.id}</small>
                <strong>
                  {j.kind === "train" ? "Entrenamiento" : "Detección"} · {j.source}
                </strong>
                <div className="grow" />
                <small>
                  {j.done} / {j.total}
                </small>
                <span className={j.errors || j.status === "error" ? "error" : ""}>{states[j.status]}</span>
                {pending(j) && (
                  <button
                    type="button"
                    className="outline"
                    onClick={() =>
                      api("stop", { job: j.id })
                        .then(() => finish())
                        .catch((e) => report(e.message))
                    }
                  >
                    <Square />
                    Cancelar
                  </button>
                )}
                {j.kind === "train" && j.status === "done" && (
                  <a className="outline" href={`/api/weights?job=${j.id}`}>
                    <Download />
                    best.pt
                  </a>
                )}
              </div>
              <progress max={j.total} value={j.done} />
              <small>
                {j.created} UTC {j.errors > 0 && ` · ${j.errors} errores`}
              </small>
              {j.message && <p>{j.message}</p>}
            </article>
          ))}
        </main>
      )}
      {modal && (
        <Modal title={titles[modal]} close={() => finish()}>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {(modal === "create" || modal === "labels") && (
            <ProjectForm {...feedback} project={modal === "labels" ? project : undefined} />
          )}
          {modal === "upload" && pid && <ImportForm {...feedback} pid={pid} />}
          {modal === "models" && (
            <Models
              configs={configs}
              setConfigs={setConfigs}
              listing={listing}
              hasPhoto={!!current}
              start={start}
            />
          )}
          {modal === "train" && pid && (
            <Training
              {...feedback}
              pid={pid}
              listing={listing}
              finish={() => {
                finish();
                setTab("Actividad");
              }}
            />
          )}
        </Modal>
      )}
    </>
  );
}
