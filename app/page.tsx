"use client";
import {
  Activity,
  Boxes,
  Check,
  ChevronDown,
  Circle,
  Database,
  Download,
  Images,
  LayoutGrid,
  LibraryBig,
  LoaderCircle,
  PanelLeft,
  Plus,
  Scan,
  Search,
  Settings,
  Settings2,
  Square,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ColabResults } from "./colab";
import type { Session } from "./domain";
import {
  activateBrowser,
  api,
  type Detail,
  initial,
  type Listing,
  type Project,
  pending,
  states,
} from "./domain";
import { Editor } from "./editor";
import { ImportForm, Modal, Models, ProjectForm, Training } from "./forms";
import { Brand, Hub, PreferencesForm, SignIn } from "./hub";
import { Dataset } from "./insights";
import { Library, ZipForm } from "./library";
import { Metrics } from "./metrics";
import { PhotoImage } from "./photo";
import { defaultModel, defaults, type Preferences, readPreferences } from "./preferences";

const tabs = ["Etiquetar", "Dataset", "Actividad"] as const;
const titles = {
  settings: "Configuración",
  create: "Nuevo proyecto",
  library: "Biblioteca de imágenes",
  zip: "Importar dataset",
  labels: "Clases y alias",
  upload: "Importar imágenes",
  models: "Modelos de IA",
  train: "Entrenar con YOLO",
};
const blank: Listing = { jobs: [], models: ["yolo26n.pt"], images: [] };

export default function Page() {
  const [session, identify] = useState<Session>({
    cloud: false,
    authenticated: false,
    account: "",
    name: "",
  });
  const [prefs, update] = useState(defaults);
  const [home, showHome] = useState(true);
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
  const project = home ? undefined : projects.find((p) => p.id === pid);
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
    markDirty(false);
    setId(target);
    toggle(false);
    setTab("Etiquetar");
  }
  function switchProject(target: number) {
    sequence.current++;
    setPid(target);
    showHome(false);
    setListing(blank);
    setConfigs([defaultModel(prefs, session.cloud)]);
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
    if (target) setPid(target);
    setReady(true);
  }, []);
  useEffect(() => {
    api<Session>("session")
      .then(async (s) => {
        if (s.authenticated && s.cloud) await activateBrowser(s.account);
        identify(s);
        if (!s.authenticated) {
          if (new URLSearchParams(location.search).has("login"))
            report("No se pudo completar el acceso. Prueba de nuevo con Google o GitHub.");
          setReady(true);
          return;
        }
        update(readPreferences(`cota.preferences.${s.account}`, s.cloud));
        await loadProjects();
      })
      .catch((e) => {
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
  useEffect(() => {
    if (!session.cloud || !session.authenticated) return;
    const check = async () => {
      try {
        const current = await api<Session>("session");
        if (!current.authenticated || current.account !== session.account) location.reload();
      } catch {
        /* The current workspace stays available during brief network outages. */
      }
    };
    const timer = setInterval(check, 120000);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [session]);
  function saveSettings(p: Preferences) {
    try {
      localStorage.setItem(`cota.preferences.${session.account}`, JSON.stringify(p));
      update(p);
      if (p.confidence !== prefs.confidence)
        setConfigs((cs) => cs.map((c) => (c.kind === "yolo" ? { ...c, confidence: p.confidence } : c)));
      setModal(undefined);
      report("");
    } catch {
      report("No se pudieron guardar los ajustes del navegador.");
    }
  }
  function goHome() {
    if (!leave()) return;
    sequence.current++;
    markDirty(false);
    setModal(undefined);
    showHome(true);
    setPid(undefined);
    setDetail(undefined);
    setListing(blank);
    setId(undefined);
    setConfigs([initial]);
    setNotice("");
    loadProjects().catch((e) => report(e.message));
  }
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
  async function demo(synthetic = false) {
    setBusy(true);
    try {
      const row = await api<{ id: number }>(synthetic ? "sample" : "demo", {});
      finish(row.id);
      if (synthetic) setTab("Dataset");
    } catch (e) {
      report((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function start(scope: string, relayCount: number) {
    try {
      await api("predict", {
        project: pid,
        id,
        configs: configs.filter((c) => c.enabled),
        scope,
        relayCount,
      });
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
  if (!session.authenticated)
    return session.cloud ? (
      <SignIn error={error} />
    ) : (
      <main className="loading">
        <Brand />
        <p>{error || "No se pudo iniciar el estudio."}</p>
        <button className="primary" type="button" onClick={() => location.reload()}>
          Reintentar
        </button>
      </main>
    );
  return (
    <div className="shell" data-accent={prefs.accent}>
      {project && (
        <header className="top">
          <button type="button" className="backHome" title="Todos los proyectos" onClick={goHome}>
            <LayoutGrid />
            <span>Proyectos</span>
          </button>
          <div className="switch">
            <select
              aria-label="Proyecto"
              value={pid}
              onChange={(e) => {
                if (!leave()) return;
                if (e.target.value === "new") open("create");
                else if (e.target.value === "sample") void demo(true);
                else switchProject(Number(e.target.value));
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="new">＋ Nuevo proyecto</option>
              <option value="sample" disabled={busy}>
                Ejemplo de entrenamiento
              </option>
            </select>
            <ChevronDown />
          </div>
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
                      markDirty(false);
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
          <button type="button" title="Biblioteca de imágenes" onClick={() => open("library")}>
            <LibraryBig />
            <span className="wide">Biblioteca</span>
          </button>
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
          <button type="button" title="Configuración" onClick={() => open("settings")}>
            <Settings />
          </button>
        </header>
      )}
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
        <Hub
          projects={projects}
          prefs={prefs}
          session={session}
          save={saveSettings}
          report={report}
          refresh={loadProjects}
          settings={() => open("settings")}
          create={() => open("create")}
          demo={demo}
          busy={busy}
          select={switchProject}
        />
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
                  <PhotoImage id={item.id} thumb />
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
        <Dataset
          key={pid}
          pid={project.id}
          listing={listing}
          open={open}
          choose={choosePhoto}
          revision={revision}
        />
      ) : (
        <main className="page">
          <h1>Actividad</h1>
          <p>
            {session.cloud
              ? "El etiquetado web necesita esta pestaña abierta. El entrenamiento se ejecuta en tu cuaderno de Google."
              : "Las tareas locales continúan con el navegador cerrado mientras el servicio siga activo."}
          </p>
          <ColabResults project={project} account={session.account} key={project.id} />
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
              {j.kind === "train" && <Metrics pid={project.id} job={j} />}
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
          {modal === "settings" && <PreferencesForm value={prefs} session={session} save={saveSettings} />}
          {(modal === "create" || modal === "labels") && (
            <ProjectForm {...feedback} project={modal === "labels" ? project : undefined} />
          )}
          {modal === "library" && pid && <Library {...feedback} pid={pid} />}
          {modal === "zip" && pid && <ZipForm {...feedback} pid={pid} />}
          {modal === "upload" && pid && (
            <>
              <div className="importChoices">
                <button type="button" className="outline" onClick={() => open("library")}>
                  Biblioteca CC0
                </button>
                <button type="button" className="outline" onClick={() => open("zip")}>
                  Dataset ZIP
                </button>
              </div>
              <ImportForm {...feedback} pid={pid} />
            </>
          )}
          {modal === "models" && (
            <Models
              cloud={session.cloud}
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
              prefs={prefs}
              cloud={session.cloud}
              colabCli={session.colabCli}
              listing={listing}
              finish={() => {
                finish();
                setTab("Actividad");
              }}
            />
          )}
        </Modal>
      )}
    </div>
  );
}
