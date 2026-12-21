import { Hono } from "hono";
import * as adapter from "hono/adapter";
import { describe, expect, it, vi } from "vitest";

import { readRateLimit } from "../middlewares/readRateLimit";
import { getIpAddress } from "../utils/getIpAddress";

vi.mock("../utils/getIpAddress", () => ({ getIpAddress: vi.fn(() => "192.0.2.1") }));

describe("read rate limit", () => {
  const app = new Hono();
  app.use("*", readRateLimit());
  app.all("*", c => c.text("ok"));

  it("checks reads by IP and returns Retry-After when limited", async () => {
    const limit = vi.fn().mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false });
    const env = { READ_RATE_LIMITER: { limit } };
    expect((await app.request("/", {}, env)).status).toBe(200);
    const response = await app.request("/threads", { method: "HEAD" }, env);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(limit).toHaveBeenCalledWith({ key: "192.0.2.1" });
    expect((await app.request("/", { method: "POST" }, env)).status).toBe(200);
    expect(limit).toHaveBeenCalledTimes(2);
  });

  it("fails closed when the binding fails", async () => {
    const env = { READ_RATE_LIMITER: { limit: async () => { throw new Error("unavailable"); } } };
    expect((await app.request("/", {}, env)).status).toBe(503);
  });

  it("fails closed in workerd without a binding or a valid IP", async () => {
    const runtime = vi.spyOn(adapter, "getRuntimeKey").mockReturnValue("workerd");
    try {
      expect((await app.request("/")).status).toBe(503);
      vi.mocked(getIpAddress).mockReturnValueOnce("");
      const limit = vi.fn().mockResolvedValue({ success: true });
      expect((await app.request("/", {}, { READ_RATE_LIMITER: { limit } })).status).toBe(503);
      expect(limit).not.toHaveBeenCalled();
    } finally {
      runtime.mockRestore();
    }
  });
  it("allows local development without a Worker binding", async () => {
    expect((await app.request("/")).status).toBe(200);
  });
});
