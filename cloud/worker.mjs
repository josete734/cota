import { catalog } from "./catalog.mjs";
import { qdivzero } from "./qdivzero.mjs";

const APP = "https://app.cometapp.org",
  STUDIO = "https://entrena.cometapp.org";
const stateCookie = "__Host-cota-state",
  sessionCookie = "__Host-cota";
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
async function verify(env, token, kind) {
  try {
    if (!token || token.length > 2048) return;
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
    return go(`${STUDIO}/`, set(stateCookie, "", 0), set(sessionCookie, session, 28800));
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
