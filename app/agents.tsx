import { Check, Copy, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "./domain";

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
const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
export function connector(profile: Profile, client: string, allowed: string[], limit: number) {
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
  return client === "T3 Code"
    ? JSON.stringify({ name: "cota", server: { command, args, env } }, null, 2)
    : [
        "opencode mcp add cota --global",
        ...Object.entries(env).map(([k, v]) => `--env ${quote(`${k}=${v}`)}`),
        `-- ${quote(command)} -m cota.mcp_server`,
      ].join(" ");
}

export function AgentSetup({ project }: { project: number }) {
  const [profile, setProfile] = useState<Profile>(),
    [error, fail] = useState("");
  const [client, setClient] = useState("T3 Code"),
    [allowed, allow] = useState<string[]>(["read"]),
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
  if (!profile) return <p role="status">{error || "Reading connector details…"}</p>;
  const remote = allowed.includes("remote");
  const valid =
    !remote || (/^\d{1,6}$/.test(limit) && (allowed.includes("jobs") || allowed.includes("train")));
  const text = valid ? connector(profile, client, allowed, Number(limit)) : "";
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
          Tools in this profile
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
        <p>
          Preview a new configuration. These choices do not change a running client. Read access includes
          metadata, catalog search and import previews.
        </p>
        <div className="agentScopes">
          {scopes.map(([key, name]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={allowed.includes(key)}
                onChange={(e) =>
                  allow(e.target.checked ? [...allowed, key] : allowed.filter((s) => s !== key))
                }
              />
              {name}
            </label>
          ))}
        </div>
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
        {profile.host ? (
          <>
            <div className="row wrap">
              {["T3 Code", "OpenCode"].map((name) => (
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
                {text === copied && text ? "Copied" : "Copy configuration"}
              </button>
            </div>
            {text && <pre className="agentCode">{text}</pre>}
            <p>
              {client === "T3 Code"
                ? "Use these arguments with t3_mcp_server_update on this computer."
                : "Run this command on the host if OpenCode manages its own configuration. Otherwise update your configuration source."}{" "}
              Reconnect and call cota_status. Configure approvals in your client.
            </p>
          </>
        ) : (
          <p>
            Open this page on the computer running Cota to get the installation paths. Paired browsers can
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
        <div className="row">
          <Search size={16} />
          <input
            aria-label="Search tools"
            placeholder="Find a tool or permission"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </div>
        <small>
          {matching.length} results · {profile.prompts.join(" · ")}
        </small>
        {matching.map((t) => (
          <details className="agentItem" key={t.name}>
            <summary>
              {t.name}{" "}
              <small>
                {allowed.includes(t.scope) ? "Enabled" : "Off"} · {t.scope}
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
