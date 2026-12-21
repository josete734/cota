import {
  Activity,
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
  Link2,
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
import { linkedPeer, PeerPanel, rememberLink, requestedPeer } from "./peer";
import { HostDownload, PhotoImage } from "./photo";
import { defaults, type Preferences } from "./preferences";
import { HostSummary, Usage } from "./usage";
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

const webSource = "https://github.com/josete734/cota/tree/web";

export function SignIn({ error }: { error: string }) {
  useEffect(rememberLink, []);
  return (
    <main className="signin">
      <section>
        <Brand />
        <div className="loginCopy">
          <div className="caption">Computer vision studio</div>
          <h1>
            Label images.
            <br />
            Train YOLO.
          </h1>
          <p>Sign in with Cometa to work on your connected computer or keep a project in this browser.</p>
          <a className="primary" href="/auth/continue">
            Continue with Cometa <ArrowUpRight />
          </a>
          <div className="loginProviders">
            <a className="outline" href="/auth/google">
              Google
            </a>
            <a className="outline" href="/auth/github">
              GitHub
            </a>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer>
          <small>Your computer runs Cota. Your account connects you to it.</small>
          <a href={webSource}>
            <CodeXml /> Source code <ArrowUpRight />
          </a>
        </footer>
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
            `${(usage / 1024 ** 2).toFixed(1)} MB used · ${(quota / 1024 ** 3).toFixed(1)} GB site quota`,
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
              ? "Data lives in this browser. Download a backup before clearing site data."
              : session.linkedHost
                ? `Edits are saved on ${session.linkedHost}.`
                : "Files and models live in the Cota data directory."}
          </p>
          {used && <small>{used}</small>}
        </div>
      </div>
      {session.lan && (
        <a className="outline" href="/lan">
          <Monitor />
          Local network
          <ArrowUpRight />
        </a>
      )}
      <h3>Appearance</h3>
      <div className="radios">
        {[
          ["lagoon", "Cobalt", "#203ce1"],
          ["iris", "Indigo", "#5255c9"],
          ["ember", "Clay", "#bd4e24"],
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
      <h3>Training defaults</h3>
      <div className="two">
        <label>
          Device
          <select value={p.device} onChange={(e) => set({ ...p, device: e.target.value })}>
            {!session.cloud && (
              <>
                <option value="cpu">Local CPU</option>
                <option value="mps">Apple · MPS</option>
                <option value="0">NVIDIA · CUDA</option>
              </>
            )}
            <option value="colab">Google Colab</option>
          </select>
        </label>
        <label>
          Image size
          <select value={p.size} onChange={(e) => set({ ...p, size: +e.target.value })}>
            {[128, 320, 640, 960, 1280].map((n) => (
              <option value={n} key={n}>
                {n} px
              </option>
            ))}
          </select>
        </label>
        <label>
          Epochs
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
          Batch size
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
          Default YOLO confidence · {Math.round(p.confidence * 100)}%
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
          Reset
        </button>
        <div className="grow" />
        <button className="primary" type="submit">
          Save settings
        </button>
      </div>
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
  const [linked, setLinked] = useState(() => (session.cloud ? linkedPeer(session.account) : ""));
  const [section, view] = useState(() =>
    session.linkedHost && new URLSearchParams(location.search).get("view") === "usage"
      ? "AI usage"
      : session.cloud && ((linked && !session.computer) || requestedPeer())
        ? "Linked host"
        : "Projects",
  );
  useEffect(() => {
    if (!session.linkedHost) return;
    const url = new URL(location.href);
    if (section === "AI usage") url.searchParams.set("view", "usage");
    else url.searchParams.delete("view");
    if (url.href !== location.href) history.replaceState(null, "", url);
  }, [section, session.linkedHost]);
  const [target, setTarget] = useState(() => (session.cloud ? requestedPeer() : ""));
  useEffect(() => {
    if (!session.cloud) return;
    const onHash = () => {
      const next = requestedPeer();
      if (next) {
        setTarget(next);
        view("Linked host");
        search("");
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [session.cloud]);
  const [query, search] = useState("");
  const [editing, edit] = useState<Project>();
  const [copying, copy] = useState(false);
  const [problem, warn] = useState("");
  const [sort, order] = useState("recent");
  const active = projects.filter((p) => !p.archived);
  const pinned = active.filter((p) => p.favorite);
  const archived = projects.filter((p) => p.archived);
  const items = section === "Archived" ? archived : section === "Favorites" ? pinned : active;
  const visible = items
    .filter((p) =>
      [p.name, p.description, ...p.labels]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name, "en")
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
    ["Projects", FolderOpen, active.length],
    ["Favorites", Star, pinned.length],
    ["Archived", Archive, archived.length],
  ] as const;
  const bannerKey = `cota.hide-sample.${session.account}`;
  const [hidden, hide] = useState(
    () =>
      localStorage.getItem(bannerKey) === "yes" || (!!session.linkedHost && !localStorage.getItem(bannerKey)),
  );
  const objects = active.reduce((count, p) => count + p.boxes, 0);
  const cards = prefs.layout === "cards";
  return (
    <div className="hub">
      <aside className="side">
        <Brand />
        {(session.linkedHost || session.computer) && (
          <a
            className="hostBadge"
            href={session.linkedHost ? "/?workspace=browser" : "/?workspace=host"}
            title={session.linkedHost ? "Switch to this browser" : "Open your computer"}
          >
            {session.linkedHost ? <Monitor /> : <Cloud />}
            <span>
              <b>
                {session.cloud ? "This browser" : session.remote ? session.computer : "Private connection"}
              </b>
              <small>
                {session.cloud
                  ? "Local storage"
                  : session.remote
                    ? "Cometa · Connected"
                    : "Direct · Connected"}
              </small>
            </span>
            <ArrowUpRight />
          </a>
        )}
        <div className="find sideSearch">
          <Search />
          <input
            aria-label="Search workspace"
            placeholder="Search workspace"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <kbd>⌘K</kbd>
        </div>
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
          {session.linkedHost && (
            <button
              type="button"
              aria-pressed={section === "AI usage"}
              onClick={() => {
                view("AI usage");
                search("");
              }}
            >
              <Activity />
              AI usage
            </button>
          )}
          {session.cloud && session.computer && (
            <button type="button" onClick={() => location.assign("/?workspace=host")}>
              <Monitor />
              {session.computer}
            </button>
          )}
          {session.cloud && !session.computer && (
            <button
              type="button"
              aria-pressed={section === "Linked host"}
              onClick={() => {
                view("Linked host");
                search("");
              }}
            >
              <Link2 />
              {linked ? "Linked host" : "Link host"}
            </button>
          )}
        </div>
        {!!active.length && (
          <section className="sidePulse" aria-label="Workspace review progress">
            <div className="row">
              <small>Review progress</small>
              <div className="grow" />
              <strong>{total ? Math.round((approved / total) * 100) : 0}%</strong>
            </div>
            <div className="pulseGrid" aria-hidden="true">
              {Array.from({ length: 100 }, (_, i) => (
                <i
                  key={String(i + 1)}
                  style={{
                    opacity: total
                      ? 0.12 + 0.88 * Math.min(1, Math.max(0, (100 * approved) / total - i))
                      : 0.12,
                  }}
                />
              ))}
            </div>
            <small>
              {approved.toLocaleString("en-US")} of {total.toLocaleString("en-US")} images
            </small>
          </section>
        )}
        {!!pinned.length && (
          <div className="pins">
            <div className="caption">Quick access</div>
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
          <a
            href={session.cloud || session.linkedHost ? webSource : "https://github.com/josete734/cota"}
            target="_blank"
            rel="noreferrer"
          >
            <CodeXml />
            GitHub <ArrowUpRight />
          </a>
          <button type="button" onClick={settings} title="Settings">
            <Settings />
            <span>Settings</span>
          </button>
        </div>
        <button type="button" className="profile" onClick={settings}>
          <span className="avatar">{session.cloud ? <Cloud /> : <Cpu />}</span>
          <span className="truncate">
            {session.name}
            <small>
              {session.cloud
                ? "Cometa · Browser"
                : session.remote
                  ? `Cometa · ${session.computer}`
                  : session.linkedHost
                    ? "Cometa · Private"
                    : "Local mode"}
            </small>
          </span>
          <ChevronRight />
        </button>
      </aside>
      {session.linkedHost && section === "AI usage" ? (
        <Usage host={session.linkedHost} query={query} />
      ) : session.cloud && section === "Linked host" ? (
        <PeerPanel
          key={session.account + target}
          account={session.account}
          query={query}
          changed={setLinked}
        />
      ) : (
        <main className="desk">
          <div className="row deskHead">
            <div>
              <h1>{section}</h1>
              <p>
                {active.length ? (
                  <>
                    {total.toLocaleString("en-US")} {total === 1 ? "image" : "images"} ·{" "}
                    {approved.toLocaleString("en-US")} approved · {objects.toLocaleString("en-US")}{" "}
                    {objects === 1 ? "object" : "objects"}
                  </>
                ) : (
                  "Computer vision studio"
                )}
              </p>
            </div>
            <div className="grow" />
            <label title="Restore project backup" className="outline filePick restore">
              <FileUp />
              <span>{copying ? "Restoring…" : "Restore backup"}</span>
              <input
                aria-label="Restore project backup"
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
              New project
            </button>
          </div>
          {section === "Projects" && !query && session.linkedHost && !!active.length && (
            <HostSummary onUsage={() => view("AI usage")} />
          )}
          {section === "Projects" && !query && (!active.length || !hidden) && (
            <div className={active.length ? "feature compact" : "feature"}>
              {!!active.length && (
                <button
                  type="button"
                  className="hideSample"
                  aria-label="Hide sample"
                  title="Hide sample"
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
                  <span /> {active.length ? "Sample project" : "First training run"}
                </div>
                <h2>
                  {active.length ? (
                    <>
                      Train on the <em>sample dataset</em>
                    </>
                  ) : (
                    <>
                      Train your first <em>object detector</em>
                    </>
                  )}
                  <b>.</b>
                </h2>
                <p>
                  {active.length
                    ? "60 synthetic images with boxes for four classes, ready for YOLO."
                    : "Create a project or start with 60 labeled synthetic images."}
                </p>
                <div className="row wrap">
                  <button type="button" disabled={busy} onClick={() => demo(true)}>
                    <Boxes />
                    {busy ? "Preparing…" : "Create sample"}
                    <ChevronRight />
                  </button>
                  {!session.cloud && (
                    <button type="button" disabled={busy} onClick={() => demo(false)}>
                      Try two photos
                    </button>
                  )}
                </div>
              </div>
              <div className="featureArt">
                <Coast />
              </div>
            </div>
          )}
          {!active.length && section === "Projects" && !query ? (
            <div className="onboard">
              <h2>How it works</h2>
              <div>
                {(
                  [
                    [
                      ImageIcon,
                      "01",
                      "Collect images",
                      "Import images and annotations or use the sample dataset.",
                    ],
                    [Layers, "02", "Review boxes", "Compare model suggestions and choose what to keep."],
                    [
                      CircleCheck,
                      "03",
                      "Train and evaluate",
                      session.cloud
                        ? "Prepare a dataset for Colab and import the results."
                        : "Train locally or on Colab and compare per-class metrics.",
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
                {hidden && section === "Projects" && (
                  <button
                    type="button"
                    title="Show sample"
                    className="outline"
                    onClick={() => {
                      hide(false);
                      localStorage.removeItem(bannerKey);
                    }}
                  >
                    <Boxes />
                    Sample
                  </button>
                )}
                <div className="find">
                  <Search />
                  <input
                    placeholder="Find a project or class"
                    aria-label="Find a project or class"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  {query && (
                    <button type="button" aria-label="Clear search" onClick={() => search("")}>
                      <X />
                    </button>
                  )}
                </div>
                <div className="grow" />
                <select value={sort} aria-label="Sort projects" onChange={(e) => order(e.target.value)}>
                  <option value="recent">Most recent</option>
                  <option value="name">Name</option>
                  <option value="size">Most images</option>
                </select>
                <div className="seg">
                  {[
                    ["cards", Grid2X2, "Grid"],
                    ["list", List, "List"],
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
                          {p.labels.length} {p.labels.length === 1 ? "class" : "classes"}
                        </span>
                      </span>
                      <span className="projectInfo">
                        <strong className="truncate">{p.name}</strong>
                        <small className="truncate">
                          {p.description || p.labels.map((l) => l.split("=")[0]).join(" · ")}
                        </small>
                        <span className="projectStats">
                          <span>
                            {p.total} {p.total === 1 ? "image" : "images"}
                          </span>
                          <span>
                            {p.boxes} {p.boxes === 1 ? "object" : "objects"}
                          </span>
                        </span>
                        <progress max={Math.max(1, p.total)} value={p.approved} />
                        <small>
                          {p.approved} of {p.total} approved
                        </small>
                      </span>
                    </button>
                    <div className="cardActions">
                      <button
                        type="button"
                        aria-pressed={!!p.favorite}
                        title={p.favorite ? "Remove from favorites" : "Add to favorites"}
                        onClick={() => change(p.id, { favorite: !p.favorite })}
                      >
                        <Star fill={p.favorite ? "currentColor" : "none"} />
                      </button>
                      <button
                        type="button"
                        title="Edit project"
                        onClick={() => {
                          warn("");
                          edit(p);
                        }}
                      >
                        <PencilLine />
                      </button>
                      <button
                        type="button"
                        title={p.archived ? "Restore project" : "Archive project"}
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
                    {query ? "No matches" : section === "Archived" ? "No archived projects" : "No favorites"}
                  </h2>
                  <p>
                    {query
                      ? "Try a different name or class."
                      : section === "Favorites"
                        ? "Star a project to keep it handy."
                        : "Restore archived projects here."}
                  </p>
                </div>
              )}
            </>
          )}
        </main>
      )}
      {editing && (
        <Modal title="Edit project" close={() => edit(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              change(editing.id, { name: editing.name, description: editing.description.trim() });
            }}
          >
            <label>
              Name
              <input
                required
                maxLength={80}
                value={editing.name}
                onChange={(e) => edit({ ...editing, name: e.target.value })}
              />
            </label>
            <label>
              Description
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
                      `cota-project-${editing.id}.zip`,
                    );
                  } catch (e) {
                    warn((e as Error).message);
                  } finally {
                    copy(false);
                  }
                }}
              >
                <FileDown />
                {copying ? "Preparing…" : "Download project backup"}
              </button>
            ) : (
              <HostDownload className="outline" href={`/api/backup?project=${editing.id}`}>
                <FileDown />
                Download project backup
              </HostDownload>
            )}
            <small>
              Includes images, classes, groups, boxes, splits and drafts. Excludes keys, prediction jobs and
              reports.
            </small>
            {problem && <p className="error">{problem}</p>}
            <button type="submit" className="primary">
              Save changes
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
