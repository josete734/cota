import { Check, Copy, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { api, computerName, plural } from "./domain";

type Profile = {
  version: string;
  protocol: string;
  prompts: string[];
  tools: { name: string; scope: string; description: string; interactive: boolean }[];
  host?: { command: string; root: string; url: string };
};
const scopes = [
  ["pixels", "Share pixels"],
  ["review", "Edit labels"],
  ["import", "Import files"],
  ["jobs", "Run models"],
  ["train", "Train"],
  ["export", "Export files"],
  ["remote", "Remote providers & Colab"],
] as const;
const clients = ["Claude Code", "Codex", "OpenCode", "Antigravity", "T3 Code", "Other"] as const;
type Client = (typeof clients)[number];

export function connector(profile: Profile, client: Client, allowed: string[], limit: number) {
  if (!profile.host) return "";
  const { command, root, url } = profile.host;
  const args = ["-m", "cota.mcp_server"];
  const env = {
    PYTHONPATH: root,
    COTA_URL: url,
    COTA_MCP_READ_ONLY: allowed.length === 1 ? "1" : "0",
    COTA_MCP_PERMISSIONS: allowed.join(","),
    COTA_MCP_MAX_REMOTE_CALLS: String(allowed.includes("remote") ? limit : 0),
  };
  const server = { command, args, env };
  // PowerShell doubles quotes and drops a bare -- before it reaches the client.
  const windows = /^[a-z]:\\/i.test(command);
  const quote = (s: string) => `'${s.replaceAll("'", windows ? "''" : "'\\''")}'`;
  const flags = Object.entries(env)
    .map(([k, v]) => `--env ${quote(`${k}=${v}`)}`)
    .join(" ");
  const launch = `${windows ? "'--'" : "--"} ${quote(command)} ${args.join(" ")}`;
  return {
    "Claude Code": `claude mcp add cota --scope user ${flags} ${launch}`,
    Codex: `codex mcp add cota ${flags} ${launch}`,
    OpenCode: `opencode mcp add cota --global ${flags} ${launch}`,
    Antigravity: `agy mcp add ${flags} cota ${launch}`,
    "T3 Code": JSON.stringify({ name: "cota", server }, null, 2),
    Other: JSON.stringify({ mcpServers: { cota: server } }, null, 2),
  }[client];
}
// Clients register themselves and open the Cometa approval page. No key is copied.
export function remoteConnector(client: Client, url: string) {
  return {
    "Claude Code": `claude mcp add cota --scope user --transport http ${url}`,
    Codex: `codex mcp add cota --url ${url}`,
    OpenCode: `opencode mcp add cota --global --url ${url}`,
    Antigravity: `agy mcp add cota ${url}`,
    "T3 Code": JSON.stringify({ name: "cota", server: { url } }, null, 2),
    Other: url,
  }[client];
}

export function AgentSetup({ project, online }: { project: number; online: boolean }) {
  const [profile, setProfile] = useState<Profile>(),
    [error, fail] = useState("");
  const [client, setClient] = useState<Client>("Claude Code"),
    [chosen, allow] = useState<string[]>(["read"]),
    [limit, cap] = useState("10");
  const [copied, mark] = useState(""),
    [query, filter] = useState("");
  useEffect(() => {
    let live = true;
    api<Profile>("agent-setup")
      .then((p) => {
        if (live) setProfile(p);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  if (!profile) return <p role={error ? "alert" : "status"}>{error || "Reading connector details…"}</p>;
  // The online connector carries every tool. Only the local one is limited here.
  const allowed = online ? ["read", ...scopes.map(([key]) => key)] : chosen;
  const remote = !online && allowed.includes("remote");
  const valid =
    !remote || (/^\d{1,6}$/.test(limit) && (allowed.includes("jobs") || allowed.includes("train")));
  const text = online
    ? remoteConnector(client, `${location.origin}/mcp`)
    : valid
      ? connector(profile, client, allowed, Number(limit))
      : "";
  const active = profile.tools.filter((t) => allowed.includes(t.scope)).length;
  const matching = profile.tools.filter((t) =>
    `${t.name} ${t.scope} ${t.description}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const sample = `Audit project ${project} with cota_audit_dataset. Show classes missing validation examples and preview split changes. Do not send pixels or edit anything.`;
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      mark(value);
      fail("");
    } catch {
      fail("Clipboard unavailable. Select the text to copy it.");
    }
  }
  return (
    <>
      <div className="labStats">
        <div>
          <strong>
            {active}/{profile.tools.length}
          </strong>
          Tools in this connection
        </div>
        <div>
          <strong>{profile.prompts.length}</strong>Guided prompts
        </div>
        <div>
          <strong>{profile.tools.filter((t) => t.interactive).length}</strong>Interactive results
        </div>
      </div>
      <section className="labBlock">
        <div className="row wrap">
          <h3>Connect an agent</h3>
          <small>
            Cota {profile.version} · MCP {profile.protocol}
          </small>
        </div>
        {online ? (
          <p>
            Works from any device while Cota runs on {computerName()}. Your client opens a page to sign in
            with Cometa and approve access. Every tool is available, and changes still need confirmation.
          </p>
        ) : (
          <>
            <p>
              Choose what the agent can do. A client that is already connected keeps its own settings. Read
              access includes metadata, catalog search and import previews.
            </p>
            <div className="agentScopes">
              {scopes.map(([key, name]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(key)}
                    onChange={(e) =>
                      allow(e.target.checked ? [...chosen, key] : chosen.filter((s) => s !== key))
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
          </>
        )}
        {remote && (
          <>
            <label>
              Maximum remote requests per labeling batch
              <input type="number" min={0} max={999999} value={limit} onChange={(e) => cap(e.target.value)} />
            </label>
            <p>
              Remote labeling requires Run models. Colab requires Train and explicit consent. This limit
              covers labeling only. Provider charges may apply.
            </p>
            {!valid && (
              <p role="alert">Enable Run models or Train and enter a whole number from 0 to 999999.</p>
            )}
          </>
        )}
        {online || profile.host ? (
          <>
            <div className="row wrap">
              {clients.map((name) => (
                <button
                  type="button"
                  className={name === client ? "primary" : "outline"}
                  aria-pressed={name === client}
                  onClick={() => setClient(name)}
                  key={name}
                >
                  {name}
                </button>
              ))}
              <div className="grow" />
              <button type="button" className="outline" disabled={!text} onClick={() => copy(text)}>
                {text === copied && text ? <Check /> : <Copy />}
                {text === copied && text ? "Copied" : "Copy"}
              </button>
            </div>
            {text && <pre className="agentCode">{text}</pre>}
            <p>
              {client === "T3 Code"
                ? "Ask an agent in T3 Code to add this server with t3_mcp_server_update."
                : client === "Other"
                  ? online
                    ? "Paste this address into any client that supports remote MCP servers with OAuth."
                    : "Merge this entry into the MCP configuration file of your client."
                  : online
                    ? "Run this command where your agent runs."
                    : `Run this command in a terminal on ${computerName()}.`}{" "}
              Then ask the agent to call cota_status.
            </p>
          </>
        ) : (
          <p>
            Open this page on the computer running Cota to get its connection command. Paired browsers can
            explore the tools here.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <details>
          <summary>Test with project #{project}</summary>
          <p>{sample}</p>
          <button className="outline" type="button" onClick={() => copy(sample)}>
            {sample === copied ? "Copied" : "Copy prompt"}
          </button>
        </details>
      </section>
      <section className="labBlock">
        <h3>Tool directory</h3>
        <div className="find">
          <Search />
          <input
            aria-label="Search tools"
            placeholder="Find a tool or permission"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </div>
        <small>
          {plural(matching.length, "tool")} · Guided prompts: {profile.prompts.join(", ")}
        </small>
        {matching.map((t) => (
          <details className="agentItem" key={t.name}>
            <summary>
              {t.name}{" "}
              <small>
                {allowed.includes(t.scope) ? "Enabled" : "Off"} ·{" "}
                {scopes.find(([key]) => key === t.scope)?.[1] ?? "Read"}
                {t.interactive ? " · Interactive" : ""}
              </small>
            </summary>
            <p>{t.description}</p>
          </details>
        ))}
      </section>
    </>
  );
}
