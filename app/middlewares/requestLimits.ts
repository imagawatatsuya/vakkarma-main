import { createHmac, randomInt } from "node:crypto";

import { env } from "hono/adapter";
import { createMiddleware } from "hono/factory";

import { getIpAddress } from "../utils/getIpAddress";

export const requestSizeLimit = (maxBytes = 65536) => createMiddleware(async (c, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(c.req.method) || !c.req.raw.body) return next();
  const length = c.req.header("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxBytes)) return c.text("Payload Too Large", 413);
  const reader = c.req.raw.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel().catch(() => {});
      return c.text("Payload Too Large", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  c.req.raw = new Request(c.req.raw, { body: bytes });
  await next();
});

export const requestRateLimit = () => createMiddleware(async (c, next) => {
  if (c.req.method !== "POST") return next();
  const scope = c.req.path === "/login/admin" ? "login" :
    c.req.path.startsWith("/admin") ? "admin" : "post";
  const limit = scope === "login" ? 5 : scope === "admin" ? 30 : 20;
  const secret = env<{ RATE_LIMIT_SECRET?: string }>(c).RATE_LIMIT_SECRET;
  const ip = getIpAddress(c);
  if (!secret || new TextEncoder().encode(secret).length < 32 || !ip || !c.var.sql) {
    return c.text("Service Unavailable", 503);
  }
  const key = createHmac("sha256", secret).update(scope + "\0" + ip).digest("hex");
  try {
    const rows = await c.var.sql<{ attempts: number }[]>`
      INSERT INTO app_security.rate_limits AS buckets (bucket_key, window_id, attempts, expires_at)
      VALUES (${key}, floor(extract(epoch from now()) / 60)::bigint, 1, now() + interval '2 minutes')
      ON CONFLICT (bucket_key, window_id) DO UPDATE
      SET attempts = buckets.attempts + 1
      WHERE buckets.attempts < ${limit}
      RETURNING attempts
    `;
    if (randomInt(100) === 0) {
      try {
        await c.var.sql`DELETE FROM app_security.rate_limits WHERE (bucket_key, window_id) IN (
          SELECT bucket_key, window_id FROM app_security.rate_limits WHERE expires_at < now()
          ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED
        )`;
      } catch { /* Cleanup is best effort. */ }
    }
    if (rows.length === 0) {
      c.header("Retry-After", "60");
      return c.text("Too Many Requests", 429);
    }
  } catch {
    return c.text("Service Unavailable", 503);
  }
  await next();
});
