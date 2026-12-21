import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
});

import worker from "../cloud/worker.mjs";

const app = "https://app.cometapp.org",
  studio = "https://entrena.cometapp.org";
const env = {
  COTA_SESSION_KEY: crypto.randomUUID() + crypto.randomUUID(),
  COMETA: {
    fetch: async (req) => {
      assert.equal(req.url, `${app}/api/session`);
      const ok = req.headers.get("Cookie") === "cometa_session=synthetic";
      return Response.json({
        authenticated: ok,
        user: ok ? { id: "fake", name: "Sample é" } : null,
        providers: ["google", "github"],
      });
    },
  },
};
const request = (url, options = {}) => worker.fetch(new Request(url, options), env);
test("The browser can call NaN directly without a generic inference proxy", async () => {
  const csp = (await request(`${studio}/api/session`)).headers.get("content-security-policy");
  assert.match(csp, /connect-src [^;]*https:\/\/api\.nan\.builders;/);
  assert.equal((await request(`${studio}/api/predict`, { method: "POST" })).status, 403);
});
test("The bridge is scoped to the Cota prefix and requires a Cometa account", async () => {
  assert.equal((await request(`${app}/api/session`)).status, 403);
  assert.equal((await request(`${studio}/api/catalog`)).status, 401);
  assert.equal((await request("https://example.org/api/session")).status, 403);
  for (const provider of ["google", "github"]) {
    const first = await request(`${studio}/auth/${provider}`);
    const next = await request(first.headers.get("Location"));
    const url = new URL(next.headers.get("Location"));
    assert.equal(url.origin, app);
    assert.equal(url.pathname, `/auth/${provider}`);
    assert.match(url.searchParams.get("next"), /^\/cota-sso\/return\//);
  }
});
test("The short-lived handoff requires same-browser state and the Cometa origin", async () => {
  const first = await request(`${studio}/auth/continue`);
  const state = first.headers.get("set-cookie").split(";")[0];
  const page = await request(first.headers.get("location"), {
    headers: { Cookie: "cometa_session=synthetic; unrelated=other" },
  });
  const grant = (await page.text()).match(/name="grant" value="([^"]+)"/)[1];
  const post = (Origin, Cookie, token) =>
    request(`${studio}/auth/confirm`, {
      method: "POST",
      body: new URLSearchParams({ grant: token }),
      headers: { Origin, Cookie },
    });
  assert.equal((await post(app, "", grant)).status, 403);
  assert.equal((await post(studio, state, grant)).status, 403);
  assert.equal((await post(app, state, "invalid")).status, 403);
  const result = await post(app, state, grant);
  assert.equal(result.status, 303);
  const cookies = result.headers.getSetCookie();
  assert.match(cookies[1], /Secure; HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(cookies[1], /Domain=|synthetic/);
  const Cookie = cookies[1].split(";")[0];
  const profile = await (await request(`${studio}/api/session`, { headers: { Cookie } })).json();
  assert.equal(profile.name, "Sample é");
  assert.equal(profile.authenticated, true);
  assert.equal(
    (await (await request(`${studio}/api/session`, { headers: { Cookie: `${Cookie}extra` } })).json())
      .authenticated,
    false,
  );
  assert.equal(
    (await (await request(`${studio}/api/session`, { headers: { Cookie: `__Host-cota=${grant}` } })).json())
      .authenticated,
    false,
  );
});

async function studioCookie() {
  const start = await request(`${studio}/auth/continue`);
  const page = await request(start.headers.get("location"), {
    headers: { Cookie: "cometa_session=synthetic" },
  });
  const grant = (await page.text()).match(/name="grant" value="([^"]+)"/)[1];
  const result = await request(`${studio}/auth/confirm`, {
    method: "POST",
    headers: { Origin: app, Cookie: start.headers.get("set-cookie").split(";")[0] },
    body: new URLSearchParams({ grant }),
  });
  return result.headers.getSetCookie()[1].split(";")[0];
}
const sample = { model: "unlimited:qwen/qwen-3.8-27b", labels: ["Bird"], image: "/9j/2Q==" };
function relay(Cookie, payload = sample, headers = {}) {
  return request(`${studio}/api/qdivzero`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: studio,
      Cookie,
      "X-Cota-Relay": "qdivzero",
      Authorization: "Bearer synthetic",
      ...headers,
    },
    body: JSON.stringify(payload),
  });
}
test("QDivZero requires an authenticated same-origin opt-in and accepts a bounded image task only", async () => {
  const outbound = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response(null, { status: 500 }));
  const cookie = await studioCookie();
  assert.equal((await request(`${studio}/api/qdivzero`)).status, 403);
  assert.equal((await relay("")).status, 401);
  assert.equal((await relay(cookie, sample, { Origin: app })).status, 403);
  assert.equal((await relay(cookie, sample, { "X-Cota-Relay": "" })).status, 403);
  assert.equal((await relay(cookie, sample, { Authorization: "" })).status, 400);
  assert.equal((await relay(cookie, sample, { "Content-Type": "text/plain" })).status, 400);
  for (const patch of [
    { url: "https://invalid.test" },
    { messages: [] },
    { model: "../bad" },
    { labels: [] },
    { labels: [""] },
    { image: "not-jpeg" },
  ]) {
    assert.equal((await relay(cookie, { ...sample, ...patch })).status, 400);
  }
  assert.equal((await relay(cookie, sample, { "Content-Length": String(8 * 1024 ** 2 + 1) })).status, 413);
  assert.equal((await relay(cookie, { ...sample, image: `/9j/${"a".repeat(8 * 1024 ** 2)}` })).status, 413);
  assert.equal(outbound.mock.calls.length, 0);
});
test("QDivZero receives the selected model, image and inference key without Cometa cookies", async () => {
  const cookie = await studioCookie();
  const box = { label: "Bird", box_2d: [200, 100, 600, 400] };
  const outbound = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json(
      {
        private: "sensitive",
        choices: [
          { message: { content: JSON.stringify([{ ...box, comment: "hidden" }]), reasoning: "hidden" } },
        ],
      },
      { headers: { "Set-Cookie": "leak=1" } },
    ),
  );
  const result = await relay(cookie);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { boxes: [box] });
  assert.equal(result.headers.get("set-cookie"), null);
  assert.match(result.headers.get("cache-control"), /no-store/);
  assert.equal(outbound.mock.calls.length, 1);
  const [url, init] = outbound.mock.calls[0];
  assert.equal(url, "https://api.qdiv0.com/v1/chat/completions");
  assert.equal(init.redirect, "manual");
  assert.equal(init.cache, "no-store");
  assert.equal(init.headers.Authorization, "Bearer synthetic");
  assert.deepEqual([...new Headers(init.headers).keys()], ["authorization", "content-type", "user-agent"]);
  const body = JSON.parse(init.body);
  assert.equal(body.model, sample.model);
  assert.match(body.messages[0].content[0].text, /Bird/);
  assert.equal(body.messages[0].content[1].image_url.url, `data:image/jpeg;base64,${sample.image}`);
  assert.doesNotMatch(init.body, /synthetic|__Host-cota/);
});
test("Provider errors, unknown labels, invalid boxes and incomplete replies never reach the browser", async () => {
  const cookie = await studioCookie();
  const replies = [
    new Response("sensitive", { status: 401 }),
    new Response("sensitive", { status: 429 }),
    new Response("sensitive", { status: 302, headers: { location: "https://invalid.test" } }),
    new Response("invalid"),
    Response.json({ choices: [{ finish_reason: "length", message: { content: "[]" } }] }),
    ...[
      { label: "hidden", box_2d: [0, 0, 20, 20] },
      { label: "Bird", box_2d: [0, 0, 1001, 20] },
    ].map((box) => Response.json({ choices: [{ message: { content: JSON.stringify([box]) } }] })),
  ];
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => replies.shift());
  for (const status of [403, 429, 502, 502, 502, 502, 502]) {
    const response = await relay(cookie);
    assert.equal(response.status, status);
    assert.equal(await response.text(), "");
  }
});

test("Only a same-origin form can sign out of Cota, and it clears both host cookies", async () => {
  const url = `${studio}/auth/logout`;
  assert.equal((await request(url)).status, 403);
  assert.equal((await request(url, { method: "POST", headers: { Origin: app } })).status, 403);
  const out = await request(url, { method: "POST", headers: { Origin: studio } });
  assert.equal(out.status, 303);
  assert.equal(out.headers.get("Location"), `${studio}/`);
  assert.equal(out.headers.getSetCookie().length, 2);
  for (const header of out.headers.getSetCookie()) {
    assert.match(header, /^__Host-cota(-state)?=; Path=\/; Max-Age=0; Secure; HttpOnly; SameSite=Lax$/);
  }
});

test("The public website does not expose host accounts, local projects or host actions", async () => {
  const health = await request(`${studio}/api/health`);
  assert.equal((await health.json()).version, "0.7.0");
  const guest = await request(`${studio}/api/session`);
  assert.match(guest.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(await guest.json(), { cloud: true, authenticated: false, account: "", name: "" });
  const headers = { Cookie: await studioCookie() };
  for (const endpoint of ["projects", "accounts", "image", "export", "backup", "train"]) {
    assert.equal((await request(`${studio}/api/${endpoint}`, { headers })).status, 404);
    assert.equal((await request(`${studio}/api/${endpoint}`, { headers, method: "POST" })).status, 403);
  }
});
