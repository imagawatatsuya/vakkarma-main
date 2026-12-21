import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "hono/adapter";

import type { Context } from "hono";

export const getSessionSecret = (c: Context): string | undefined => {
  const secret = env<{ JWT_SECRET_KEY?: string }>(c).JWT_SECRET_KEY;
  return secret && new TextEncoder().encode(secret).length >= 32 ? secret : undefined;
};

export const sessionFingerprint = (secret: string, passwordHash: string): string =>
  createHmac("sha256", secret).update("admin-session-v1\0").update(passwordHash).digest("hex");

export const equalToken = (a: unknown, b: unknown): boolean => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

export const getAppOrigin = (c: Context): string | undefined => {
  const configured = env<{ APP_ORIGIN?: string }>(c).APP_ORIGIN;
  if (!configured) return new URL(c.req.url).origin;
  try {
    const url = new URL(configured);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
        url.username || url.password || configured.replace(/\/$/, "") !== url.origin) return undefined;
    return url.origin;
  } catch { return undefined; }
};

export const isSameOrigin = (c: Context): boolean => {
  const origin = getAppOrigin(c);
  return !!origin && c.req.header("origin") === origin;
};

export const isSafeMethod = (method: string): boolean =>
  ["GET", "HEAD", "OPTIONS"].includes(method);
