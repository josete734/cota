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
import { examples, Modal } from "./forms";
import { rememberLink } from "./peer";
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

const providers = {
  qdivzero: "QDivZero",
  nan: "NaN",
  openai: "OpenAI",
  anthropic: "Anthropic",
  gemini: "Gemini",
};
type Provider = keyof typeof providers;
type Snapshot = { warning?: string; revision: string; accounts: NonNullable<Session["accounts"]> };

export function Connections({
  session,
  changed,
}: {
  session: Session;
  changed: (accounts: Snapshot["accounts"]) => void;
}) {
  const [revision, version] = useState("");
  const [editing, select] = useState<Provider>();
  const [remove, ask] = useState(false);
  const [busy, working] = useState(false);
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    api<Snapshot>("connections")
      .then((data) => {
        if (active) {
          version(data.revision);
          changed(data.accounts);
        }
      })
      .catch(() => {
        if (active)
          fail(
            attempt
              ? "Connections unavailable. Enable account management on the host."
              : "Could not load connections. Check the bridge on your computer.",
          );
      });
    return () => {
      active = false;
    };
  }, [changed, attempt]);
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
            ? `${providers[kind]} disconnected from this computer.`
            : `${providers[kind]} saved · ${data.accounts[kind]?.models.length} models. Choose one in Auto-label.`),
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
            version("");
            retry((x) => x + 1);
          }}
        >
          Refresh
        </button>
      </div>
      {notice && <small role="status">{notice}</small>}
      {!revision && !error && <small role="status">Reading connections…</small>}
      {(Object.keys(providers) as Provider[]).map((kind) => {
        const account = session.accounts?.[kind],
          name = providers[kind];
        return (
          <div key={kind} className="providerRow">
            <div className="row wrap">
              <div>
                <strong>{name}</strong>
                <small>
                  {account
                    ? `Configured · ${account.models.length} model${account.models.length === 1 ? "" : "s"}`
                    : "Not configured"}
                </small>
              </div>
              <div className="grow" />
              {editing !== kind && (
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
                    Remove the saved {name} key and model list from {session.linkedHost}? This affects all
                    devices and agents. Your provider account stays active.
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
                      One model ID per line.{" "}
                      {session.remote
                        ? "New keys pass through the Cometa relay over HTTPS."
                        : "New keys use your private connection."}{" "}
                      Keys are saved on {session.linkedHost}. Discovery requests only model names.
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
      <div className="row wrap">
        <div className="grow" />
        <a className="outline" href={session.remote ? "/?view=usage" : "/?workspace=private&view=usage"}>
          AI usage <ArrowUpRight />
        </a>
      </div>
    </section>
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
            {session.linkedHost
              ? `Edits are saved on ${session.linkedHost}.`
              : "Files and models live in the Cota data directory."}
          </p>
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
  const [section, view] = useState(() =>
    session.linkedHost && new URLSearchParams(location.search).get("view") === "usage"
      ? "AI usage"
      : "Projects",
  );
  useEffect(() => {
    if (!session.linkedHost) return;
    const url = new URL(location.href);
    if (section === "AI usage") url.searchParams.set("view", "usage");
    else url.searchParams.delete("view");
    if (url.href !== location.href) history.replaceState(null, "", url);
  }, [section, session.linkedHost]);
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
        {session.linkedHost && (
          <button className="hostBadge" type="button" onClick={settings} title="Connection settings">
            <Monitor />
            <span>
              <b className="truncate">{session.computer || session.linkedHost}</b>
              <small>{session.remote ? "Cometa" : "Private"} · Connected</small>
            </span>
            <ChevronRight />
          </button>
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
            {(section !== "Projects" || !!active.length || !!query) && (
              <button type="button" className="primary" onClick={create}>
                <Plus />
                New project
              </button>
            )}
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
                    : `Create a project on ${session.linkedHost || "this computer"} or explore 60 labeled images.`}
                </p>
                <div className="row wrap">
                  {!active.length && (
                    <button type="button" disabled={busy} onClick={create}>
                      New project
                      <ChevronRight />
                    </button>
                  )}
                  <button type="button" disabled={busy} onClick={() => demo(true)}>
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
