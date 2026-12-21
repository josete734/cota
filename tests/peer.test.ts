import { afterEach, expect, test, vi } from "vitest";
import { Connection, linkedPeer, normalizePeer, rememberLink, requestedPeer } from "../app/peer";

const host = "computer.example.ts.net";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
test("Only full Tailscale hosts on the private reader port are accepted", () => {
  expect(normalizePeer(" https://Computer.Example.ts.net:4919/ ")).toBe(host);
  for (const name of [
    "",
    `http://${host}`,
    "127.0.0.1",
    "localhost",
    `${host}.invalid`,
    `${host}:443`,
    `${host}/x`,
    `user@${host}`,
    `evil.example/#${host}`,
    "evil.ts.net",
    `${host}?foo`,
  ]) {
    expect(normalizePeer(name)).toBe("");
    expect(() => new Connection(name)).toThrow();
  }
});
test("A link survives the sign-in redirect and saved hosts stay account-specific", () => {
  const stored = new Map();
  vi.stubGlobal("location", { hash: `#peer=${host}` });
  vi.stubGlobal("sessionStorage", {
    setItem: (k: string, v: string) => stored.set(k, v),
    getItem: (k: string) => stored.get(k),
  });
  rememberLink();
  location.hash = "";
  expect(requestedPeer()).toBe(host);
  vi.stubGlobal("localStorage", { getItem: (key: string) => (key === "cota.host.alpha" ? host : null) });
  expect(linkedPeer("alpha")).toBe(host);
  expect(linkedPeer("beta")).toBe("");
});
test("Only a random ID reaches the Worker and only the host receives the short-lived ticket", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const peer = "x".repeat(32);
  const calls: { url: string; options: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    calls.push({ url, options });
    if (url.endsWith("/info")) return Response.json({ peer });
    if (url.startsWith("/api/")) return Response.json({ ticket: "test.grant", exp: Date.now() + 120000 });
    return Response.json({ ok: true });
  });
  const conn = new Connection(host);
  await conn.get("/link", "POST");
  await conn.get("/snapshot?project=1");
  expect(calls).toHaveLength(4);
  expect(calls[1].url).toBe("/api/peer/ticket");
  expect(calls[1].options.headers).toEqual({ "X-Cota-Peer": peer });
  for (const i of [0, 2, 3]) {
    expect(calls[i].options.credentials).toBe("omit");
    expect(calls[i].options.redirect).toBe("error");
    expect(calls[i].options.cache).toBe("no-store");
  }
  expect(calls[2].options.headers).toEqual({ "X-Cota-Ticket": "test.grant" });
  vi.advanceTimersByTime(110000);
  await conn.get("/snapshot");
  expect(calls.filter((c) => c.url === "/api/peer/ticket")).toHaveLength(2);
});
