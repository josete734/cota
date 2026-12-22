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
  Play,
  Plus,
  Scan,
  Search,
  Settings,
  Square,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArenaReport } from "./arena";
import { ColabResults } from "./colab";
import type { Job, Session } from "./domain";
import {
  api,
  computerName,
  type Detail,
  initial,
  jobKinds,
  type Listing,
  modKey,
  nameComputer,
  type Project,
  pending,
  plural,
  runName,
  splits,
  states,
  when,
} from "./domain";
import { Editor } from "./editor";
import {
  Ask,
  ClassesForm,
  type CommandAction,
  CommandMenu,
  ImportForm,
  Modal,
  Models,
  PartitionForm,
  ProjectSetup,
  ShortcutGuide,
  type Source,
  sources,
  Training,
  useAsk,
} from "./forms";
import { Brand, Connections, Hub, PreferencesForm, type Section, SignIn, sections } from "./hub";
import { Dataset } from "./insights";
import { Library, ZipForm } from "./library";
import { Metrics, RunComparison } from "./metrics";
import { linkedPeer, openStudio, PeerPanel, requestedPeer } from "./peer";
import { FileLink, PhotoImage, Report } from "./photo";
import {
  defaults,
  type Preferences,
  publicModelConfigs,
  readModelConfigs,
  readPreferences,
} from "./preferences";
import { Studio, type StudioView, studioViews } from "./studio";

const tabs = ["Label", "Dataset", "Studio", "Activity"] as const;
const titles = {
  settings: "Settings",
  create: "New project",
  guide: "Project guide",
  library: "Image library",
  zip: "Import labeled ZIP",
  labels: "Classes and aliases",
  upload: "Import images",
  models: "Auto-label images",
  train: "Train YOLO",
  partition: "Split dataset",
  commands: "Search and commands",
  shortcuts: "Keyboard shortcuts",
};
const blank: Listing = { jobs: [], models: ["yolo26n.pt"], images: [] };

// The address keeps the open project, tab or section for reloads, links and the Back button.
function readAddress() {
  const q = new URLSearchParams(location.hash.slice(1));
  const legacy = new URLSearchParams(location.search).get("view");
  return {
    pid: Number(q.get("project")) || undefined,
    tab: tabs.find((name) => name.toLowerCase() === q.get("tab")) ?? "Label",
    view: studioViews.find(([id]) => id === q.get("view"))?.[0] ?? "doctor",
    section: sections.find((id) => id === (q.get("section") ?? legacy)) ?? "projects",
  };
}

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
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<(typeof tabs)[number]>("Label");
  const [view, setView] = useState<StudioView>("doctor");
  const [section, setSection] = useState<Section>("projects");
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
  const { ask, dialog: question } = useAsk();
  const [closed, close] = useState(false);
  // A failed refresh shows its reason and clears it once the computer answers again.
  const lost = useRef("");
  const connection = useCallback((problem = "") => {
    const before = lost.current;
    lost.current = problem;
    report((current) => problem || (current === before ? "" : current));
  }, []);
  const editing = useRef(false);
  const markDirty = useCallback((changed: boolean) => {
    editing.current = changed;
    setDirty(changed);
  }, []);
  const sequence = useRef(0);
  const statuses = useRef<Map<number, Job["status"]>>(undefined);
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
        (filter === "ai" && i.suggestions > 0) ||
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
  async function leave() {
    return (
      !editing.current ||
      ask({
        title: "Discard unsaved changes?",
        text: "The changes you made to this image will be lost.",
        action: "Discard changes",
        danger: true,
      })
    );
  }
  async function choosePhoto(target?: number, force = false) {
    if (!force && !(await leave())) return;
    // Opening the current image again discards its changes and reads it from the computer.
    if (
      target === id &&
      (editing.current || (detail && current && detail.image.version !== current.version))
    ) {
      setDetail(undefined);
      reload((n) => n + 1);
    }
    markDirty(false);
    setId(target);
    toggle(false);
    setTab("Label");
  }
  function switchProject(target: number, next: (typeof tabs)[number] = "Label") {
    sequence.current++;
    statuses.current = undefined;
    setPid(target);
    showHome(false);
    setListing(blank);
    setDetail(undefined);
    choosePhoto(undefined, true);
    setTab(next);
    setView("doctor");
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
          if (
            requestedPeer() ||
            url.searchParams.has("setup") ||
            (!login.computer && !linkedPeer(login.account))
          ) {
            identify(login);
            setReady(true);
            return;
          }
          try {
            s = await openStudio(login, mode === "private" && !!linkedPeer(login.account));
          } catch (error) {
            // The error page offers to sign out while there is a web account.
            identify({ ...login, cloud: false, authenticated: false, webAccount: login.account });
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
        // A phone paired over the local network is not the computer that keeps the projects.
        if (!s.own && !s.linkedHost) nameComputer("the host computer");
        const preferences = readPreferences(`cota.preferences.${s.account}`);
        update(preferences);
        setConfigs(
          readModelConfigs(`cota.models.${s.account}`, { ...initial, confidence: preferences.confidence }),
        );
        const address = readAddress();
        const all = await loadProjects();
        identify(s);
        setSection(address.section);
        if (all.some((p) => p.id === address.pid)) {
          setPid(address.pid);
          showHome(false);
          setTab(address.tab);
          setView(address.view);
        }
      })
      .catch((e) => {
        report(e.message);
        setReady(true);
      });
  }, [loadProjects]);
  // Other browsers and MCP agents can change the same projects.
  useEffect(() => {
    if (!session.account || session.cloud) return;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const items = await api<Project[]>("projects");
        if (!alive) return;
        setProjects((previous) => (JSON.stringify(items) === JSON.stringify(previous) ? previous : items));
        connection();
      } catch (e) {
        if (alive) connection((e as Error).message);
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
  }, [session.account, session.cloud, connection]);
  const address = useMemo(() => {
    const q = new URLSearchParams();
    if (pid && !home) {
      q.set("project", String(pid));
      if (tab !== "Label") q.set("tab", tab.toLowerCase());
      if (tab === "Studio" && view !== "doctor") q.set("view", view);
    } else if (section !== "projects") q.set("section", section);
    const params = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
    params.delete("view");
    return `/${params.size ? `?${params}` : ""}${q.size ? `#${q}` : ""}`;
  }, [pid, home, tab, view, section]);
  const synced = useRef(false);
  useEffect(() => {
    if (!ready || !session.account || session.cloud) return;
    if (location.pathname + location.search + location.hash !== address)
      history[synced.current ? "pushState" : "replaceState"](null, "", address);
    synced.current = true;
  }, [address, ready, session.account, session.cloud]);
  useEffect(() => {
    function back() {
      if (!synced.current) return;
      if (editing.current) {
        history.pushState(null, "", address);
        leave().then((accepted) => {
          if (!accepted) return;
          markDirty(false);
          history.back();
        });
        return;
      }
      const next = readAddress();
      setModal(undefined);
      if (next.pid && projects.some((p) => p.id === next.pid)) {
        if (home || next.pid !== pid) switchProject(next.pid, next.tab);
        setTab(next.tab);
        setView(next.view);
      } else {
        setSection(next.section);
        if (!home) goHome();
      }
    }
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  });
  useEffect(() => {
    if (!pid) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const token = ++sequence.current;
    async function refresh() {
      if (document.hidden) {
        timer = setTimeout(refresh, 2000);
        return;
      }
      try {
        const data = await api<Listing>(`list?project=${pid}&v=${revision}`);
        if (!alive || token !== sequence.current) return;
        connection();
        setListing((old) => (JSON.stringify(old) === JSON.stringify(data) ? old : data));
        // Only announce failures that happen while the project is open.
        const known = statuses.current;
        const broken = known && data.jobs.find((j) => j.status === "error" && known.get(j.id) !== "error");
        statuses.current = new Map(data.jobs.map((j) => [j.id, j.status]));
        if (broken) setNotice(`${jobKinds[broken.kind]} #${broken.id} failed · ${broken.message}`);
        setId((old) => (data.images.some((i) => i.id === old) ? old : data.images[0]?.id));
        timer = setTimeout(refresh, data.jobs.some(pending) ? 1500 : 6000);
      } catch (e) {
        if (alive) {
          connection((e as Error).message);
          timer = setTimeout(refresh, 6000);
        }
      }
    }
    void refresh();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [pid, revision, connection]);
  const detailUrl = id ? `detail?id=${id}&v=${current?.version}-${current?.predictions}-${revision}` : "";
  useEffect(() => {
    if (!detailUrl) return;
    let alive = true;
    setFailed(false);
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
        if (!alive) return;
        report(e.message);
        setFailed(true);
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
    if (!session.webAccount && !session.cloud) return;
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
  async function goHome() {
    if (!(await leave())) return;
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
    } else
      setNotice(
        current?.reviewed ? "Saved as a draft. Approve it again to use it for training." : "Draft saved.",
      );
    reload((n) => n + 1);
  }
  function removed() {
    choosePhoto((images[index + 1] ?? images[index - 1])?.id, true);
    setNotice("Image deleted. You can recover it from Studio → Versions.");
    reload((n) => n + 1);
  }
  async function openTab(name: (typeof tabs)[number], target?: StudioView) {
    if ((name === tab && (!target || target === view)) || !(await leave())) return;
    markDirty(false);
    setTab(name);
    if (target) setView(target);
    reload((n) => n + 1);
  }
  async function sample() {
    setBusy(true);
    try {
      const row = await api<{ id: number }>("sample", {});
      finish(row.id);
      setTab("Dataset");
    } catch (e) {
      report((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // Every way of adding images ends here: the setup wizard, the import dialog and the palette.
  async function bring(source: Source) {
    if (source === "video" || source === "drone") {
      if (!(await leave())) return;
      setModal(undefined);
      markDirty(false);
      setTab("Studio");
      setView(source);
      reload((n) => n + 1);
    } else if (source !== "blank") open(source);
  }
  async function start(scope: string) {
    try {
      await api("predict", {
        project: pid,
        id,
        configs: configs.filter((c) => c.enabled),
        scope,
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
      if (!ready || !session.account || session.cloud) return;
      if ((event.metaKey || event.ctrlKey) && key === "k") {
        event.preventDefault();
        // Never replace a form that is being filled in.
        if (modal === "commands") setModal(undefined);
        else if (!document.querySelector("dialog[open]")) open("commands");
        return;
      }
      if (
        document.querySelector("dialog[open]") ||
        (event.target as HTMLElement)?.closest("input,textarea,select,[contenteditable=true]")
      )
        return;
      if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        open("shortcuts");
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
            detail: `${plural(images.length - approved.length, "image")} pending`,
            run: () => {
              const next = images.find((i) => !i.reviewed);
              if (next) choosePhoto(next.id);
              else setNotice("No pending images.");
            },
          },
          ...tabs.map((name) => ({
            id: `tab-${name}`,
            title: `Go to ${name}`,
            detail: name === "Activity" && active.length ? plural(active.length, "active job") : "Tab",
            run: () => openTab(name),
          })),
          { id: "guide", title: "Open project guide", detail: "Next steps", run: () => open("guide") },
          { id: "upload", title: "Import images", detail: "JPG, PNG or WebP", run: () => open("upload") },
          { id: "zip", title: "Import labeled ZIP", detail: "YOLO or COCO", run: () => open("zip") },
          {
            id: "library",
            title: "Browse image library",
            detail: "CC0 images from Wikimedia Commons and The Met",
            run: () => open("library"),
          },
          {
            id: "labels",
            title: "Edit classes and aliases",
            detail: plural(labels.length, "class", "classes"),
            run: () => open("labels"),
          },
          {
            id: "models",
            title: "Auto-label images",
            detail: "Run and compare models",
            run: () => open("models"),
          },
          {
            id: "train",
            title: "Train YOLO",
            detail: `On ${computerName()} or Google Colab`,
            run: () => open("train"),
          },
          {
            id: "partition",
            title: "Split dataset",
            detail: "Training, validation and test",
            run: () => open("partition"),
          },
          ...studioViews.map(([target, title]) => ({
            id: `studio-${target}`,
            title: `Open ${title}`,
            detail: "Studio",
            run: () => openTab("Studio", target),
          })),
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
            run: () => void sample(),
          },
        ]),
    ...projects
      .filter((p) => p.id !== project?.id && !p.archived)
      .map((p) => ({
        id: `project-${p.id}`,
        title: `Open ${p.name}`,
        detail: `Project · ${plural(p.total, "image")}`,
        run: async () => {
          if (await leave()) switchProject(p.id);
        },
      })),
    {
      id: "settings",
      title: "Open settings",
      detail: "Connections, appearance and defaults",
      run: () => open("settings"),
    },
    {
      id: "shortcuts",
      title: "Show keyboard shortcuts",
      detail: `${modKey()}K opens this menu`,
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
  if (closed)
    return (
      <main className="loading">
        <Brand />
        <h1>Cota is closed</h1>
        <p>Your projects are saved on this computer. Open Cota again to continue.</p>
      </main>
    );
  if (session.cloud)
    return !session.authenticated ? (
      <SignIn error={error} />
    ) : (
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
        <PeerPanel account={session.account} computer={session.computer} />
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
        {session.webAccount && (
          <>
            <a className="outline" href="/?setup=1">
              Connection settings
            </a>
            <form action="/auth/logout" method="post">
              <button type="submit">Sign out</button>
            </form>
          </>
        )}
      </main>
    );
  const page = (
    <Report value={report}>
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
                onChange={async (e) => {
                  const { value } = e.target;
                  if (!(await leave())) return;
                  if (value === "new") open("create");
                  else switchProject(Number(value));
                }}
              >
                {projects
                  .filter((p) => !p.archived || p.id === pid)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                <option value="new">＋ New project</option>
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
                    aria-current={tab === name ? "page" : undefined}
                    onClick={() => openTab(name)}
                  >
                    <Icon />
                    {name}
                    {name === "Activity" && !!active.length && (
                      <span className="dot" title={plural(active.length, "active job")} />
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="grow" />
            <button type="button" className="outline" title="Project guide" onClick={() => open("guide")}>
              Guide
            </button>
            <button type="button" title="Search and commands" onClick={() => open("commands")}>
              <CommandIcon />
              <span className="wide">Search</span>
              <kbd>{modKey()}K</kbd>
            </button>
            <button
              type="button"
              className="primary"
              title={images.length ? "Run models on your images" : "Import images first"}
              disabled={!images.length}
              onClick={() => open("models")}
            >
              <Boxes />
              <span>Auto-label</span>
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
            commands={() => open("commands")}
            create={() => open("create")}
            sample={sample}
            section={section}
            show={setSection}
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
                    {Object.entries(splits).map(([value, name]) => (
                      <option key={value} value={value}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="row queueMeta">
                  <small>
                    {visible.length} of {plural(images.length, "image")}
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
                          ? plural(item.count, "box", "boxes")
                          : item.count
                            ? "Draft"
                            : item.suggestions
                              ? "Suggestions"
                              : "Pending"}{" "}
                        · {splits[item.split]}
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
                <p>JPG, PNG or WebP. Cota keeps them on {computerName()}.</p>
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
                afterDelete={removed}
                dirty={markDirty}
                run={() => open("models")}
              />
            ) : failed ? (
              <div className="empty">
                <TriangleAlert />
                <h2>Could not open this image</h2>
                <button type="button" className="outline" onClick={() => reload((n) => n + 1)}>
                  Retry
                </button>
              </div>
            ) : (
              <div className="empty" role="status" aria-label="Opening image">
                <LoaderCircle className="animate-spin" />
              </div>
            )}
          </main>
        ) : tab === "Studio" ? (
          <Studio
            key={project.id}
            project={project}
            listing={listing}
            online={!!session.computer}
            view={view}
            show={setView}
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
                  Jobs keep running after you close this tab, as long as Cota is open on {computerName()}.
                </p>
              </div>
              <div className="grow" />
              <select
                aria-label="Filter activity"
                value={jobFilter}
                onChange={(e) => setJobFilter(e.target.value)}
              >
                <option value="all">All activity · {jobs.length}</option>
                <option value="active">Active · {active.length}</option>
                <option value="issues">With errors</option>
                {Object.entries(jobKinds).map(([kind, name]) => (
                  <option key={kind} value={kind}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <RunComparison key={`compare-${project.id}`} pid={project.id} jobs={jobs} />
            {!jobs.length && (
              <div className="empty">
                <Activity />
                <h2>No jobs yet</h2>
                <p>Auto-label images, train a detector or export a model to follow it here.</p>
                <div className="row wrap">
                  <button
                    type="button"
                    className="outline"
                    disabled={!images.length}
                    onClick={() => open("models")}
                  >
                    <Boxes />
                    Auto-label
                  </button>
                  <button type="button" className="outline" onClick={() => open("train")}>
                    Train YOLO
                  </button>
                </div>
              </div>
            )}
            {!!jobs.length && !visibleJobs.length && <p>No jobs match this filter.</p>}
            {visibleJobs.map((j) => (
              <article className="job" key={j.id}>
                <div className="row wrap">
                  <small>#{j.id}</small>
                  <strong>
                    {jobKinds[j.kind]} · {runName(j.source)}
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
                  {j.kind === "predict" &&
                    j.source.startsWith("yolo · ") &&
                    ["partial", "stopped", "error"].includes(j.status) && (
                      <button
                        type="button"
                        className="outline"
                        title="Run the images this job did not finish"
                        onClick={() =>
                          api("studio", {
                            project: project.id,
                            action: "resume_job",
                            job: j.id,
                            confirm: true,
                          })
                            .then(() => finish())
                            .catch((e) => report(e.message))
                        }
                      >
                        <Play />
                        Resume
                      </button>
                    )}
                  {j.kind === "export" && j.status === "done" && (
                    <FileLink path={`deployment?project=${project.id}&job=${j.id}`}>
                      <Download />
                      Download package
                    </FileLink>
                  )}
                  {j.kind === "train" && j.status === "done" && (
                    <FileLink path={`weights?job=${j.id}`}>
                      <Download />
                      best.pt
                    </FileLink>
                  )}
                </div>
                <progress max={j.total} value={j.done} />
                <small>
                  {when(j.created)}
                  {j.errors > 0 && ` · ${plural(j.errors, "error")}`}
                </small>
                {j.message && <p>{j.message}</p>}
                {j.kind === "arena" && j.status === "done" && (
                  <ArenaReport project={project.id} job={j.id} choose={choosePhoto} />
                )}
                {j.kind === "train" && <Metrics pid={project.id} job={j} />}
              </article>
            ))}
            <ColabResults project={project} account={session.account} key={`colab-${project.id}`} />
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
                <Connections session={session} changed={updateAccounts} onColab={setColab} />
                <PreferencesForm
                  value={prefs}
                  session={session}
                  save={saveSettings}
                  closed={() => {
                    close(true);
                    identify((current) => ({ ...current, account: "" }));
                    setPid(undefined);
                  }}
                />
                {session.linkedHost && (
                  <a href="/?setup=1" className="outline">
                    Connection settings
                  </a>
                )}
                {session.linkedHost && (
                  <form action="/auth/logout" method="post" className="webLogout">
                    <button type="submit" className="outline">
                      Sign out of Cota
                    </button>
                    <small>Your projects stay on {computerName()}. Cometa stays signed in.</small>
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
                      "Draw boxes or compare model suggestions.",
                      () => open("models"),
                    ],
                    [
                      "Review images",
                      !!listing.images.length && listing.images.every((i) => i.reviewed),
                      "Check missed objects and approve each image.",
                      () => {
                        finish();
                        const next = listing.images.find((i) => !i.reviewed);
                        if (next && next.id !== id) choosePhoto(next.id);
                        else openTab("Label");
                      },
                    ],
                    [
                      "Split dataset",
                      ["train", "val"].every((s) =>
                        listing.images.some((i) => i.split === s && i.reviewed && i.count),
                      ),
                      "Keep related images together. Include labeled training and validation images.",
                      () => open("partition"),
                    ],
                    [
                      "Train YOLO",
                      listing.jobs.some((j) => j.kind === "train" && j.status === "done"),
                      `Train on ${computerName()} or Google Colab.`,
                      () => open("train"),
                    ],
                    [
                      "Evaluate and export",
                      listing.jobs.some((j) => ["arena", "export"].includes(j.kind) && j.status === "done"),
                      "Check validation metrics and errors in Activity, then export the model.",
                      () => {
                        finish();
                        openTab("Activity");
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
            {modal === "create" && <ProjectSetup {...feedback} start={bring} />}
            {modal === "labels" && project && <ClassesForm {...feedback} project={project} />}
            {modal === "library" && pid && <Library {...feedback} pid={pid} />}
            {modal === "zip" && pid && <ZipForm {...feedback} pid={pid} />}
            {modal === "upload" && pid && (
              <>
                <div className="importChoices">
                  {sources
                    .filter(([id]) => id !== "upload" && id !== "blank")
                    .map(([id, title]) => (
                      <button type="button" className="outline" key={id} onClick={() => bring(id)}>
                        {title}
                      </button>
                    ))}
                </div>
                <ImportForm {...feedback} pid={pid} refresh={() => reload((n) => n + 1)} />
              </>
            )}
            {modal === "models" && (
              <Models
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
                colabCli={session.colabCli}
                available={session.devices}
                listing={listing}
                finish={() => {
                  finish();
                  openTab("Activity");
                }}
              />
            )}
          </Modal>
        )}
        {question}
      </div>
    </Report>
  );
  return <Ask value={ask}>{page}</Ask>;
}
