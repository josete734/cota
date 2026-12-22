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
import {
  clock,
  deviceName,
  type Job,
  type Project,
  plural,
  type Session,
  type Split,
  setHostTransport,
  splits,
  states,
} from "./domain";
import { legacyBackup, legacyProjects } from "./legacy";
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
  images: { id: number; count: number; split: Split; jpeg: string }[];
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
    };
    throw new PeerError(
      response.status,
      errors[response.status] || (await refusal(response, "The computer is unavailable.")),
    );
  }
  return response.json();
}
// The computer explains why it refused. The fallback covers answers that never came from it.
const refusal = async (response: Response, fallback: string): Promise<string> =>
  (await response.json().catch(() => undefined))?.error || fallback;
// Large files get extra time: 4 GiB may take over two hours on a slow connection.
const patience = (body: unknown) =>
  AbortSignal.timeout(320000 + (body instanceof File ? body.size / 500 : 0));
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
      throw new PeerError(400, "This address does not identify a computer with Cota.");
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
      signal: init.signal ?? patience(init.body),
    });
    if ([401, 403, 409].includes(response.status)) {
      this.token = undefined;
      throw new PeerError(
        response.status,
        await refusal(response, "Studio access changed. Open Settings → Connection settings to check it."),
      );
    }
    if (!response.ok && !response.headers.get("Content-Type")?.includes("application/json"))
      throw new Error("The connection to the computer was interrupted. Check Activity before resubmitting.");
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
    // Cloudflare refuses larger requests on the Free and Pro plans.
    if (init.body instanceof File && init.body.size > 100e6)
      throw new Error(
        "Files sent through Cota Web can be up to 100 MB. Open Cota on the computer to import this one.",
      );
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
      signal: init.signal ?? patience(init.body),
    });
    if ([401, 403, 409].includes(response.status))
      throw new Error(
        await refusal(
          response,
          "Your session or device access changed. Sign in again with the linked Cometa account.",
        ),
      );
    if (!response.ok && !response.headers.get("Content-Type")?.includes("application/json"))
      throw new Error("The connection to the computer was interrupted. Check Activity before resubmitting.");
    return response;
  };
}

export async function openStudio(web: Session, direct = false): Promise<Session> {
  const remote = Boolean(web.computer && !direct);
  const host = remote ? web.computer : linkedPeer(web.account);
  if (!web.cloud || !web.authenticated || !web.account || !host)
    throw new Error("Link a computer to this Cometa account first.");
  const connection = remote ? null : new Connection(host, web.account);
  const transport = connection ? connection.studio.bind(connection) : remoteTransport(web.account);
  const result = await transport("session", { signal: AbortSignal.timeout(18000) });
  if (!result.ok)
    throw new Error(
      await refusal(
        result,
        remote
          ? `${host} is offline. Check that Cota is running on the computer.`
          : "Check that Cota and Tailscale are running on the computer.",
      ),
    );
  const session: Session = await result.json();
  if (session.cloud !== false || !session.authenticated)
    throw new Error("The linked computer could not start a studio session.");
  setHostTransport(transport, remote ? host : host.split(".")[0], remote);
  return {
    ...session,
    linkedHost: host,
    remote,
    computer: web.computer,
    webAccount: web.account,
    account: `peer.${web.account}.${remote ? linkedPeer(web.account) || host : host}`,
    name: web.name,
    lan: false,
    own: false,
  };
}
const reason = (error: unknown) =>
  error instanceof PeerError
    ? error.message
    : "Cannot reach this computer. Check that Tailscale is connected and this site can access your local network.";
const n = (value: number) => value.toLocaleString("en-US");
const pct = (value?: number | null) => (typeof value === "number" ? `${(value * 100).toFixed(1)}%` : "—");

export function PeerPanel({ account, computer }: { account: string; computer?: string }) {
  const [legacy, setLegacy] = useState<Project[]>([]);
  useEffect(() => {
    legacyProjects(account)
      .then(setLegacy)
      .catch(() => {});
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
          location.replace(computer ? "/?workspace=private" : "/");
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
  }, [host, pid, job, computer]);
  const project = snapshot?.projects.find((p) => p.id === snapshot.project);
  const active = snapshot?.jobs.find((j) => j.id === snapshot.job);
  const data = snapshot?.run;
  const metrics = data?.series.at(-1);
  const items = snapshot?.projects ?? [];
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
          <h1>{host || computer ? "Connection settings" : "Connect your computer"}</h1>
          <p>{host || (computer ? `${computer} · Cota Web` : "Connect your self-hosted Cota workspace")}</p>
        </div>
        <div className="grow" />
        {(computer || snapshot?.studio) && (
          <a className="primary" href="/" onClick={() => sessionStorage.removeItem(pendingKey)}>
            <Monitor />
            Open studio
          </a>
        )}
        {host && (
          <>
            {computer && snapshot?.studio && (
              <a className="outline" href="/?workspace=private">
                <Link2 />
                Open privately
              </a>
            )}
            <button
              type="button"
              className="outline"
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
                  download(await legacyBackup(account, p.id), `cota-project-${p.id}.zip`);
                } catch (e) {
                  fail((e as Error).message);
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
          <h2>{computer ? "Add a private connection" : "See your training live"}</h2>
          <p>
            {computer
              ? "Link this browser over Tailscale to reach your computer directly. Your access through Cota Web stays the same."
              : "Link your Cometa account over Tailscale. View projects, training curves and optional previews directly from your computer. Enable studio access on your computer to edit projects."}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              link();
            }}
          >
            <label htmlFor="hostName">Tailscale name of the computer</label>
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
                {busy ? "Connecting…" : "Link computer"}
              </button>
            </div>
          </form>
          <small>
            Only connect a computer you trust. The first connection links it to your account. Its owner
            enables editing separately.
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
            Forget this computer in this browser, or unlink your account on every device. Projects stay on the
            computer.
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
            <small>{clock(snapshot.updated)} · Read-only · Refreshes every 12 s</small>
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
                      {plural(p.total, "image")} · {plural(p.boxes, "box", "boxes")}
                      {p.archived ? " · Archived" : ""}
                    </small>
                  </div>
                  <ArrowRight />
                </button>
              ))}
              {!items.length && <p>This computer has no projects yet.</p>}
            </section>
            {project && (
              <section className="peerRun">
                <div className="caption">Project / {project.id}</div>
                <h2>{project.name}</h2>
                <div className="row wrap">
                  <small>
                    {n(project.approved)} of {plural(project.total, "image")} approved ·{" "}
                    {plural(project.boxes, "box", "boxes")}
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
                          <img
                            alt={`#${p.id} · ${splits[p.split]}`}
                            src={`data:image/jpeg;base64,${p.jpeg}`}
                          />
                          <figcaption>
                            #{p.id} · {plural(p.count, "box", "boxes")}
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
                            #{j.id} · {states[j.status]} · {j.created.slice(0, 10)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="peerStats" data-status={active.status}>
                      <div className="row wrap">
                        <strong>{data?.config?.model || "Detector"}</strong>
                        <small>
                          {data?.config?.device && `${deviceName(data.config.device)} · `}
                          {states[active.status]}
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
