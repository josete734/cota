import {
  Activity,
  Archive,
  ArrowUpRight,
  Boxes,
  ChevronRight,
  CircleCheck,
  CodeXml,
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
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useContext, useEffect, useState } from "react";
import { Coast } from "./coast";
import { ColabAccount } from "./colab";
import { api, computerName, devices, kinds, modKey, type Project, plural, type Session } from "./domain";
import { Ask, examples, Modal } from "./forms";
import { rememberLink } from "./peer";
import { FileLink, PhotoImage, Report } from "./photo";
import { defaults, type Preferences } from "./preferences";
import { HostSummary, Usage } from "./usage";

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

const repository = "https://github.com/josete734/cota";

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
          <p>Sign in with Cometa to connect your computer and work on the same projects from any device.</p>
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
          <a href={repository}>
            <CodeXml /> Source code <ArrowUpRight />
          </a>
        </footer>
      </section>
      <div className="loginArt">
        <Coast />
      </div>
    </main>
  );
}

const { qdivzero, nan, openai, anthropic, gemini } = kinds;
const providers = { qdivzero, nan, openai, anthropic, gemini };
type Provider = keyof typeof providers;
type Snapshot = { warning?: string; revision: string; accounts: NonNullable<Session["accounts"]> };

export function Connections({
  session,
  changed,
  onColab,
}: {
  session: Session;
  changed: (accounts: Snapshot["accounts"]) => void;
  onColab: (connected: boolean) => void;
}) {
  // A device paired over the local network can use the saved accounts but not change them.
  const manage = !!(session.own || session.linkedHost);
  const [turn, again] = useState(0);
  const [revision, version] = useState("");
  const [editing, select] = useState<Provider>();
  const [remove, ask] = useState(false);
  const [busy, working] = useState(false);
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const load = useCallback(() => {
    version("");
    api<Snapshot>("connections")
      .then((data) => {
        version(data.revision);
        changed(data.accounts);
      })
      .catch((e) => fail(e.message));
  }, [changed]);
  useEffect(() => {
    if (manage) load();
  }, [load, manage]);
  function choose(kind?: Provider, confirm = false) {
    select(kind);
    ask(confirm);
    fail("");
    notify("");
  }
  async function save(form: HTMLFormElement, kind: Provider) {
    if (busy || !revision) return;
    const fields = new FormData(form);
    const key = String(fields.get("key") || "").trim();
    const models = String(fields.get("models") || "")
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const action = remove ? "disconnect" : session.accounts?.[kind] ? "update" : "connect";
    working(true);
    fail("");
    try {
      const data = await api<Snapshot>("connections", {
        provider: kind,
        revision,
        action,
        ...(remove
          ? { confirm: true }
          : { discover: fields.has("discover"), models, ...(key ? { key } : {}) }),
      });
      version(data.revision);
      changed(data.accounts);
      choose();
      notify(
        data.warning ||
          (remove
            ? `${providers[kind]} disconnected from ${computerName()}.`
            : `${providers[kind]} saved · ${plural(data.accounts[kind]?.models.length ?? 0, "model")}. Choose one in Auto-label.`),
      );
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not save this connection.");
    } finally {
      working(false);
    }
  }
  return (
    <section className="connectionList" aria-label="Connections">
      <div className="row">
        <h3>Connections</h3>
        <div className="grow" />
        <button
          className="link"
          type="button"
          disabled={busy}
          onClick={() => {
            choose();
            if (manage) load();
            again(turn + 1);
          }}
        >
          Refresh
        </button>
      </div>
      {!manage && <small>Manage these accounts on {computerName()} or through Cota Web.</small>}
      {notice && <small role="status">{notice}</small>}
      {manage && !revision && !error && <small role="status">Reading connections…</small>}
      <ColabAccount key={turn} manage={manage} remote={session.remote} onStatus={onColab} />
      {(Object.keys(providers) as Provider[]).map((kind) => {
        const account = session.accounts?.[kind],
          name = providers[kind];
        return (
          <div key={kind} className="providerRow">
            <div className="row wrap">
              <div>
                <strong>{name}</strong>
                <small>
                  {account ? `Connected · ${plural(account.models.length, "model")}` : "Not connected"}
                </small>
              </div>
              <div className="grow" />
              {manage && editing !== kind && (
                <button
                  className="outline"
                  aria-label={`${account ? "Manage" : "Connect"} ${name}`}
                  type="button"
                  disabled={!revision || busy}
                  onClick={() => choose(kind)}
                >
                  {account ? "Manage" : "Connect"}
                </button>
              )}
            </div>
            {editing === kind && (
              <form
                key={remove ? "remove" : "edit"}
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save(e.currentTarget, kind);
                }}
              >
                {remove ? (
                  <p>
                    Remove the saved {name} key and model list from {computerName()}? This affects every
                    device and agent that uses this Cota. Your provider account stays active.
                  </p>
                ) : (
                  <>
                    <label>
                      {account ? "Replace API key" : "API key"}
                      <input
                        name="key"
                        type="password"
                        autoComplete="new-password"
                        maxLength={1024}
                        required={!account}
                        placeholder={account ? "Leave blank to keep saved key" : "Paste an inference key"}
                      />
                    </label>
                    <label className="row">
                      <input type="checkbox" name="discover" defaultChecked />
                      Fetch all available models on save
                    </label>
                    <small>
                      Catalogs may include text-only models. Turn off discovery to restrict the list for
                      agents and labeling.
                    </small>
                    <label>
                      Model IDs
                      <textarea
                        rows={3}
                        name="models"
                        spellCheck={false}
                        placeholder={examples[kind]}
                        defaultValue={account?.models.join("\n") ?? ""}
                      />
                    </label>
                    <small>
                      One model ID per line. {session.remote && "New keys pass through Cota Web over HTTPS. "}
                      Keys are saved on {computerName()} and never sent back to the browser. Fetching models
                      requests only their names.
                    </small>
                  </>
                )}
                {error && (
                  <small className="error" role="alert">
                    {error}
                  </small>
                )}
                <div className="row wrap">
                  {account && !remove && (
                    <button
                      type="button"
                      className="link disconnect"
                      disabled={busy}
                      onClick={() => choose(kind, true)}
                    >
                      Disconnect
                    </button>
                  )}
                  <div className="grow" />
                  <button type="button" className="outline" disabled={busy} onClick={() => choose()}>
                    Cancel
                  </button>
                  <button type="submit" className="primary" disabled={busy}>
                    {busy
                      ? "Saving…"
                      : remove
                        ? "Confirm disconnect"
                        : account
                          ? "Save changes"
                          : "Save connection"}
                  </button>
                </div>
              </form>
            )}
          </div>
        );
      })}
      {!editing && error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
    </section>
  );
}

export function PreferencesForm({
  value,
  session,
  save,
  closed,
}: {
  value: Preferences;
  session: Session;
  save: (prefs: Preferences) => void;
  closed: () => void;
}) {
  const ask = useContext(Ask);
  const report = useContext(Report);
  async function quit(force = false): Promise<void> {
    try {
      await api("quit", { force });
      closed();
    } catch (e) {
      const text = (e as Error).message;
      if (force || !text.startsWith("Jobs")) report(text);
      else if (await ask({ title: "Quit Cota?", text, action: "Quit anyway", danger: true }))
        await quit(true);
    }
  }
  // Settings follow the account, so another computer may lack the saved device.
  const [p, set] = useState(
    [...(session.devices ?? ["cpu"]), "colab"].includes(value.device) ? value : { ...value, device: "cpu" },
  );
  return (
    <form
      className="prefs"
      onSubmit={(e) => {
        e.preventDefault();
        save(p);
      }}
    >
      <div className="identity">
        <span className="avatar">
          <Monitor />
        </span>
        <div>
          <strong>{session.name}</strong>
          <p>Projects, files and models are saved on {computerName()}.</p>
        </div>
        {session.own && (
          <button type="button" className="outline" onClick={() => quit()}>
            Quit Cota
          </button>
        )}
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
          ["iris", "Indigo", "#5353c3"],
          ["ember", "Clay", "#b64920"],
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
            {(session.devices ?? ["cpu"]).map((id) => (
              <option key={id} value={id}>
                {devices[id]}
              </option>
            ))}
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
      <div className="row wrap">
        <button type="button" className="link" onClick={() => set(defaults)}>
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

export const sections = ["projects", "favorites", "archived", "usage"] as const;
export type Section = (typeof sections)[number];
const titles: Record<Section, string> = {
  projects: "Projects",
  favorites: "Favorites",
  archived: "Archived",
  usage: "AI usage",
};
type Props = {
  projects: Project[];
  session: Session;
  busy: boolean;
  section: Section;
  show: (section: Section) => void;
  settings: () => void;
  commands: () => void;
  create: () => void;
  sample: () => void;
  select: (id: number, tab?: "Activity") => void;
  refresh: () => Promise<void>;
  report: (msg: string) => void;
  prefs: Preferences;
  save: (p: Preferences) => void;
};
export function Hub({
  projects,
  session,
  busy,
  section,
  show,
  settings,
  commands,
  create,
  sample,
  select,
  refresh,
  report,
  prefs,
  save,
}: Props) {
  const ask = useContext(Ask);
  const [query, search] = useState("");
  const [editing, edit] = useState<Project>();
  const [copying, copy] = useState(false);
  const [problem, warn] = useState("");
  const [sort, order] = useState("recent");
  const active = projects.filter((p) => !p.archived);
  const pinned = active.filter((p) => p.favorite);
  const archived = projects.filter((p) => p.archived);
  const items = section === "archived" ? archived : section === "favorites" ? pinned : active;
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
  const sum = (list: Project[], key: "total" | "approved" | "boxes") => list.reduce((n, p) => n + p[key], 0);
  const total = sum(active, "total"),
    approved = sum(active, "approved");
  async function change(project: number, changes: Record<string, string | boolean>) {
    try {
      await api("configure", { project, changes });
      await refresh();
      edit(undefined);
    } catch (e) {
      (editing ? warn : report)((e as Error).message);
    }
  }
  async function erase(p: Project) {
    if (
      !(await ask({
        title: `Delete ${p.name}?`,
        text: `This permanently deletes ${plural(p.total, "image")}, ${plural(p.boxes, "box", "boxes")}, versions and training runs from ${computerName()}. Trained weights stay in your model list. Download a backup first if you may need the project again.`,
        action: "Delete project",
        danger: true,
      }))
    )
      return;
    try {
      await api("studio", { action: "delete_project", project: p.id, confirm: true });
      await refresh();
    } catch (e) {
      report((e as Error).message);
    }
  }
  const menus = [
    ["projects", FolderOpen, active.length],
    ["favorites", Star, pinned.length],
    ["archived", Archive, archived.length],
    ["usage", Activity, undefined],
  ] as const;
  const bannerKey = `cota.hide-sample.${session.account}`;
  const [hidden, hide] = useState(() => localStorage.getItem(bannerKey) !== "no");
  const cards = prefs.layout === "cards";
  return (
    <div className="hub">
      <aside className="side">
        <Brand />
        <button type="button" className="sideSearch" onClick={commands}>
          <Search />
          <span>Search</span>
          <kbd>{modKey()}K</kbd>
        </button>
        <nav className="menu" aria-label="Workspace">
          {menus.map(([id, Icon, count]) => (
            <button
              key={id}
              type="button"
              aria-current={section === id ? "page" : undefined}
              onClick={() => {
                show(id);
                search("");
              }}
            >
              <Icon />
              {titles[id]}
              {count !== undefined && <span>{count}</span>}
            </button>
          ))}
        </nav>
        {!!active.length && (
          <section className="sidePulse" aria-label="Workspace review progress">
            <div className="row">
              <small>Approved</small>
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
              {approved.toLocaleString("en-US")} of {plural(total, "image")}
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
          <a href={repository} target="_blank" rel="noreferrer">
            <CodeXml />
            GitHub <ArrowUpRight />
          </a>
        </div>
        <button type="button" className="profile" onClick={settings} title="Settings">
          <span className="avatar">
            <Monitor />
          </span>
          <span className="truncate">
            {session.name}
            <small>
              {session.linkedHost
                ? `${computerName()} · ${session.remote ? "Cota Web" : "Tailscale"}`
                : session.own
                  ? "On this computer"
                  : "Local network"}
            </small>
          </span>
          <Settings />
        </button>
      </aside>
      {section === "usage" ? (
        <Usage open={(id) => select(id, "Activity")} />
      ) : (
        <main className="desk">
          <div className="row deskHead">
            <div>
              <h1>{titles[section]}</h1>
              <p>
                {items.length
                  ? `${plural(sum(items, "total"), "image")} · ${sum(items, "approved").toLocaleString("en-US")} approved · ${plural(sum(items, "boxes"), "box", "boxes")}`
                  : "Computer vision studio"}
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
                    const { id } = await api<{ id: number }>("restore", file);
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
            {(section !== "projects" || !!active.length) && (
              <button type="button" className="primary" onClick={create}>
                <Plus />
                New project
              </button>
            )}
          </div>
          {section === "projects" && !query && !!active.length && (
            <HostSummary onUsage={() => show("usage")} open={(id) => select(id, "Activity")} />
          )}
          {section === "projects" && !query && (!active.length || !hidden) && (
            <div className={active.length ? "feature compact" : "feature"}>
              {!!active.length && (
                <button
                  type="button"
                  className="hideSample"
                  aria-label="Hide sample"
                  title="Hide sample"
                  onClick={() => {
                    hide(true);
                    localStorage.removeItem(bannerKey);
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
                    : `Create a project on ${computerName()} or explore 60 labeled images.`}
                </p>
                <div className="row wrap">
                  {!active.length && (
                    <button type="button" disabled={busy} onClick={create}>
                      New project
                      <ChevronRight />
                    </button>
                  )}
                  <button type="button" disabled={busy} onClick={sample}>
                    <Boxes />
                    {busy ? "Preparing…" : "Create sample"}
                    <ChevronRight />
                  </button>
                </div>
              </div>
              <div className="featureArt">
                <Coast />
              </div>
            </div>
          )}
          {!active.length && section === "projects" && !query ? (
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
                      `Train on ${computerName()} or Google Colab and compare metrics by class.`,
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
                {hidden && section === "projects" && (
                  <button
                    type="button"
                    title="Show sample"
                    className="outline"
                    onClick={() => {
                      hide(false);
                      localStorage.setItem(bannerKey, "no");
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
                        <span>{plural(p.labels.length, "class", "classes")}</span>
                      </span>
                      <span className="projectInfo">
                        <strong className="truncate">{p.name}</strong>
                        <small className="truncate">
                          {p.description || p.labels.map((l) => l.split("=")[0]).join(" · ")}
                        </small>
                        <span className="projectStats">
                          <span>{plural(p.total, "image")}</span>
                          <span>{plural(p.boxes, "box", "boxes")}</span>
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
                      {!!p.archived && (
                        <button type="button" title="Delete project" onClick={() => erase(p)}>
                          <Trash2 />
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
              {!visible.length && (
                <div className="empty">
                  <FolderOpen />
                  <h2>
                    {query ? "No matches" : section === "archived" ? "No archived projects" : "No favorites"}
                  </h2>
                  <p>
                    {query
                      ? "Try a different name or class."
                      : section === "favorites"
                        ? "Star a project to keep it handy."
                        : "Archive a project to hide it from the list without deleting anything."}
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
            <FileLink path={`backup?project=${editing.id}`}>
              <FileDown />
              Download project backup
            </FileLink>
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
