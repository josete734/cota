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
    const account = encode(
      await crypto.subtle.digest("SHA-256", encoder.encode(`peer-v1/${peer}/${session.account}`)),
    );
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
  if (path === "/api/health") return Response.json({ ok: true, service: "cota-studio", version: "0.9.3" });
  if (path.startsWith("/api/")) {
    const user = await verify(env, cookie(req, sessionCookie), "studio");
    if (path === "/api/session")
      return Response.json({
        cloud: true,
        authenticated: !!user,
        account: user?.account || "",
        name: user?.name || "",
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
