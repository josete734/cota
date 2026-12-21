"use client";
import {
  Activity,
  Boxes,
  Check,
  ChevronDown,
  Circle,
  Command as CommandIcon,
  Database,
  Download,
  Images,
  LayoutGrid,
  LoaderCircle,
  Orbit,
  PanelLeft,
  Plus,
  Scan,
  Search,
  Settings,
  Square,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArenaReport } from "./arena";
import { ColabAccount, ColabResults } from "./colab";
import type { Session } from "./domain";
import { api, type Detail, initial, type Listing, type Project, pending, states } from "./domain";
import { Editor } from "./editor";
import {
  type CommandAction,
  CommandMenu,
  ImportForm,
  Modal,
  Models,
  PartitionForm,
  ProjectForm,
  ProjectSetup,
  ShortcutGuide,
  Training,
} from "./forms";
import { Brand, Connections, Hub, PreferencesForm, SignIn } from "./hub";
import { Dataset } from "./insights";
import { Library, ZipForm } from "./library";
import { Metrics, RunComparison } from "./metrics";
import { linkedPeer, openStudio, PeerPanel, requestedPeer, resetLegacyData } from "./peer";
import { HostDownload, PhotoImage } from "./photo";
import {
  defaultModel,
  defaults,
  type Preferences,
  publicModelConfigs,
  readModelConfigs,
  readPreferences,
} from "./preferences";
import { Studio } from "./studio";

const tabs = ["Label", "Dataset", "Studio", "Activity"] as const;
const titles = {
  settings: "Settings",
  create: "New project",
  guide: "Project guide",
  library: "Image library",
  zip: "Import dataset",
  labels: "Classes and aliases",
  upload: "Import images",
  models: "AI models",
  train: "Train YOLO",
  partition: "Split dataset",
  commands: "Tools and commands",
  shortcuts: "Keyboard shortcuts",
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
  const [tab, setTab] = useState<(typeof tabs)[number]>("Label");
  const [modal, setModal] = useState<keyof typeof titles>();
  const [configs, setConfigs] = useState([initial]);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const [notice, setNotice] = useState("");
  const [query, search] = useState("");
  const [filter, setFilter] = useState("all");
  const [splitFilter, setSplitFilter] = useState("all");
  const [jobFilter, setJobFilter] = useState("all");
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
      (filter === "all" ||
        (filter === "pending" && !i.reviewed) ||
        (filter === "approved" && !!i.reviewed) ||
        (filter === "draft" && !i.reviewed && i.count > 0) ||
        (filter === "ai" && i.predictions > 0) ||
        (filter === "negative" && !!i.reviewed && !i.count)) &&
      (splitFilter === "all" || i.split === splitFilter) &&
      `${i.name} ${i.batch}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const visibleJobs = jobs.filter(
    (j) =>
      jobFilter === "all" ||
      (jobFilter === "active" && pending(j)) ||
      (jobFilter === "issues" && (j.status === "error" || j.status === "partial" || j.errors > 0)) ||
      j.kind === jobFilter,
  );
  const index = images.findIndex((i) => i.id === id);
  function leave() {
    return !dirty || window.confirm("Discard unsaved changes?");
  }
  function choosePhoto(target?: number, force = false) {
    if (!force && !leave()) return;
    markDirty(false);
    setId(target);
    toggle(false);
    setTab("Label");
  }
  function switchProject(target: number) {
    sequence.current++;
    setPid(target);
    showHome(false);
    setListing(blank);
    setDetail(undefined);
    choosePhoto(undefined, true);
    search("");
    setFilter("all");
    setSplitFilter("all");
    setJobFilter("all");
    report("");
    setNotice("");
  }
  const loadProjects = useCallback(async (target?: number) => {
    const all = await api<Project[]>("projects");
    setProjects(all);
    if (target) setPid(target);
    setReady(true);
    return all;
  }, []);
  useEffect(() => {
    api<Session>("session")
      .then(async (login) => {
        let s = login;
        if (login.cloud && login.authenticated) {
          const url = new URL(location.href);
          const mode = url.searchParams.get("workspace");
          if (mode && mode !== "private") {
            url.searchParams.delete("workspace");
            if (mode === "browser" && !url.hash.startsWith("#peer=")) url.hash = "";
            history.replaceState(null, "", url);
          }
          if (login.computer && login.reset)
            await resetLegacyData(login.account, login.reset, login.computer);
          if (
            !login.computer &&
            (!linkedPeer(login.account) || requestedPeer() || url.searchParams.has("setup"))
          ) {
            identify(login);
            setReady(true);
            return;
          }
          try {
            s = await openStudio(login, mode === "private" && !!linkedPeer(login.account));
          } catch (error) {
            if (login.computer) throw error;
            location.replace("/?setup=1");
            return;
          }
        }
        if (!s.authenticated) {
          identify(s);
          if (new URLSearchParams(location.search).has("login"))
            report("Could not start the session. Try again.");
          setReady(true);
          return;
        }
        const preferences = readPreferences(`cota.preferences.${s.account}`, s.cloud);
        update(preferences);
        setConfigs(readModelConfigs(`cota.models.${s.account}`, defaultModel(preferences, s.cloud)));
        const selected = Number(new URLSearchParams(location.hash.slice(1)).get("project"));
        const all = await loadProjects();
        identify(s);
        if (s.linkedHost) {
          if (all.some((p) => p.id === selected)) {
            setPid(selected);
            showHome(false);
            if (new URLSearchParams(location.hash.slice(1)).get("tab") === "activity") setTab("Activity");
          }
        }
      })
      .catch((e) => {
        report(e.message);
        setReady(true);
      });
  }, [loadProjects]);
  useEffect(() => {
    if (!session.linkedHost) return;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const items = await api<Project[]>("projects");
        if (alive)
          setProjects((previous) => (JSON.stringify(items) === JSON.stringify(previous) ? previous : items));
      } catch (e) {
        if (alive) report((e as Error).message);
      }
    };
    let alive = true;
    const timer = setInterval(refresh, 8000);
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [session.linkedHost]);
  useEffect(() => {
    if (!session.linkedHost || !ready) return;
    const hash = pid && !home ? `#project=${pid}${tab === "Activity" ? "&tab=activity" : ""}` : "";
    if (location.hash !== hash) history.replaceState(null, "", location.pathname + location.search + hash);
  }, [pid, home, session.linkedHost, ready, tab]);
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
        if (latest?.status === "error" && latest.message) setNotice(`Job error · ${latest.message}`);
        setId((old) => (data.images.some((i) => i.id === old) ? old : data.images[0]?.id));
        if (data.jobs.some(pending)) timer = setTimeout(refresh, 1500);
        else if (session.linkedHost) timer = setTimeout(refresh, tab === "Activity" ? 4000 : 6000);
      } catch (e) {
        if (alive) {
          report((e as Error).message);
          if (session.linkedHost) timer = setTimeout(refresh, 6000);
        }
      }
    }
    void refresh();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [pid, revision, session.linkedHost, tab]);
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
    if (!session.account || session.cloud) return;
    try {
      localStorage.setItem(`cota.models.${session.account}`, JSON.stringify(publicModelConfigs(configs)));
    } catch {
      /* Model selection is a convenience, never a requirement. */
    }
  }, [configs, session.account, session.cloud]);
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
    if ((!session.cloud && !session.linkedHost) || !session.authenticated) return;
    const check = async () => {
      try {
        const current = await api<Session>("session");
        if (!current.authenticated || current.account !== (session.webAccount ?? session.account))
          location.reload();
      } catch {
        /* The current workspace stays available during brief network outages. */
      }
    };
    const timer = setInterval(check, 120000);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [session]);
  const updateAccounts = useCallback((accounts: NonNullable<Session["accounts"]>) => {
    identify((current) => ({ ...current, accounts }));
  }, []);
  const setColab = useCallback(
    (connected: boolean) => identify((current) => ({ ...current, colabCli: connected })),
    [],
  );
  function saveSettings(p: Preferences) {
    try {
      localStorage.setItem(`cota.preferences.${session.account}`, JSON.stringify(p));
      update(p);
      if (p.confidence !== prefs.confidence)
        setConfigs((cs) => cs.map((c) => (c.kind === "yolo" ? { ...c, confidence: p.confidence } : c)));
      setModal(undefined);
      report("");
    } catch {
      report("Could not save browser settings.");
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
      else setNotice("All images reviewed. You can now export or train.");
    } else setNotice("Draft saved.");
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
      setNotice("Auto-labeling started. Track progress in Activity.");
    } catch (e) {
      report((e as Error).message);
    }
  }
  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "k") {
        event.preventDefault();
        setModal((current) => (current === "commands" ? undefined : "commands"));
        return;
      }
      if ((event.target as HTMLElement)?.closest("input,textarea,select,[contenteditable=true]")) return;
      if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setModal("shortcuts");
      }
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  });
  const feedback = { finish, report };
  const actions: CommandAction[] = [
    ...(project
      ? [
          {
            id: "home",
            title: "Back to all projects",
            detail: "Find, create or switch projects",
            run: goHome,
          },
          {
            id: "review",
            title: "Review next pending image",
            detail: `${images.filter((i) => !i.reviewed).length} pending`,
            run: () => {
              const next = images.find((i) => !i.reviewed);
              if (next) choosePhoto(next.id);
              else setNotice("No pending images.");
            },
          },
          ...tabs.map((name) => ({
            id: `tab-${name}`,
            title: `Go to ${name}`,
            detail: name === "Activity" && active.length ? `${active.length} active jobs` : "Section",
            run: () => {
              if (leave()) {
                markDirty(false);
                setTab(name);
                reload((n) => n + 1);
              }
            },
          })),
          { id: "upload", title: "Import images", detail: "JPG, PNG or WebP", run: () => open("upload") },
          { id: "zip", title: "Import dataset ZIP", detail: "YOLO or COCO", run: () => open("zip") },
          {
            id: "library",
            title: "Search the CC0 library",
            detail: "Commons and The Met",
            run: () => open("library"),
          },
          {
            id: "labels",
            title: "Edit classes and aliases",
            detail: `${labels.length} classes`,
            run: () => open("labels"),
          },
          {
            id: "models",
            title: "Set up auto-labeling",
            detail: "Compare models",
            run: () => open("models"),
          },
          {
            id: "train",
            title: "Train YOLO",
            detail: session.cloud ? "Google Colab notebook" : "Local or Google Colab",
            run: () => open("train"),
          },
          {
            id: "partition",
            title: "Split dataset",
            detail: "Training, validation and test",
            run: () => open("partition"),
          },
        ]
      : [
          {
            id: "create",
            title: "Create a project",
            detail: "Name, classes and aliases",
            run: () => open("create"),
          },
          {
            id: "sample",
            title: "Create a 60-image sample",
            detail: "Ready to train",
            run: () => void demo(true),
          },
        ]),
    {
      id: "settings",
      title: "Open settings",
      detail: "Appearance and defaults",
      run: () => open("settings"),
    },
    {
      id: "shortcuts",
      title: "Show keyboard shortcuts",
      detail: "⌘K to open this menu",
      run: () => open("shortcuts"),
    },
  ];
  function runAction(action: CommandAction) {
    setModal(undefined);
    report("");
    action.run();
  }
  if (!ready)
    return (
      <main className="loading">
        <Brand />
        <LoaderCircle className="animate-spin" />
      </main>
    );
  if (session.cloud && !session.authenticated) return <SignIn error={error} />;
  if (session.cloud && session.authenticated)
    return (
      <div className="workspaceSetup">
        <header className="row">
          <Brand />
          <div className="grow" />
          <span>{session.name}</span>
          <form action="/auth/logout" method="post">
            <button type="submit" className="outline">
              Sign out
            </button>
          </form>
        </header>
        <PeerPanel account={session.account} query="" />
      </div>
    );
  if (!session.authenticated)
    return (
      <main className="loading">
        <Brand />
        <p>{error || "Could not start Cota."}</p>
        <button className="primary" type="button" onClick={() => location.reload()}>
          Retry
        </button>
        {new URLSearchParams(location.search).has("workspace") && (
          <a className="outline" href="/">
            Reconnect with Cometa
          </a>
        )}
        <form action="/auth/logout" method="post">
          <button type="submit">Sign out</button>
        </form>
      </main>
    );
  return (
    <div className="shell" data-accent={prefs.accent}>
      {project && (
        <header className="top">
          <button type="button" className="backHome" title="All projects" onClick={goHome}>
            <LayoutGrid />
            <span>Projects</span>
          </button>
          <div className="switch">
            <select
              aria-label="Project"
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
              <option value="new">＋ New project</option>
              <option value="sample" disabled={busy}>
                Training sample
              </option>
            </select>
            <ChevronDown />
          </div>
          <nav>
            {tabs.map((name, i) => {
              const Icon = [Scan, Database, Orbit, Activity][i];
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
                  {name === "Activity" && !!active.length && <span className="dot" />}
                </button>
              );
            })}
          </nav>
          <div className="grow" />
          <button type="button" className="outline" title="Project guide" onClick={() => open("guide")}>
            Guide
          </button>
          <button type="button" title="Tools and commands (⌘K)" onClick={() => open("commands")}>
            <CommandIcon />
            <span className="wide">Tools</span>
            <kbd>⌘K</kbd>
          </button>
          <button
            type="button"
            className="primary"
            title="Models and auto-labeling"
            onClick={() => open("models")}
          >
            <Boxes />
            <span>{images.length ? "Auto-label" : "Models"}</span>
          </button>
          <button type="button" title="Settings" onClick={() => open("settings")}>
            <Settings />
          </button>
        </header>
      )}
      {!modal && (error || notice) && (
        <div className={`toast ${error ? "danger" : ""}`} role="status">
          {error || notice}
          <button
            type="button"
            title="Dismiss notification"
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
          refresh={async () => {
            await loadProjects();
          }}
          settings={() => open("settings")}
          create={() => open("create")}
          demo={demo}
          busy={busy}
          select={switchProject}
        />
      ) : tab === "Label" ? (
        <main className={`studio ${showQueue ? "showQueue" : ""}`}>
          <button type="button" className="toggle" onClick={() => toggle(!showQueue)}>
            <PanelLeft />
            {showQueue ? "Close list" : "Images"} · {approved.length}/{images.length}
          </button>
          <aside className="rail">
            <div className="section">
              <div className="row">
                <h3>Images</h3>
                <span className="number">{images.length}</span>
                <div className="grow" />
                <button
                  type="button"
                  className="outline"
                  title="Import images"
                  onClick={() => open("upload")}
                >
                  <Upload />
                </button>
              </div>
              <div className="row justify-between">
                <small>{approved.length} approved</small>
                <small>{images.length ? Math.round((100 * approved.length) / images.length) : 0}%</small>
              </div>
              <progress max={Math.max(images.length, 1)} value={approved.length} />
              <div className="find">
                <Search />
                <input
                  placeholder="Search images"
                  aria-label="Search images"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </div>
              <div className="queueFilters">
                <select
                  aria-label="Filter by status"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="all">All statuses</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="draft">Drafts</option>
                  <option value="ai">With suggestions</option>
                  <option value="negative">Negatives</option>
                </select>
                <select
                  aria-label="Filter by split"
                  value={splitFilter}
                  onChange={(e) => setSplitFilter(e.target.value)}
                >
                  <option value="all">All splits</option>
                  <option value="train">Training</option>
                  <option value="val">Validation</option>
                  <option value="test">Test</option>
                </select>
              </div>
              <div className="row queueMeta">
                <small>
                  {visible.length} of {images.length} images
                </small>
                {(query || filter !== "all" || splitFilter !== "all") && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      search("");
                      setFilter("all");
                      setSplitFilter("all");
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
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
                        ? item.count === 1
                          ? "1 box"
                          : `${item.count} boxes`
                        : item.count
                          ? "Draft"
                          : item.predictions
                            ? "Review AI"
                            : "Pending"}{" "}
                      · {item.split}
                    </small>
                  </span>
                  {item.reviewed ? <Check className="ok" /> : <Circle className="muted" />}
                </button>
              ))}
              {!visible.length && !!images.length && (
                <div className="queueEmpty">
                  <Search />
                  <p>No images match these filters.</p>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      search("");
                      setFilter("all");
                      setSplitFilter("all");
                    }}
                  >
                    Show all images
                  </button>
                </div>
              )}
            </div>
            <button type="button" className="outline import" onClick={() => open("upload")}>
              <Plus />
              Import
            </button>
          </aside>
          {!images.length ? (
            <div className="empty">
              <Images />
              <h2>Import your first images</h2>
              <p>JPG, PNG or WebP · Originals stay on your computer.</p>
              <button type="button" className="primary" onClick={() => open("upload")}>
                <Upload />
                Choose images
              </button>
            </div>
          ) : detail && detail.image.id === id ? (
            <Editor
              project={project.id}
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
      ) : tab === "Studio" ? (
        <Studio
          key={project.id}
          project={project}
          listing={listing}
          cloud={session.cloud}
          choose={choosePhoto}
          refresh={finish}
          activity={() => {
            setJobFilter("all");
            setTab("Activity");
          }}
        />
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
          <div className="row wrap head">
            <div>
              <h1>Activity</h1>
              <p className="activityIntro">
                {session.cloud
                  ? "Keep this tab open while labeling. Training runs in your Google notebook."
                  : "Local jobs continue after you close the browser while the service is running."}
              </p>
            </div>
            <div className="grow" />
            <select
              aria-label="Filter activity"
              value={jobFilter}
              onChange={(e) => setJobFilter(e.target.value)}
            >
              <option value="all">All activity · {jobs.length}</option>
              <option value="active">Running · {active.length}</option>
              <option value="train">Training runs</option>
              <option value="predict">Auto-labeling</option>
              <option value="arena">Model arena</option>
              <option value="issues">Errors or warnings</option>
            </select>
          </div>
          <ColabResults project={project} account={session.account} key={project.id} />
          <RunComparison key={project.id} pid={project.id} jobs={jobs} />
          {!jobs.length && <p>This project has no jobs yet.</p>}
          {!!jobs.length && !visibleJobs.length && <p>No jobs match this filter.</p>}
          {visibleJobs.map((j) => (
            <article className="job" key={j.id}>
              <div className="row wrap">
                <small>#{j.id}</small>
                <strong>
                  {
                    {
                      train: "Training",
                      predict: "Detection",
                      export: "Export",
                      benchmark: "Benchmark",
                      arena: "Model arena",
                    }[j.kind]
                  }{" "}
                  · {j.source}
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
                    Cancel
                  </button>
                )}
                {j.kind === "export" && j.status === "done" && (
                  <HostDownload
                    className="outline"
                    href={`/api/deployment?project=${project.id}&job=${j.id}`}
                  >
                    <Download />
                    Download package
                  </HostDownload>
                )}
                {j.kind === "train" && j.status === "done" && (
                  <HostDownload className="outline" href={`/api/weights?job=${j.id}`}>
                    <Download />
                    best.pt
                  </HostDownload>
                )}
              </div>
              <progress max={j.total} value={j.done} />
              <small>
                {j.created} UTC {j.errors > 0 && ` · ${j.errors} errors`}
              </small>
              {j.message && <p>{j.message}</p>}
              {j.kind === "arena" && j.status === "done" && (
                <ArenaReport project={project.id} job={j.id} choose={choosePhoto} />
              )}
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
          {modal === "commands" && <CommandMenu actions={actions} choose={runAction} />}
          {modal === "shortcuts" && <ShortcutGuide />}
          {modal === "settings" && (
            <>
              <ColabAccount remote={session.remote} onStatus={setColab} />
              {session.linkedHost && <Connections session={session} changed={updateAccounts} />}
              <PreferencesForm value={prefs} session={session} save={saveSettings} />
              {session.linkedHost && !session.remote && (
                <a href="/?setup=1" className="outline">
                  Connection settings
                </a>
              )}
              {(session.cloud || session.linkedHost) && (
                <form action="/auth/logout" method="post" className="webLogout">
                  <button type="submit" className="outline">
                    Sign out of Cota
                  </button>
                  <small>
                    {session.linkedHost
                      ? "Your projects stay on the linked host."
                      : "Your projects stay in this browser."}{" "}
                    Cometa stays signed in.
                  </small>
                </form>
              )}
            </>
          )}
          {modal === "guide" && (
            <div className="setupWizard">
              <h3>{project?.name}</h3>
              {(
                [
                  [
                    "Collect images",
                    listing.images.length > 0,
                    "Import photos, a video or an existing dataset.",
                    () => open("upload"),
                  ],
                  [
                    "Label objects",
                    listing.images.some((i) => i.count),
                    "Draw boxes or compare AI predictions.",
                    () => open("models"),
                  ],
                  [
                    "Review images",
                    !!listing.images.length && listing.images.every((i) => i.reviewed),
                    "Check missed objects and approve each image.",
                    () => {
                      finish();
                      setTab("Label");
                      const next = listing.images.find((i) => !i.reviewed);
                      if (next) choosePhoto(next.id, true);
                    },
                  ],
                  [
                    "Split dataset",
                    ["train", "val"].every((s) =>
                      listing.images.some((i) => i.split === s && i.reviewed && i.count),
                    ),
                    "Keep related images together. Include labeled train and validation sets.",
                    () => open("partition"),
                  ],
                  [
                    "Train YOLO",
                    listing.jobs.some((j) => j.kind === "train" && j.status === "done"),
                    "Choose local compute or Google Colab.",
                    () => open("train"),
                  ],
                  [
                    "Evaluate results",
                    false,
                    "Inspect validation metrics and errors in Activity before exporting weights.",
                    () => {
                      finish();
                      setTab("Activity");
                    },
                  ],
                ] as const
              ).map(([label, done, hint, action], i) => (
                <button className="guideItem" type="button" key={label} onClick={action}>
                  <b>
                    {done ? "✓" : i + 1} · {label}
                  </b>
                  <small>{hint}</small>
                </button>
              ))}
            </div>
          )}
          {modal === "create" && (
            <ProjectSetup
              {...feedback}
              start={(source) => {
                if (source === "studio") setTab("Studio");
                else if (source !== "blank") open(source);
              }}
            />
          )}
          {modal === "labels" && <ProjectForm {...feedback} project={project} />}
          {modal === "library" && pid && <Library {...feedback} pid={pid} />}
          {modal === "zip" && pid && <ZipForm {...feedback} pid={pid} />}
          {modal === "upload" && pid && (
            <>
              <div className="importChoices">
                <button type="button" className="outline" onClick={() => open("library")}>
                  CC0 library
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
              accounts={session.accounts}
              start={start}
            />
          )}
          {modal === "partition" && pid && <PartitionForm {...feedback} pid={pid} images={images} />}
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
                setTab("Activity");
              }}
            />
          )}
        </Modal>
      )}
    </div>
  );
}
