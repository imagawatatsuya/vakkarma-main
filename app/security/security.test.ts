import { Hono } from "hono";
import { sign } from "hono/jwt";
import { ok } from "neverthrow";
import { afterAll, describe, expect, it, vi } from "vitest";

import { csrf } from "../middlewares/csrfMiddleware";
import { jwtAuthMiddleware } from "../middlewares/jwtCookieMiddleware";
import { requestRateLimit, requestSizeLimit } from "../middlewares/requestLimits";

import { sessionFingerprint } from "./adminSession";

vi.mock("../../src/config/repositories/getPasswordHashRepository", () => ({
  getPasswordHashRepository: async () => ok({ val: "stored-hash" }),
}));
vi.mock("../utils/getIpAddress", () => ({ getIpAddress: () => "192.0.2.1" }));

const secret = "test-session-secret-at-least-32-bytes";
const bindings = { JWT_SECRET_KEY: secret, RATE_LIMIT_SECRET: secret };
vi.stubEnv("JWT_SECRET_KEY", secret);
vi.stubEnv("RATE_LIMIT_SECRET", secret);
afterAll(() => vi.unstubAllEnvs());
describe("request protection", () => {
  it("rejects cross-origin and spoofed admin requests, preserves legacy posting", async () => {
    const app = new Hono();
    app.use("*", csrf());
    app.post("*", c => c.text("ok"));
    expect((await app.request("/admin", { method: "POST", headers: { "user-agent": "2chMate" } })).status).toBe(403);
    expect((await app.request("/admin", { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" } })).status).toBe(403);
    expect((await app.request("/admin", { method: "POST", headers: { origin: "http://localhost" } })).status).toBe(200);
    expect((await app.request("/test/bbs.cgi", { method: "POST" })).status).toBe(200);
    expect((await app.request("/test/bbs.cgi", { method: "POST", headers: { origin: "https://evil.example" } })).status).toBe(403);
  });
  it("uses the configured public origin behind a proxy and rejects invalid configuration", async () => {
    const app = new Hono();
    app.use("*", csrf());
    app.post("*", c => c.text("ok"));
    vi.stubEnv("APP_ORIGIN", "https://board.example");
    const post = (origin: string) => app.request("http://internal/admin", { method: "POST", headers: { origin } });
    expect((await post("https://board.example")).status).toBe(200);
    expect((await post("https://evil.example")).status).toBe(403);
    vi.stubEnv("APP_ORIGIN", "http://board.example");
    expect((await post("http://internal")).status).toBe(403);
    vi.stubEnv("APP_ORIGIN", "");
  });
  it("limits actual streamed bytes even without a length header", async () => {
    const app = new Hono();
    app.use("*", requestSizeLimit(4));
    app.post("/", async c => c.text(await c.req.text()));
    expect((await app.request("/", { method: "POST", body: "1234" })).status).toBe(200);
    expect((await app.request("/", { method: "POST", body: "12345" })).status).toBe(413);
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("12345")); c.close(); } });
    const req = new Request("http://localhost/", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    expect((await app.request(req)).status).toBe(413);
  });
  it("fails closed when rate storage is unavailable and returns 429 when full", async () => {
    const app = new Hono();
    app.use("*", async (c, next) => { c.set("sql", (async () => []) as never); await next(); });
    app.use("*", requestRateLimit());
    app.post("/login/admin", c => c.text("ok"));
    const response = await app.request("/login/admin", { method: "POST" }, bindings);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    vi.stubEnv("RATE_LIMIT_SECRET", "");
    expect((await app.request("/login/admin", { method: "POST" }, {})).status).toBe(503);
    vi.stubEnv("RATE_LIMIT_SECRET", secret);
  });
});

describe("admin session", () => {
  const app = new Hono();
  app.use("*", async (c, next) => { c.set("sql", {} as never); c.set("logger", {} as never); await next(); });
  app.use("/admin/*", jwtAuthMiddleware());
  app.get("/admin/test", c => c.text(c.var.adminCsrf));
  app.post("/admin/test", c => c.text("saved"));
  const csrfToken = "12345678-1234-1234-1234-123456789abc";
  const token = (extra = {}) => sign({
    iss: "vakkarma", aud: "admin", exp: Math.floor(Date.now() / 1000) + 60,
    csrf: csrfToken, session: sessionFingerprint(secret, "stored-hash"), ...extra
  }, secret);
  it("requires a signed, current session and matching CSRF token", async () => {
    const jwt = await token();
    const cookie = "jwt=" + jwt;
    expect((await app.request("/admin/test", { headers: { cookie } }, bindings)).status).toBe(200);
    const post = (csrf: string) => app.request("/admin/test", {
      method: "POST", headers: { cookie, origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ csrf })
    }, bindings);
    expect((await post(csrfToken)).status).toBe(200);
    expect((await post("wrong")).status).toBe(403);
    for (const extra of [{ exp: 1 }, { aud: "other" }, { session: "old-password" }]) {
      const bad = await token(extra);
      expect((await app.request("/admin/test", { headers: { cookie: "jwt=" + bad } }, bindings)).status).toBe(302);
    }
    expect((await app.request("/admin/test", { headers: { cookie: "jwt=invalid" } }, bindings)).status).toBe(302);
  });
});
