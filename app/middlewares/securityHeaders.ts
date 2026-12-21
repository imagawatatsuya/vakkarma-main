import { env } from "hono/adapter";
import { createMiddleware } from "hono/factory";

import { getAppOrigin } from "../security/adminSession";

const policy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";

export const securityHeaders = () => createMiddleware(async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (getAppOrigin(c)?.startsWith("https://")) {
    c.header("Strict-Transport-Security", "max-age=31536000");
  }
  const enforce = env<{ ENFORCE_CSP?: string }>(c).ENFORCE_CSP === "true";
  c.header(enforce ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only", policy);
  if (/^\/(admin|login\/admin)(\/|$)/.test(c.req.path)) {
    c.header("Cache-Control", "no-store");
  }
});
