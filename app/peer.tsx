import {
  Activity,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Image as ImageIcon,
  Link2,
  Monitor,
  RefreshCw,
  Unlink,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Job, type Project, type Session, setHostTransport } from "./domain";
import { type Run, RunDetails } from "./metrics";
import { download } from "./zip";

const hostKey = (account: string) => `cota.host.${account}`;
const pendingKey = "cota.pending-host";
const hint = () => new URLSearchParams(location.hash.slice(1)).get("peer");
export function normalizePeer(input: string) {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, "")
    .replace(/(?::4919)?\/?$/, "");
  return /^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.ts\.net$/.test(host) ? host : "";
}
export function rememberLink() {
  const host = normalizePeer(hint() || "");
  if (host) sessionStorage.setItem(pendingKey, host);
}
export function requestedPeer() {
  return normalizePeer(hint() || sessionStorage.getItem(pendingKey) || "");
}
export function linkedPeer(account: string) {
  return normalizePeer(localStorage.getItem(hostKey(account)) || "");
}
type Snapshot = {
  studio?: boolean;
  projects: Pick<Project, "id" | "name" | "total" | "approved" | "boxes" | "archived">[];
  project: number | null;
  jobs: Pick<Job, "id" | "status" | "done" | "total" | "created">[];
  job: number | null;
  run: Run | null;
  updated: number;
};
type Sheet = {
  project: number;
  page: number;
  total: number;
  images: { id: number; count: number; split: string; jpeg: string }[];
};

class PeerError extends Error {
  constructor(
    public code: number,
    why: string,
  ) {
    super(why);
  }
}
async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "same-origin",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    const errors: Record<number, string> = {
      400: "That project or run is no longer available.",
      401: "Your session could not be verified. Reload Cota and sign in again.",
      403: "Check the Tailscale identity and the Cometa account linked to this host.",
      409: "This host has been unlinked. Connect it again to resume.",
      503: "The host is reachable but its Cota service is offline.",
    };
    throw new PeerError(response.status, errors[response.status] || "The host is unavailable.");
  }
  return response.json();
}
export class Connection {
  readonly url: string;
  private token?: { ticket: string; exp: number };
  private issuing?: Promise<{ ticket: string; exp: number }>;
  constructor(
    host: string,
    private readonly account?: string,
  ) {
    if (!normalizePeer(host) || host !== normalizePeer(host))
      throw new Error("Enter the full Tailscale DNS name.");
    this.url = `https://${host}:4919/v1`;
  }
  private async issue() {
    const { peer } = await request<{ peer: string }>(`${this.url}/info`, { credentials: "omit" });
    if (!/^[a-zA-Z0-9_-]{32}$/.test(peer))
      throw new PeerError(400, "This address does not identify a Cota host.");
    const headers: Record<string, string> = { "X-Cota-Peer": peer };
    if (this.account) {
      headers["X-Cota-Access"] = "studio";
      headers["X-Cota-Account"] = this.account;
    }
    return request<{ ticket: string; exp: number }>("/api/peer/ticket", { method: "POST", headers });
  }
  private async grant() {
    if (!this.token || this.token.exp <= Date.now() + 15000) {
      this.issuing ??= this.issue().finally(() => {
        this.issuing = undefined;
      });
      this.token = await this.issuing;
    }
    return this.token.ticket;
  }
  async studio(path: string, init: RequestInit = {}) {
    if (!this.account || !/^[a-z-]+(?:\?[^#]*)?$/.test(path)) throw new Error("Invalid studio request.");
    const ticket = await this.grant();
    const headers: Record<string, string> = { "X-Cota-Ticket": ticket };
    if (init.body)
      headers["Content-Type"] =
        typeof init.body === "string" ? "application/json" : "application/octet-stream";
    const response = await fetch(`${this.url}/studio/${path}`, {
      credentials: "omit",
      referrerPolicy: "same-origin",
      cache: "no-store",
      redirect: "error",
      method: init.method ?? "GET",
      body: init.body,
      headers,
      signal: init.signal ?? AbortSignal.timeout(320000),
    });
    if ([401, 403, 409].includes(response.status)) {
      this.token = undefined;
      throw new PeerError(
        response.status,
        "Studio access expired or was disabled. Open connection settings and check your connection.",
      );
    }
    if (!response.ok && !response.headers.get("Content-Type")?.includes("application/json"))
      throw new Error("Host request failed.");
    return response;
  }
  async get<T>(path: string, method = "GET") {
    const ticket = await this.grant();
    try {
      return await request<T>(this.url + path, {
        method,
        credentials: "omit",
        headers: { "X-Cota-Ticket": ticket },
      });
    } catch (error) {
      this.token = undefined;
      throw error;
    }
  }
}

export function remoteTransport(account: string) {
  return async (path: string, init: RequestInit = {}) => {
    if (!/^[a-z-]+(?:\?[^#]*)?$/.test(path)) throw new Error("Invalid operation.");
    const headers: Record<string, string> = { "X-Cota-Account": account, "X-Cota-Workspace": "host" };
    if (init.body)
      headers["Content-Type"] =
        typeof init.body === "string" ? "application/json" : "application/octet-stream";
    const response = await fetch(`/api/host/${path}`, {
      headers,
      method: init.method ?? "GET",
      body: init.body,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "same-origin",
      signal: init.signal ?? AbortSignal.timeout(320000),
    });
    if ([401, 403, 409].includes(response.status))
      throw new Error("Your session or device access changed. Sign in again with the linked Cometa account.");
    if (response.status === 413)
      throw new Error("Upload too large. Try a smaller file or use the private connection.");
    if (!response.ok && !response.headers.get("Content-Type")?.includes("application/json"))
      throw new Error("The connection to the computer was interrupted. Check Activity before resubmitting.");
    return response;
  };
}

export async function openStudio(web: Session, direct = false): Promise<Session> {
  const remote = Boolean(web.computer && !direct);
  const host = remote ? web.computer : linkedPeer(web.account);
  if (!web.cloud || !web.authenticated || !web.account || !host)
    throw new Error("Link a host using this Cometa account first.");
  const connection = remote ? null : new Connection(host, web.account);
  const transport = connection ? connection.studio.bind(connection) : remoteTransport(web.account);
  const result = await transport("session", { signal: AbortSignal.timeout(18000) });
  if (!result.ok)
    throw new Error(
      remote
        ? `${host} is offline. Check that Cota is running on the computer.`
        : "Check Cota and Tailscale on your host.",
    );
  const session: Session = await result.json();
  if (session.cloud !== false || !session.authenticated)
    throw new Error("The linked host could not start a studio session.");
  setHostTransport(transport);
  return {
    ...session,
    linkedHost: host,
    remote,
    computer: web.computer,
    webAccount: web.account,
    account: `peer.${web.account}.${remote ? linkedPeer(web.account) || host : host}`,
    name: web.name,
    lan: false,
  };
}
const reason = (error: unknown) =>
  error instanceof PeerError
    ? error.message
    : "Cannot reach this host. Check that Tailscale is connected and this site can access your local network.";
const n = (value: number) => value.toLocaleString("en-US");
const pct = (value?: number | null) => (typeof value === "number" ? `${(value * 100).toFixed(1)}%` : "—");

export function PeerPanel({ account, query }: { account: string; query: string }) {
  const [legacy, setLegacy] = useState<Project[]>([]);
  useEffect(() => {
    async function findProjects() {
      if (!(await indexedDB.databases()).some((db) => db.name === `cota-v1-${account}`)) return;
      const browser = await import("./browser");
      await browser.connect(account);
      setLegacy((await browser.request("projects", undefined)) as Project[]);
    }
    void findProjects().catch(() => {});
  }, [account]);
  const saved = linkedPeer(account);
  const [address, setAddress] = useState(requestedPeer() || saved);
  const [host, setHost] = useState(requestedPeer() && requestedPeer() !== saved ? "" : saved);
  const [busy, working] = useState(false),
    [error, fail] = useState(""),
    retry = useRef(() => {});
  const [snapshot, show] = useState<Snapshot>(),
    [pid, select] = useState<number>(),
    [job, run] = useState<number>();
  const [sheet, previews] = useState<Sheet>(),
    [confirm, ask] = useState(false);
  const connection = useRef<Connection | null>(null);
  const [syncing, loading] = useState(false);
  function forget() {
    localStorage.removeItem(hostKey(account));
    sessionStorage.removeItem(pendingKey);
    if (hint()) history.replaceState(null, "", location.pathname + location.search);
    setHost("");
    setAddress("");
    show(undefined);
    previews(undefined);
    ask(false);
    fail("");

    select(undefined);
    run(undefined);
    connection.current = null;
  }
  async function link() {
    const value = normalizePeer(address);
    if (!value || busy) return;
    working(true);
    fail("");
    try {
      const conn = new Connection(value);
      await conn.get("/link", "POST");
      connection.current = conn;
      localStorage.setItem(hostKey(account), value);
      sessionStorage.removeItem(pendingKey);
      if (hint()) history.replaceState(null, "", location.pathname + location.search);
      setHost(value);
    } catch (e) {
      fail(reason(e));
    } finally {
      working(false);
    }
  }
  async function revoke() {
    const conn = connection.current;
    if (!conn) return;
    working(true);
    try {
      await conn.get("/unlink", "POST");
      forget();
    } catch (e) {
      fail(reason(e));
    } finally {
      working(false);
    }
  }
  useEffect(() => {
    if (!host) return;
    const conn = connection.current ?? new Connection(host);
    connection.current = conn;
    let current = true,
      fetching = false,
      timer: ReturnType<typeof setTimeout>;
    async function load() {
      if (!current || fetching || document.hidden) return;
      fetching = true;
      clearTimeout(timer);
      loading(true);
      try {
        const params = new URLSearchParams();
        if (pid) params.set("project", String(pid));
        if (job) params.set("job", String(job));
        const result = await conn.get<Snapshot>(`/snapshot${params.size ? `?${params}` : ""}`);
        if (!current) return;
        if (result.studio && !new URLSearchParams(location.search).has("setup")) {
          location.replace("/");
          return;
        }
        show(result);
        previews((existing) => (existing?.project === result.project ? existing : undefined));
        fail("");
      } catch (e) {
        if (!current) return;
        fail(reason(e));
        if (e instanceof PeerError && e.code === 409) ask(true);
        if (e instanceof PeerError && e.code === 400) {
          select(undefined);
          run(undefined);
        }
        if (e instanceof PeerError && [400, 401, 403, 409].includes(e.code)) {
          show(undefined);
          previews(undefined);
        }
      } finally {
        fetching = false;
        if (current) {
          loading(false);
          timer = setTimeout(load, 12000);
        }
      }
    }
    retry.current = load;
    load();
    document.addEventListener("visibilitychange", load);
    return () => {
      current = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [host, pid, job]);
  const project = snapshot?.projects.find((p) => p.id === snapshot.project);
  const active = snapshot?.jobs.find((j) => j.id === snapshot.job);
  const data = snapshot?.run;
  const metrics = data?.series.at(-1);
  const items =
    snapshot?.projects.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())) || [];
  async function photos(page: number) {
    const conn = connection.current;
    if (!conn || !project) return;
    working(true);
    try {
      const result = await conn.get<Sheet>(`/previews?project=${project.id}&page=${page}`);
      if (connection.current === conn) previews(result);
    } catch (e) {
      fail(reason(e));
    } finally {
      working(false);
    }
  }
  return (
    <main className="desk peer">
      <div className="deskHead row wrap">
        <div>
          <h1>{host ? "Connection settings" : "Connect your computer"}</h1>
          <p>{host || "Connect your self-hosted Cota workspace"}</p>
        </div>
        <div className="grow" />
        {host && (
          <>
            {snapshot?.studio && (
              <a className="primary" href="/">
                <Monitor />
                Open studio
              </a>
            )}
            <button
              type="button"
              className="outline"
              aria-label="Refresh host"
              disabled={syncing || busy}
              onClick={() => retry.current()}
            >
              <RefreshCw />
              Refresh
            </button>
            <button type="button" className="outline" disabled={busy} onClick={() => ask(!confirm)}>
              <Unlink />
              Disconnect
            </button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="peerWarning">
          <CircleAlert />
          {error}
        </p>
      )}
      {legacy.length > 0 && (
        <details>
          <summary>Download previous browser projects ({legacy.length})</summary>
          <p>Choose a project to download a backup, then restore it on your computer.</p>
          {legacy.map((p) => (
            <button
              type="button"
              className="outline"
              key={p.id}
              onClick={async () => {
                try {
                  download(await (await import("./browser")).backup(p.id), `cota-${p.id}.zip`);
                } catch {
                  fail("Could not export this project.");
                }
              }}
            >
              {p.name}
            </button>
          ))}
        </details>
      )}
      {!host && (
        <section className="peerConnect">
          <Monitor size={30} />
          <h2>See your training live</h2>
          <p>
            Link your Cometa account over Tailscale. View projects, training curves and optional previews
            directly from your computer. Enable studio access on your computer to edit projects.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              link();
            }}
          >
            <label htmlFor="hostName">Private host</label>
            <div className="row wrap">
              <input
                id="hostName"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="off"
                placeholder="computer.example.ts.net"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
              <button className="primary" type="submit" disabled={busy || !normalizePeer(address)}>
                <Link2 />
                {busy ? "Connecting…" : "Link host"}
              </button>
            </div>
          </form>
          <small>
            Only connect a computer you trust. Your first connection binds this host to your account. The host
            owner can enable editing separately.
          </small>
          {saved && (
            <button
              type="button"
              className="outline"
              onClick={() => {
                setAddress(saved);
                setHost(saved);
              }}
            >
              Back to {saved}
            </button>
          )}
        </section>
      )}
      {host && confirm && (
        <section className="peerConfirm">
          <p>
            Forget this host in the current browser or unlink your account on every device. Local projects
            stay intact.
          </p>
          <div className="row wrap">
            <button type="button" disabled={busy} className="outline" onClick={forget}>
              Forget here
            </button>
            <button type="button" className="outline" disabled={busy} onClick={revoke}>
              Unlink account
            </button>
            <button type="button" className="outline" onClick={() => ask(false)}>
              Cancel
            </button>
          </div>
        </section>
      )}
      {host && !snapshot && !error && <p role="status">Reading projects…</p>}
      {host && snapshot && !snapshot.studio && (
        <>
          <div className="peerMeta row wrap">
            <span className={error ? "paused" : ""}>
              {!error && <Check />}
              {error ? "Sync paused" : "Synced"}
            </span>
            <small>
              {new Date(snapshot.updated).toLocaleTimeString("en-GB")} · Read-only · Refreshes every 12 s
            </small>
          </div>
          <div className="peerBody">
            <section className="peerPicker">
              <div className="caption">Projects / {snapshot.projects.length}</div>
              {items.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  disabled={busy}
                  aria-pressed={p.id === snapshot.project}
                  onClick={() => {
                    select(p.id);
                    run(undefined);
                    previews(undefined);
                  }}
                >
                  <div>
                    <b>{p.name}</b>
                    <small>
                      {n(p.total)} {p.total === 1 ? "image" : "images"} · {n(p.boxes)}{" "}
                      {p.boxes === 1 ? "box" : "boxes"}
                      {p.archived ? " · Archived" : ""}
                    </small>
                  </div>
                  <ArrowRight />
                </button>
              ))}
              {!items.length && <p>{query ? "No matching projects." : "This host has no projects."}</p>}
            </section>
            {project && (
              <section className="peerRun">
                <div className="caption">Project / {project.id}</div>
                <h2>{project.name}</h2>
                <div className="row wrap">
                  <small>
                    {n(project.approved)} of {n(project.total)} approved · {n(project.boxes)}{" "}
                    {project.boxes === 1 ? "object" : "objects"}
                  </small>
                  <div className="grow" />
                  {!!project.total && (
                    <button
                      className="outline"
                      type="button"
                      disabled={busy}
                      onClick={() => (sheet ? previews(undefined) : photos(0))}
                    >
                      <ImageIcon />
                      {sheet ? "Hide previews" : "Show previews"}
                    </button>
                  )}
                </div>
                {sheet && sheet.project === project.id && (
                  <>
                    <div className="peerImages">
                      {sheet.images.map((p) => (
                        <figure key={p.id}>
                          <img alt={`#${p.id} · ${p.split}`} src={`data:image/jpeg;base64,${p.jpeg}`} />
                          <figcaption>
                            #{p.id} · {p.count} {p.count === 1 ? "box" : "boxes"}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                    <div className="row wrap">
                      <button
                        className="outline"
                        aria-label="Previous previews"
                        type="button"
                        disabled={busy || !sheet.page}
                        onClick={() => photos(sheet.page - 1)}
                      >
                        <ChevronLeft />
                      </button>
                      <small>
                        Page {sheet.page + 1} of {Math.ceil(sheet.total / 12)}
                      </small>
                      <button
                        className="outline"
                        aria-label="Next previews"
                        type="button"
                        disabled={busy || (sheet.page + 1) * 12 >= sheet.total}
                        onClick={() => photos(sheet.page + 1)}
                      >
                        <ChevronRight />
                      </button>
                    </div>
                  </>
                )}
                {active ? (
                  <>
                    <div className="row wrap peerSelect">
                      <Activity />
                      <strong>Training</strong>
                      <select
                        aria-label="Training run"
                        value={active.id}
                        onChange={(e) => {
                          select(project.id);
                          run(Number(e.target.value));
                        }}
                      >
                        {snapshot.jobs.map((j) => (
                          <option key={j.id} value={j.id}>
                            #{j.id} · {j.status} · {j.created.slice(0, 10)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="peerStats" data-status={active.status}>
                      <div className="row wrap">
                        <strong>{data?.config?.model || "Detector"}</strong>
                        <small>
                          {data?.config?.device && `${data.config.device} · `}
                          {active.status}
                        </small>
                      </div>
                      <div className="peerNumbers">
                        <span>
                          <small>Epoch</small>
                          {Math.max(metrics?.epoch || 0, active.done)} / {active.total}
                        </span>
                        <span>
                          <small>mAP50</small>
                          {pct(metrics?.map50)}
                        </span>
                        <span>
                          <small>mAP50–95</small>
                          {pct(metrics?.map)}
                        </span>
                      </div>
                      <progress
                        value={Math.max(metrics?.epoch || 0, active.done)}
                        max={active.total}
                        aria-label="Epochs completed"
                      />
                    </div>
                    {data?.config && <RunDetails key={active.id} run={data} />}
                    {!metrics && <p>Metrics appear after the first validation epoch.</p>}
                  </>
                ) : (
                  <p>No training runs for this project yet.</p>
                )}
              </section>
            )}
          </div>
        </>
      )}
    </main>
  );
}

// A reset is explicitly scoped to a verified account and applies once per browser profile.
export async function resetLegacyData(account: string, id: string, computer: string) {
  const marker = `cota.reset.${account}`;
  if (!account || !id || localStorage.getItem(marker) === id) return;
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(`cota-v1-${account}`);
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(new Error("Could not clear previous browser data. Retry to finish setup."));
    request.onblocked = () =>
      reject(new Error("Close other Cota tabs and retry to clear previous browser data."));
  });
  const scopes = [
    account,
    ...[computer, linkedPeer(account)].filter(Boolean).map((host) => `peer.${account}.${host}`),
  ];
  for (const scope of scopes) {
    localStorage.removeItem(`cota.hide-sample.${scope}`);
    for (const key of Object.keys(localStorage))
      if (key.startsWith(`cota.colab.${scope}.`)) localStorage.removeItem(key);
  }
  localStorage.setItem(marker, id);
}
