import assert from "node:assert/strict";
import { test } from "node:test";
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
        user: ok ? { id: "fake", name: "Ejemplo é" } : null,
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
  assert.equal(profile.name, "Ejemplo é");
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
