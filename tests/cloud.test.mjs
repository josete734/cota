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
  assert.equal((await health.json()).version, "1.0.0");
  const guest = await request(`${studio}/api/session`);
  assert.match(guest.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(await guest.json(), { cloud: true, authenticated: false, account: "", name: "" });
  const headers = { Cookie: await studioCookie() };
  for (const endpoint of ["projects", "accounts", "image", "export", "backup", "train"]) {
    assert.equal((await request(`${studio}/api/${endpoint}`, { headers })).status, 404);
    assert.equal((await request(`${studio}/api/${endpoint}`, { headers, method: "POST" })).status, 403);
  }
});

const commonsSearch = `${studio}/api/catalog?provider=commons&term=red%20fox&page=`;
function commonsImage(pageid, extra = {}) {
  return {
    ns: 6,
    pageid,
    title: `File:Red fox ${pageid}.jpg`,
    imageinfo: [
      {
        url: "https://upload.wikimedia.org/file.jpg",
        thumburl: "https://thumb.wikimedia.org/small.jpg",
        sha1: "abc",
        mime: "image/jpeg",
        width: 900,
        height: 600,
        size: 34567,
        extmetadata: {
          License: { value: "cc0" },
          LicenseShortName: { value: "CC0" },
          LicenseUrl: { value: "https://creativecommons.org/publicdomain/zero/1.0/" },
          ...extra,
        },
      },
    ],
  };
}

test("Commons prefers Openverse and verifies the returned file on Wikimedia", async () => {
  const headers = { Cookie: await studioCookie() };
  const entry = { license: "cc0", foreign_landing_url: "https://commons.wikimedia.org/?curid=12" };
  const outbound = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({
        page_count: 2,
        results: [
          entry,
          { ...entry, license: "by" },
          { ...entry, mature: true, foreign_landing_url: "https://commons.wikimedia.org/?curid=9" },
        ],
      }),
    )
    .mockResolvedValueOnce(Response.json({ query: { pages: [commonsImage(12)] } }));
  const result = await (await request(`${commonsSearch}1`, { headers })).json();
  assert.equal(result.mode, undefined);
  assert.equal(result.more, true);
  assert.deepEqual(
    result.items.map((item) => item.id),
    [12],
  );
  const [discovery, metadata] = outbound.mock.calls.map(([url]) => new URL(url));
  assert.equal(discovery.hostname, "api.openverse.org");
  assert.equal(discovery.searchParams.get("mature"), "false");
  assert.equal(metadata.hostname, "commons.wikimedia.org");
  assert.equal(metadata.searchParams.get("pageids"), "12");
});

test("Commons fallback filters filenames and rechecks licenses, restrictions and revisions", async () => {
  const headers = { Cookie: await studioCookie() };
  const members = [1, 2, 3, 4, 5, 5].map((pageid) => ({
    ns: 6,
    pageid,
    title: `File:Red fox ${pageid}.JPG`,
  }));
  for (const title of [
    "File:Other.jpg",
    "File:Red fox.pdf",
    "File:Red fox iNaturalist.jpg",
    "File:Red fox NSFW.jpg",
  ])
    members.push({ ns: 6, pageid: 6, title });
  const badHost = commonsImage(5);
  badHost.imageinfo[0].url = "https://invalid.test/image.jpg";
  const pages = [
    commonsImage(1),
    commonsImage(2, { License: { value: "by" } }),
    commonsImage(3, { Restrictions: { value: "Restricted" } }),
    commonsImage(4, { Categories: { value: "Nudity|Example" } }),
    badHost,
    commonsImage(99),
  ];
  const outbound = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ query: { categorymembers: members } }))
    .mockResolvedValueOnce(Response.json({ query: { pages } }))
    .mockResolvedValueOnce(Response.json({ query: { pages: [commonsImage(1)] } }));
  const result = await (await request(`${commonsSearch}1`, { headers })).json();
  assert.equal(result.mode, "prefix");
  assert.deepEqual(
    result.items.map((item) => [item.id, item.license, item.revision]),
    [[1, "CC0-1.0", "abc"]],
  );
  const [, fallback, verify] = outbound.mock.calls.map(([url]) => new URL(url));
  assert.equal(fallback.hostname, "commons.wikimedia.org");
  assert.equal(fallback.searchParams.get("cmtitle"), "Category:CC-Zero");
  assert.equal(fallback.searchParams.get("cmstartsortkeyprefix"), "red fox");
  assert.equal(verify.searchParams.get("pageids"), "1|2|3|4|5");
  assert.equal(
    (await request(`${studio}/api/catalog?provider=commons&id=1&revision=changed`, { headers })).status,
    400,
  );
  assert.equal(outbound.mock.calls.length, 4);
});

test("Commons distinguishes an empty prefix search from an upstream failure", async () => {
  const headers = { Cookie: await studioCookie() };
  vi.spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(new Error("Timeout"))
    .mockResolvedValueOnce(Response.json({ query: { categorymembers: [] } }))
    .mockResolvedValueOnce(Response.json({ error: { code: "maxlag" } }));
  assert.deepEqual(await (await request(`${commonsSearch}1`, { headers })).json(), {
    items: [],
    more: false,
    mode: "prefix",
  });
  assert.equal((await request(`${commonsSearch}1&mode=prefix`, { headers })).status, 503);
});

test("Commons respects Retry-After and keeps prefix pagination stable after recovery", async () => {
  const headers = { Cookie: await studioCookie() };
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const members = Array.from({ length: 17 }, (_, index) => ({
    ns: 6,
    pageid: index + 1,
    title: `File:Red fox ${index + 1}.jpg`,
  }));
  let calls = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    const { hostname, searchParams } = new URL(url);
    if (hostname === "api.openverse.org") {
      calls++;
      if (calls === 1) return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
      return Response.json({ page_count: 0, results: [] });
    }
    if (searchParams.get("list") === "categorymembers")
      return Response.json({ query: { categorymembers: members } });
    return Response.json({
      query: {
        pages: searchParams
          .get("pageids")
          .split("|")
          .map((id) => commonsImage(Number(id))),
      },
    });
  });
  const search = async (page) => (await request(commonsSearch + page, { headers })).json();
  const first = await search("1");
  assert.equal(first.items.length, 16);
  assert.equal(first.more, true);
  clock.mockReturnValue(now + 90000);
  assert.equal((await search("1")).mode, "prefix");
  clock.mockReturnValue(now + 121000);
  const second = await search("2&mode=prefix");
  assert.deepEqual(
    second.items.map((item) => item.id),
    [17],
  );
  assert.equal(second.more, false);
  assert.equal(calls, 1);
  assert.equal((await search("1")).mode, undefined);
  assert.equal(calls, 2);
});

test("Linked hosts receive an expiring account alias for just that peer", async () => {
  const Cookie = await studioCookie();
  const issue = (id, cookie = Cookie, origin = studio) =>
    request(`${studio}/api/peer/ticket`, {
      method: "POST",
      headers: { Origin: origin, Cookie: cookie, "X-Cota-Peer": id },
    });
  const check = (ticket, extra = {}) =>
    request(`${studio}/api/peer/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ticket}`, ...extra },
    });
  const peer = "x".repeat(32);
  assert.equal((await issue("localhost")).status, 403);
  assert.equal((await issue(peer, "")).status, 401);
  assert.equal((await issue(peer, Cookie, "https://other.invalid")).status, 403);
  const grant = await issue(peer);
  assert.equal(grant.status, 200);
  assert.match(grant.headers.get("Cache-Control"), /no-store/);
  const { ticket, exp } = await grant.json();
  assert(exp > Date.now() && exp <= Date.now() + 120000);
  assert.equal((await check(ticket, { Origin: studio })).status, 403);
  assert.equal((await check(`${ticket}x`)).status, 401);
  assert.equal((await check(Cookie.split("=")[1])).status, 401);
  const id = await (await check(ticket)).json();
  assert.equal(id.peer, peer);
  assert.equal(id.account.length, 43);
  const second = await (await issue("b".repeat(32))).json();
  assert.notEqual((await (await check(second.ticket)).json()).account, id.account);
  const cookieAlias = await request(`${studio}/api/session`, {
    headers: { Cookie: `__Host-cota=${ticket}` },
  });
  assert.equal((await cookieAlias.json()).authenticated, false);
  vi.spyOn(Date, "now").mockReturnValue(exp + 1);
  assert.equal((await check(ticket)).status, 401);
});

test("Studio tickets require a matching active account and carry a separate signed scope", async () => {
  const Cookie = await studioCookie();
  const { account } = await (await request(`${studio}/api/session`, { headers: { Cookie } })).json();
  const issue = (scope, expected) =>
    request(`${studio}/api/peer/ticket`, {
      method: "POST",
      headers: {
        Cookie,
        Origin: studio,
        "X-Cota-Peer": "p".repeat(32),
        "X-Cota-Account": expected,
        "X-Cota-Access": scope,
      },
    });
  assert.equal((await issue("studio", "other-account")).status, 403);
  assert.equal((await issue("admin", account)).status, 403);
  const check = async (scope) => {
    const { ticket } = await (await issue(scope, account)).json();
    const response = await request(`${studio}/api/peer/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ticket}` },
    });
    return response.json();
  };
  const edit = await check("studio"),
    view = await check("overview");
  assert.equal(edit.scope, "studio");
  assert.equal(view.scope, "overview");
  assert.equal(edit.account, view.account);
  assert.notEqual(edit.account, account);
});

test("Only the linked Cometa account can use the computer, with fresh scoped credentials", async () => {
  const Cookie = await studioCookie();
  const { account } = await (await request(`${studio}/api/session`, { headers: { Cookie } })).json();
  const peer = "v".repeat(32);
  const hash = (value) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const alias = Buffer.from(await hash(`peer-v1/${peer}/${account}`)).toString("base64url");
  const owner = Buffer.from(await hash(alias)).toString("hex");
  const headers = { Cookie, Origin: studio, "X-Cota-Account": account, "X-Cota-Workspace": "host" };
  const received = [];
  const remote = {
    ...env,
    COTA_REMOTE: { peer, owner, reset: "once" },
    COTA_MACHINE: {
      fetch: async (r) => {
        const token = r.headers.get("X-Cota-Ticket");
        const checked = await request(`${studio}/api/peer/verify`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
        received.push({ r, scope: await checked.json(), body: await r.text() });
        return r.url.endsWith("/check")
          ? new Response(null, { status: 204 })
          : Response.json(
              { ok: true },
              { headers: { "Set-Cookie": "no", "Content-Disposition": "attachment; filename=test.zip" } },
            );
      },
    },
  };
  const call = (path, init = {}, bindings = remote) =>
    worker.fetch(new Request(`${studio}/api/${path}`, { headers, ...init }), bindings);
  assert.equal((await (await call("session")).json()).computer, "Mac mini");
  vi.spyOn(env.COMETA, "fetch").mockResolvedValueOnce(
    Response.json({
      authenticated: true,
      user: { id: "another-user", name: "Other" },
      providers: ["google"],
    }),
  );
  const secondCookie = await studioCookie();
  const second = await (await call("session", { headers: { Cookie: secondCookie } })).json();
  assert.ok(second.authenticated);
  assert.notEqual(second.account, account);
  assert.equal(second.computer, undefined);
  assert.equal(second.reset, undefined);
  assert.equal((await (await call("session")).json()).reset, "once");
  const secondHeaders = { ...headers, Cookie: secondCookie, "X-Cota-Account": second.account };
  assert.equal((await call("host/projects", { headers: secondHeaders })).status, 403);
  assert.equal((await call("host/provider-usage", { headers: secondHeaders })).status, 403);
  const foreign = { ...remote, COTA_REMOTE: { peer, owner: "0".repeat(64) } };
  assert.equal((await (await call("session", {}, foreign)).json()).computer, undefined);
  assert.equal((await call("host/projects", {}, foreign)).status, 403);
  assert.equal((await call("host/projects", { headers: { ...headers, Cookie: "" } })).status, 401);
  assert.equal(
    (await call("host/projects", { headers: { ...headers, "X-Cota-Account": "other" } })).status,
    403,
  );
  assert.equal((await call("host/lan")).status, 403);
  assert.equal(
    (
      await call("host/project", {
        method: "POST",
        body: "{}",
        headers: { ...headers, Origin: "https://other.invalid" },
      })
    ).status,
    403,
  );
  assert.equal(received.length, 0);
  const response = await call("host/upload?project=1", {
    method: "POST",
    body: "img",
    headers: { ...headers, Authorization: "not-forwarded", "Content-Length": "3" },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Set-Cookie"), null);
  assert.ok(response.headers.get("Content-Disposition"));
  const { r, body, scope } = received[0];
  assert.equal(scope.account, alias);
  assert.equal(scope.scope, "remote");
  assert.equal(new URL(r.url).host, "cota.internal");
  for (const name of ["Cookie", "Authorization", "Origin", "X-Cota-Account"])
    assert.equal(r.headers.has(name), false);
  assert.equal(body, "img");
  assert.equal((await call("peer/check", { method: "POST", headers: { "X-Cota-Peer": peer } })).status, 204);
  assert.equal(received.at(-1).scope.scope, "probe");
  const change = { method: "POST", headers: { ...headers, "Content-Length": "2" }, body: "{}" };
  assert.equal((await call("host/colab-account", change, foreign)).status, 403);
  assert.equal((await call("host/colab-account?code=bad", change)).status, 403);
  assert.equal((await call("host/colab-account", change)).status, 200);
  assert.equal((await call("host/connections", change, foreign)).status, 403);
  assert.equal((await call("host/connections?data=x", change)).status, 403);
  assert.equal(
    (
      await call("host/connections", {
        ...change,
        headers: { ...change.headers, Origin: "https://other.invalid" },
      })
    ).status,
    403,
  );
  assert.equal((await call("host/connections")).status, 200);
  assert.equal((await call("host/connections", change)).status, 200);
  assert.equal(received.at(-1).scope.scope, "remote");
  assert.equal(
    (
      await call(
        "host/projects",
        {},
        {
          ...remote,
          COTA_MACHINE: {
            fetch: () => {
              throw new Error("offline");
            },
          },
        },
      )
    ).status,
    503,
  );
});

test("Remote MCP publishes OAuth discovery, registers clients and relays authenticated JSON-RPC", async () => {
  const Cookie = await studioCookie();
  const { account } = await (await request(`${studio}/api/session`, { headers: { Cookie } })).json();
  const peer = "m".repeat(32);
  const hash = (value) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const alias = Buffer.from(await hash(`peer-v1/${peer}/${account}`)).toString("base64url");
  const owner = Buffer.from(await hash(alias)).toString("hex");
  const received = [];
  const remote = {
    ...env,
    COTA_REMOTE: { peer, owner },
    COTA_MACHINE: {
      fetch: async (r) => {
        const token = r.headers.get("X-Cota-Ticket");
        const checked = await request(`${studio}/api/peer/verify`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
        received.push({
          url: r.url,
          headers: [...r.headers.keys()],
          scope: await checked.json(),
          body: await r.text(),
        });
        return Response.json({ jsonrpc: "2.0", id: 1, result: { serverInfo: { name: "cota" } } });
      },
    },
  };
  const call = (url, init = {}, bindings = remote) => worker.fetch(new Request(url, init), bindings);
  const discovery = await call(`${studio}/.well-known/oauth-protected-resource`);
  assert.equal(discovery.status, 200);
  assert.equal((await discovery.json()).resource, `${studio}/mcp`);
  const metadata = await (await call(`${studio}/.well-known/oauth-authorization-server`)).json();
  assert.equal(metadata.authorization_endpoint, `${studio}/oauth/authorize`);
  assert.equal(metadata.registration_endpoint, `${studio}/oauth/register`);
  assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  const missing = await call(`${studio}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(missing.status, 401);
  assert.match(
    missing.headers.get("www-authenticate"),
    /resource_metadata="https:\/\/entrena\.cometapp\.org\/\.well-known\/oauth-protected-resource"/,
  );
  const redirect = "https://client.example/oauth/callback";
  const registered = await call(`${studio}/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Gemini Test",
      redirect_uris: [redirect],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  assert.equal(registered.status, 201);
  const client = await registered.json();
  assert.equal(client.redirect_uris[0], redirect);
  assert.equal(client.token_endpoint_auth_method, "none");
  const verifier = "v".repeat(43);
  const challenge = Buffer.from(await hash(verifier)).toString("base64url");
  const authorize = new URL(`${studio}/oauth/authorize`);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "cota",
    state: "state-1",
  }).toString();
  const first = await call(authorize.href);
  assert.equal(first.status, 303);
  assert.equal(first.headers.get("Location"), `${studio}/auth/continue`);
  const saved = first.headers.getSetCookie().find((c) => c.startsWith("__Host-cota-return="));
  assert.ok(saved);
  const loginStart = await call(`${studio}/auth/continue`);
  const state = loginStart.headers.get("set-cookie").split(";")[0];
  const page = await call(loginStart.headers.get("location"), {
    headers: { Cookie: "cometa_session=synthetic" },
  });
  const grant = (await page.text()).match(/name="grant" value="([^"]+)"/)[1];
  const confirmed = await call(`${studio}/auth/confirm`, {
    method: "POST",
    headers: { Origin: app, Cookie: `${state}; ${saved.split(";")[0]}` },
    body: new URLSearchParams({ grant }),
  });
  assert.equal(confirmed.status, 303);
  assert.equal(confirmed.headers.get("Location"), authorize.href);
  assert.ok(confirmed.headers.getSetCookie().some((c) => c.startsWith("__Host-cota-return=;")));
  const freshCookie = confirmed.headers.getSetCookie()[1].split(";")[0];
  const consentPage = await call(authorize.href, { headers: { Cookie: freshCookie } });
  assert.equal(consentPage.status, 200);
  const consent = (await consentPage.text()).match(/name="consent" value="([^"]+)"/)[1];
  assert.equal((await call(`${studio}/oauth/authorize`, { method: "POST", body: "consent=x" })).status, 403);
  const approved = await call(`${studio}/oauth/authorize`, {
    method: "POST",
    headers: {
      Origin: studio,
      Cookie: freshCookie,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ consent, decision: "allow" }),
  });
  assert.equal(approved.status, 303);
  const callback = new URL(approved.headers.get("Location"));
  assert.equal(callback.origin + callback.pathname, redirect);
  assert.equal(callback.searchParams.get("state"), "state-1");
  assert.equal(callback.searchParams.get("iss"), studio);
  const code = callback.searchParams.get("code");
  const tokenRequest = (fields) =>
    call(`${studio}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });
  assert.equal(
    (
      await tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        code_verifier: "x".repeat(43),
        client_id: client.client_id,
      })
    ).status,
    400,
  );
  const tokens = await (
    await tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirect,
      code_verifier: verifier,
      client_id: client.client_id,
    })
  ).json();
  assert.equal(tokens.token_type, "Bearer");
  assert.equal(tokens.scope, "cota");
  assert.ok(tokens.refresh_token);
  assert.equal(
    (
      await tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        code_verifier: verifier,
        client_id: client.client_id,
      })
    ).status,
    400,
  );
  const rpc = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25" },
  });
  const rpcResponse = await call(`${studio}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.access_token}` },
    body: rpc,
  });
  assert.equal(rpcResponse.status, 200);
  assert.equal((await rpcResponse.json()).result.serverInfo.name, "cota");
  assert.equal(received.length, 1);
  assert.equal(received[0].url, "http://cota.internal/v1/mcp");
  assert.equal(received[0].scope.account, alias);
  assert.equal(received[0].scope.scope, "remote");
  assert.equal(received[0].body, rpc);
  for (const name of ["authorization", "cookie", "origin"])
    assert.equal(received[0].headers.includes(name), false);
  const refreshed = await (
    await tokenRequest({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
    })
  ).json();
  assert.notEqual(refreshed.access_token, tokens.access_token);
  assert.equal((await call(`${studio}/mcp`)).status, 405);
});
