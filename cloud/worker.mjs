import { catalog } from "./catalog.mjs";
import { qdivzero } from "./qdivzero.mjs";

const APP = "https://app.cometapp.org",
  STUDIO = "https://entrena.cometapp.org";
const stateCookie = "__Host-cota-state",
  sessionCookie = "__Host-cota",
  returnCookie = "__Host-cota-return";
const encoder = new TextEncoder();
const encode = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const decode = (value) =>
  Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (x) => x.charCodeAt(0));
function cookie(request, key) {
  return request.headers
    .get("Cookie")
    ?.split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${key}=`))
    ?.slice(key.length + 1);
}
const set = (name, value, age) => `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;
const deny = () =>
  new Response("Access denied. Return to entrena.cometapp.org and sign in again.", { status: 403 });
function go(location, ...cookies) {
  const headers = new Headers({ Location: location });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers });
}
async function key(env) {
  if (!env.COTA_SESSION_KEY || env.COTA_SESSION_KEY.length < 40) throw new Error("Missing session secret");
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(env.COTA_SESSION_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
async function sign(env, data) {
  const value = encode(encoder.encode(JSON.stringify(data)));
  return `${value}.${encode(await crypto.subtle.sign("HMAC", await key(env), encoder.encode(value)))}`;
}
async function verify(env, token, kind, limit = 2048) {
  try {
    if (!token || token.length > limit) return;
    const [value, mac, extra] = token.split(".");
    if (
      !value ||
      !mac ||
      extra !== undefined ||
      !(await crypto.subtle.verify("HMAC", await key(env), decode(mac), encoder.encode(value)))
    )
      return;
    const data = JSON.parse(new TextDecoder().decode(decode(value)));
    if (data.kind === kind && data.exp > Date.now() && data.account) return data;
  } catch {
    return;
  }
}
// This exact prefix is the only route on the Cometa host. Cometa keeps its host-only cookie.
async function bridge(req, env, path) {
  const match = /^\/cota-sso\/(continue|google|github|return)\/([a-f0-9-]{36})$/.exec(path);
  if (!match || req.method !== "GET") return deny();
  const [, provider, state] = match;
  const original = cookie(req, "cometa_session");
  const profile = await env.COMETA.fetch(
    new Request(`${APP}/api/session`, { headers: original ? { Cookie: `cometa_session=${original}` } : {} }),
  );
  if (!profile.ok) return deny();
  const data = await profile.json();
  if (!data.authenticated || !data.user?.id) {
    if (provider === "return") return go(`${STUDIO}/?login=failed`);
    const choice =
      provider === "continue" ? data.providers?.find((v) => ["google", "github"].includes(v)) : provider;
    if (!choice || !data.providers?.includes(choice)) return go(`${STUDIO}/?login=failed`);
    return go(`${APP}/auth/${choice}?next=${encodeURIComponent(`/cota-sso/return/${state}`)}`);
  }
  const account = encode(await crypto.subtle.digest("SHA-256", encoder.encode(`cota:${data.user.id}`)));
  const name = String(data.user.name || "Cometa account").slice(0, 70);
  const grant = await sign(env, { kind: "transfer", state, account, name, exp: Date.now() + 60000 });
  const nonce = crypto.randomUUID();
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Sign in to Cota</title><form method="post" action="${STUDIO}/auth/confirm"><input type="hidden" name="grant" value="${grant}"><button>Continue to Cota</button></form><script nonce="${nonce}">document.forms[0].submit()</script></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; form-action ${STUDIO}; base-uri 'none'; frame-ancestors 'none'`,
      },
    },
  );
}
const hostReads = new Set(
  "connections session projects list summary run curve library-thumb detail image backup export geojson deployment model weights agent-setup usage provider-usage".split(
    " ",
  ),
);
const hostWrites = new Set(
  "colab-account connections project sample demo review stop configure library library-import labels predict train studio upload import-zip import-video import-raster restore".split(
    " ",
  ),
);

const accountAlias = async (peer, account) =>
  encode(await crypto.subtle.digest("SHA-256", encoder.encode(`peer-v1/${peer}/${account}`)));
async function pairedAccount(env, user) {
  if (!user || !env.COTA_MACHINE || !env.COTA_REMOTE) return null;
  const { peer, owner } = env.COTA_REMOTE;
  const alias = await accountAlias(peer, user.account);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(alias)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("") === owner ? alias : null;
}

const unavailable = () =>
  Response.json(
    { error: "Your computer is offline. Check Cota and the connector before trying again." },
    { status: 503 },
  );

const json = (value, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
const methodDenied = (allow) => new Response(null, { status: 405, headers: { Allow: allow } });
const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const digest = async (value) => encode(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
const randomToken = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const MCP_SCOPE = "cota";
const MCP_RESOURCE = `${STUDIO}/mcp`;
const MCP_LIMIT = 8 * 1024 ** 2;
const authMethods = new Set(["none", "client_secret_post", "client_secret_basic"]);

async function readText(req, limit) {
  if (!req.body && !req.headers.get("Content-Length")) return "";
  const text = await req.text();
  if (encoder.encode(text).length > limit) throw new Error("Request too large");
  return text;
}

function oauthError(error, description, status = 400) {
  return json(
    { error, ...(description ? { error_description: description } : {}) },
    status,
    status === 401 ? { "WWW-Authenticate": 'Basic realm="cota"' } : {},
  );
}

async function registerClient(req, env) {
  if (req.method !== "POST") return methodDenied("POST");
  if (!req.headers.get("Content-Type")?.startsWith("application/json"))
    return oauthError("invalid_client_metadata", "Send JSON metadata.");
  let meta;
  try {
    meta = JSON.parse(await readText(req, 8192));
  } catch {
    return oauthError("invalid_client_metadata", "Invalid metadata.");
  }
  const uris = meta?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 5)
    return oauthError("invalid_client_metadata", "Provide one to five redirect URIs.");
  let total = 0;
  for (const uri of uris) {
    if (typeof uri !== "string" || uri.length > 500 || uri.includes("#"))
      return oauthError("invalid_client_metadata", "Invalid redirect URI.");
    total += uri.length;
    try {
      const parsed = new URL(uri);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
      if (
        parsed.username ||
        parsed.password ||
        !(parsed.protocol === "https:" || (parsed.protocol === "http:" && local))
      )
        return oauthError("invalid_client_metadata", "Redirect URIs must use HTTPS.");
    } catch {
      return oauthError("invalid_client_metadata", "Invalid redirect URI.");
    }
  }
  if (total > 1000) return oauthError("invalid_client_metadata", "Redirect URIs are too long.");
  const method =
    meta.token_endpoint_auth_method === undefined ? "client_secret_basic" : meta.token_endpoint_auth_method;
  if (!authMethods.has(method))
    return oauthError("invalid_client_metadata", "Unsupported client authentication.");
  const secret = method === "none" ? "" : randomToken();
  const client_id = await sign(env, {
    kind: "mcp-client",
    account: "client",
    name: typeof meta.client_name === "string" ? meta.client_name.slice(0, 100) : "MCP client",
    redirect_uris: uris,
    method,
    sha: secret ? await digest(secret) : "",
    exp: Date.now() + 365 * 86400000,
  });
  if (client_id.length > 2000)
    return oauthError("invalid_client_metadata", "Client registration is too large.");
  return json(
    {
      client_id,
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      redirect_uris: uris,
      token_endpoint_auth_method: method,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      client_name: typeof meta.client_name === "string" ? meta.client_name.slice(0, 100) : "MCP client",
    },
    201,
  );
}

function authorizeResponse(uri, state, params) {
  const target = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v) target.searchParams.set(k, v);
  if (state) target.searchParams.set("state", state);
  return go(target.toString());
}

async function authorizeGet(req, env, url) {
  if (req.method !== "GET") return methodDenied("GET");
  const q = url.searchParams;
  const client = await verify(env, q.get("client_id"), "mcp-client");
  if (!client) return oauthError("invalid_client", "Unknown client.", 400);
  const redirect_uri = q.get("redirect_uri");
  if (!redirect_uri || !client.redirect_uris.includes(redirect_uri))
    return oauthError("invalid_request", "Unregistered redirect URI.");
  const state = q.get("state") || "";
  if (state.length > 512) return oauthError("invalid_request", "State is too long.");
  if (q.get("response_type") !== "code")
    return authorizeResponse(redirect_uri, state, { error: "unsupported_response_type" });
  const challenge = q.get("code_challenge");
  if (!challenge || q.get("code_challenge_method") !== "S256")
    return authorizeResponse(redirect_uri, state, {
      error: "invalid_request",
      error_description: "PKCE S256 is required.",
    });
  const scope = MCP_SCOPE;
  const user = await verify(env, cookie(req, sessionCookie), "studio");
  if (!user) {
    const path = url.pathname + url.search;
    if (path.length > 1600) return oauthError("invalid_request", "Authorization URL is too long.");
    const saved = await sign(env, { kind: "return", account: "login", path, exp: Date.now() + 600000 });
    return go(`${STUDIO}/auth/continue`, set(returnCookie, saved, 600));
  }
  if (!(await pairedAccount(env, user)))
    return new Response("This account is not linked to a Cota computer.", {
      status: 403,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  const consent = await sign(env, {
    kind: "mcp-consent",
    account: user.account,
    name: user.name || "Cometa account",
    client_name: client.name,
    cid: await digest(q.get("client_id")),
    redirect_uri,
    challenge,
    scope,
    state,
    exp: Date.now() + 600000,
  });
  const nonce = crypto.randomUUID();
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Authorize Cota</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#182026}button{font:inherit;padding:.6rem 1.1rem;margin-right:.6rem;border-radius:.5rem;border:1px solid #182026;background:#182026;color:white;cursor:pointer}button[value=deny]{background:white;color:#182026}</style><h1>Connect ${escapeHtml(client.name)} to Cota</h1><p>Signed in as <strong>${escapeHtml(user.name || "Cometa account")}</strong>.</p><p>${escapeHtml(client.name)} will be able to use Cota's MCP tools on your linked computer, including reading projects, changing labels, running models or training and exporting files. Write actions require confirmation.</p><form method="post" action="${STUDIO}/oauth/authorize"><input type="hidden" name="consent" value="${consent}"><button name="decision" value="allow">Allow</button><button name="decision" value="deny">Cancel</button></form></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; form-action ${STUDIO}; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}

async function authorizePost(req, env) {
  if (
    req.headers.get("Origin") !== STUDIO ||
    !req.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")
  )
    return deny();
  let form;
  try {
    form = new URLSearchParams(await readText(req, 8192));
  } catch {
    return oauthError("invalid_request", "Invalid request.");
  }
  const consent = await verify(env, form.get("consent"), "mcp-consent", 4096);
  if (!consent) return oauthError("invalid_request", "Authorization expired. Start again from the client.");
  const user = await verify(env, cookie(req, sessionCookie), "studio");
  if (!user || user.account !== consent.account) return deny();
  if (!(await pairedAccount(env, user))) return deny();
  if (form.get("decision") !== "allow")
    return authorizeResponse(consent.redirect_uri, consent.state, { error: "access_denied" });
  const code = await sign(env, {
    kind: "mcp-code",
    account: consent.account,
    cid: consent.cid,
    redirect_uri: consent.redirect_uri,
    challenge: consent.challenge,
    scope: consent.scope,
    exp: Date.now() + 120000,
  });
  return authorizeResponse(consent.redirect_uri, consent.state, { code, iss: STUDIO });
}

async function issueTokens(env, account, cid) {
  const now = Date.now();
  return {
    access_token: await sign(env, { kind: "mcp-access", account, cid, scope: MCP_SCOPE, exp: now + 3600000 }),
    token_type: "Bearer",
    expires_in: 3600,
    refresh_token: await sign(env, {
      kind: "mcp-refresh",
      account,
      cid,
      scope: MCP_SCOPE,
      exp: now + 30 * 86400000,
    }),
    scope: MCP_SCOPE,
  };
}

const usedCodes = new Map();

async function tokenRoute(req, env) {
  if (req.method !== "POST") return methodDenied("POST");
  if (!req.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded"))
    return oauthError("invalid_request", "Send form-encoded parameters.");
  let form;
  try {
    form = new URLSearchParams(await readText(req, 16384));
  } catch {
    return oauthError("invalid_request", "Invalid request.");
  }
  let clientId = form.get("client_id") || "";
  let secret = form.get("client_secret") || "";
  const basic = req.headers.get("Authorization");
  if (basic?.startsWith("Basic ")) {
    try {
      const decoded = new TextDecoder().decode(
        decode(basic.slice(6).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")),
      );
      const split = decoded.indexOf(":");
      if (split < 0) throw new Error("Invalid basic auth");
      clientId = decoded.slice(0, split);
      secret = decoded.slice(split + 1);
    } catch {
      return oauthError("invalid_client", "Invalid client authentication.", 401);
    }
  }
  const client = await verify(env, clientId, "mcp-client");
  if (!client) return oauthError("invalid_client", "Unknown client.", 401);
  if (client.method !== "none" && (!secret || (await digest(secret)) !== client.sha))
    return oauthError("invalid_client", "Invalid client credentials.", 401);
  const cid = await digest(clientId);
  const grant = form.get("grant_type");
  if (grant === "authorization_code") {
    const data = await verify(env, form.get("code"), "mcp-code");
    const codeKey = data ? await digest(form.get("code")) : "";
    if (!data || data.cid !== cid || data.redirect_uri !== form.get("redirect_uri") || usedCodes.has(codeKey))
      return oauthError("invalid_grant", "Invalid or expired authorization code.");
    const verifier = form.get("code_verifier") || "";
    if (verifier.length < 43 || verifier.length > 128 || (await digest(verifier)) !== data.challenge)
      return oauthError("invalid_grant", "Invalid PKCE verifier.");
    usedCodes.set(codeKey, data.exp);
    for (const [key, exp] of usedCodes) if (exp <= Date.now()) usedCodes.delete(key);
    return json(await issueTokens(env, data.account, cid));
  }
  if (grant === "refresh_token") {
    const data = await verify(env, form.get("refresh_token"), "mcp-refresh");
    if (!data || data.cid !== cid) return oauthError("invalid_grant", "Invalid or expired refresh token.");
    return json(await issueTokens(env, data.account, cid));
  }
  return oauthError("unsupported_grant_type", "Unsupported grant type.");
}

async function mcpRoute(req, env) {
  if (req.method !== "POST") return methodDenied("POST");
  const challenge = (error) =>
    `Bearer resource_metadata="${STUDIO}/.well-known/oauth-protected-resource"${error ? `, error="${error}"` : ""}`;
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer "))
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json", "WWW-Authenticate": challenge() },
    });
  const user = await verify(env, auth.slice(7), "mcp-access");
  if (!user)
    return new Response(JSON.stringify({ error: "invalid_token" }), {
      status: 401,
      headers: { "Content-Type": "application/json", "WWW-Authenticate": challenge("invalid_token") },
    });
  const account = await pairedAccount(env, user);
  if (!account) return json({ error: "This account is not linked to a Cota computer." }, 403);
  if (!env.COTA_MACHINE || !env.COTA_REMOTE) return json({ error: "Remote MCP is not configured." }, 503);
  if (!req.headers.get("Content-Type")?.startsWith("application/json"))
    return json({ error: "Send application/json." }, 415);
  let text;
  try {
    text = await readText(req, MCP_LIMIT);
  } catch {
    return json({ error: "Request is too large." }, 413);
  }
  if (!text.trim()) return json({ error: "Empty request." }, 400);
  const exp = Math.min(user.exp, (Math.floor(Date.now() / 60000) + 2) * 60000);
  const ticket = await sign(env, {
    kind: "peer",
    peer: env.COTA_REMOTE.peer,
    account,
    scope: "remote",
    exp,
  });
  try {
    const upstream = await env.COTA_MACHINE.fetch(
      new Request("http://cota.internal/v1/mcp", {
        method: "POST",
        headers: {
          "X-Cota-Ticket": ticket,
          "X-Cota-Transport": "vpc",
          "X-Cota-Length": String(encoder.encode(text).length),
          "Content-Type": "application/json",
        },
        body: text,
        redirect: "manual",
      }),
    );
    if (upstream.status >= 500 || (upstream.status >= 300 && upstream.status < 400))
      return json(
        { jsonrpc: "2.0", id: null, error: { code: -32000, message: "The Cota computer is offline." } },
        503,
      );
    const clean = new Headers();
    const type = upstream.headers.get("Content-Type");
    if (type) clean.set("Content-Type", type);
    clean.set("Cache-Control", "no-store");
    clean.set("Cross-Origin-Resource-Policy", "same-origin");
    return new Response(upstream.body, { status: upstream.status, headers: clean });
  } catch {
    return json(
      { jsonrpc: "2.0", id: null, error: { code: -32000, message: "The Cota computer is offline." } },
      503,
    );
  }
}

async function wellKnown(req, path) {
  if (!path.startsWith("/.well-known/")) return null;
  if (!["GET", "HEAD"].includes(req.method)) return methodDenied("GET");
  if (
    path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource/mcp"
  )
    return json(
      {
        resource: MCP_RESOURCE,
        authorization_servers: [STUDIO],
        scopes_supported: [MCP_SCOPE],
        bearer_methods_supported: ["header"],
      },
      200,
      { "Access-Control-Allow-Origin": "*" },
    );
  if (
    path === "/.well-known/oauth-authorization-server" ||
    path === "/.well-known/oauth-authorization-server/mcp" ||
    path === "/.well-known/openid-configuration"
  )
    return json(
      {
        issuer: STUDIO,
        authorization_endpoint: `${STUDIO}/oauth/authorize`,
        token_endpoint: `${STUDIO}/oauth/token`,
        registration_endpoint: `${STUDIO}/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: [MCP_SCOPE],
      },
      200,
      { "Access-Control-Allow-Origin": "*" },
    );
  return null;
}

async function hostRoute(req, env, operation) {
  const url = new URL(req.url);
  const write = req.method === "POST";
  if (
    !(write ? hostWrites.has(operation) : req.method === "GET" && hostReads.has(operation)) ||
    url.search.length > 8192
  )
    return deny();
  if (
    req.headers.get("X-Cota-Workspace") !== "host" ||
    ((write || req.headers.has("Origin")) && req.headers.get("Origin") !== STUDIO)
  )
    return deny();
  const user = await verify(env, cookie(req, sessionCookie), "studio");
  if (!user) return new Response(null, { status: 401 });
  if (user.account !== req.headers.get("X-Cota-Account")) return deny();
  const account = await pairedAccount(env, user);
  if (!account) return deny();
  const size = Number(req.headers.get("Content-Length"));
  if (write && (!req.body || !Number.isSafeInteger(size) || size <= 0 || size > 160 * 1024 ** 2))
    return Response.json({ error: "Invalid or oversized upload." }, { status: 413 });
  if (operation === "colab-account" && (url.search || size > 4096)) return deny();
  if (operation === "connections" && (url.search || size > 512000)) return deny();
  // Stable for one minute so the connector can cache verification across thumbnail requests.
  const exp = Math.min(user.exp, (Math.floor(Date.now() / 60000) + 2) * 60000);
  const ticket = await sign(env, { kind: "peer", peer: env.COTA_REMOTE.peer, account, scope: "remote", exp });
  const headers = { "X-Cota-Ticket": ticket, "X-Cota-Transport": "vpc", "X-Cota-Length": String(size) };
  if (write) headers["Content-Type"] = "application/octet-stream";
  try {
    const upstream = await env.COTA_MACHINE.fetch(
      new Request(`http://cota.internal/v1/studio/${operation}${url.search}`, {
        method: req.method,
        headers,
        body: req.body,
        duplex: "half",
        redirect: "manual",
      }),
    );
    if (upstream.status >= 500 || (upstream.status >= 300 && upstream.status < 400)) return unavailable();
    const clean = new Headers();
    for (const k of ["Content-Type", "Content-Disposition", "Content-Length"]) {
      const v = upstream.headers.get(k);
      if (v) clean.set(k, v);
    }
    clean.set("Cross-Origin-Resource-Policy", "same-origin");
    clean.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    return new Response(upstream.body, { status: upstream.status, headers: clean });
  } catch {
    return unavailable();
  }
}

// Installation probe. No user session, workspace operation or response body is exposed.
async function checkConnector(req, env) {
  if (
    req.method !== "POST" ||
    !env.COTA_REMOTE ||
    !env.COTA_MACHINE ||
    req.headers.get("X-Cota-Peer") !== env.COTA_REMOTE.peer
  )
    return deny();
  const ticket = await sign(env, {
    kind: "peer",
    peer: env.COTA_REMOTE.peer,
    account: "diagnostic",
    scope: "probe",
    exp: Date.now() + 20000,
  });
  try {
    const result = await env.COTA_MACHINE.fetch(
      new Request("http://cota.internal/v1/check", {
        method: "POST",
        headers: { "X-Cota-Transport": "vpc", "X-Cota-Ticket": ticket, "X-Cota-Length": "5" },
        body: "check",
        redirect: "manual",
      }),
    );
    return new Response(null, { status: result.status === 204 ? 204 : 503 });
  } catch {
    return new Response(null, { status: 503 });
  }
}

async function route(req, env) {
  const { origin, pathname: path, searchParams } = new URL(req.url);
  if (origin === APP) return bridge(req, env, path);
  if (origin !== STUDIO) return deny();
  const discovery = await wellKnown(req, path);
  if (discovery) return discovery;
  if (path === "/oauth/register") return registerClient(req, env);
  if (path === "/oauth/authorize")
    return req.method === "POST" ? authorizePost(req, env) : authorizeGet(req, env, new URL(req.url));
  if (path === "/oauth/token") return tokenRoute(req, env);
  if (path === "/mcp") return mcpRoute(req, env);
  const login = /^\/auth\/(continue|google|github)$/.exec(path);
  if (req.method === "GET" && login) {
    const state = crypto.randomUUID();
    return go(`${APP}/cota-sso/${login[1]}/${state}`, set(stateCookie, state, 600));
  }
  if (path === "/auth/confirm") {
    if (
      req.method !== "POST" ||
      req.headers.get("Origin") !== APP ||
      !req.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded") ||
      Number(req.headers.get("Content-Length")) > 3000
    )
      return deny();
    const data = await verify(env, new URLSearchParams(await req.text()).get("grant"), "transfer");
    if (!data || data.state !== cookie(req, stateCookie)) return deny();
    const session = await sign(env, {
      kind: "studio",
      name: data.name,
      account: data.account,
      exp: Date.now() + 8 * 3600000,
    });
    const returned = await verify(env, cookie(req, returnCookie), "return", 4096);
    const target =
      returned && typeof returned.path === "string" && returned.path.startsWith("/oauth/authorize")
        ? STUDIO + returned.path
        : `${STUDIO}/`;
    const cleared = returned ? [set(returnCookie, "", 0)] : [];
    return go(target, set(stateCookie, "", 0), set(sessionCookie, session, 28800), ...cleared);
  }
  if (path === "/auth/logout") {
    if (req.method !== "POST" || req.headers.get("Origin") !== STUDIO) return deny();
    return go(`${STUDIO}/`, set(sessionCookie, "", 0), set(stateCookie, "", 0));
  }
  if (path === "/api/peer/check") return checkConnector(req, env);
  if (path.startsWith("/api/host/")) return hostRoute(req, env, path.slice("/api/host/".length));
  if (path === "/api/peer/ticket") {
    const peer = req.headers.get("X-Cota-Peer");
    if (
      req.method !== "POST" ||
      req.headers.get("Origin") !== STUDIO ||
      searchParams.size ||
      !peer ||
      !/^[a-zA-Z0-9_-]{32}$/.test(peer)
    )
      return deny();
    const session = await verify(env, cookie(req, sessionCookie), "studio");
    if (!session) return new Response(null, { status: 401 });
    const scope = req.headers.get("X-Cota-Access") ?? "overview";
    if (scope !== "overview" && scope !== "studio") return deny();
    if (scope === "studio" && req.headers.get("X-Cota-Account") !== session.account) return deny();
    // The host sees an account alias scoped to its own random identifier.
    const account = await accountAlias(peer, session.account);
    const exp = Math.min(session.exp, Date.now() + 120000);
    return Response.json({ ticket: await sign(env, { kind: "peer", peer, account, scope, exp }), exp });
  }
  if (path === "/api/peer/verify") {
    if (req.method !== "POST" || searchParams.size || req.headers.has("Origin") || req.headers.has("Cookie"))
      return deny();
    const token = req.headers.get("Authorization");
    if (!token?.startsWith("Bearer ")) return deny();
    const data = await verify(env, token.slice(7), "peer");
    if (!data) return new Response(null, { status: 401 });
    return Response.json({
      account: data.account,
      peer: data.peer,
      scope: data.scope ?? "overview",
      exp: data.exp,
    });
  }
  if (path === "/api/qdivzero") {
    if (
      req.method !== "POST" ||
      searchParams.size ||
      req.headers.get("Origin") !== STUDIO ||
      req.headers.get("X-Cota-Relay") !== "qdivzero"
    )
      return deny();
    if (!(await verify(env, cookie(req, sessionCookie), "studio")))
      return new Response(null, { status: 401 });
    return qdivzero(req);
  }
  if (!["GET", "HEAD"].includes(req.method)) return deny();
  if (path === "/api/health") return Response.json({ ok: true, service: "cota-studio", version: "1.0.0" });
  if (path.startsWith("/api/")) {
    const user = await verify(env, cookie(req, sessionCookie), "studio");
    if (path === "/api/session")
      return Response.json({
        cloud: true,
        authenticated: !!user,
        account: user?.account || "",
        name: user?.name || "",
        ...((await pairedAccount(env, user)) ? { computer: "Mac mini", reset: env.COTA_REMOTE.reset } : {}),
      });
    if (!user) return Response.json({ error: "Sign in with Cometa." }, { status: 401 });
    if (path === "/api/catalog") return catalog(searchParams);
    return new Response(null, { status: 404 });
  }
  return env.ASSETS.fetch(req);
}
export default {
  async fetch(req, env) {
    let response;
    try {
      response = await route(req, env);
    } catch {
      response = new Response("Service temporarily unavailable.", { status: 503 });
    }
    const out = new Response(response.body, response);
    const h = out.headers;
    h.set("Referrer-Policy", new URL(req.url).origin === APP ? "origin" : "same-origin");
    h.set("X-Content-Type-Options", "nosniff");
    h.set("X-Frame-Options", "DENY");
    if (!h.has("Content-Security-Policy"))
      h.set(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' https://*.ts.net:4919 https://api.openai.com https://api.anthropic.com https://generativelanguage.googleapis.com https://api.nan.builders; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      );
    if (!new URL(req.url).pathname.startsWith("/_next/static/")) h.set("Cache-Control", "private, no-store");
    return out;
  },
};
