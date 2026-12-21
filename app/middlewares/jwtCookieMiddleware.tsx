import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { verify } from "hono/jwt";

import { getPasswordHashRepository } from "../../src/config/repositories/getPasswordHashRepository";
import { equalToken, getSessionSecret, isSafeMethod, isSameOrigin, sessionFingerprint } from "../security/adminSession";

declare module "hono" {
  interface ContextVariableMap {
    adminCsrf: string;
  }
}

export const jwtAuthMiddleware = () => createMiddleware(async (c, next) => {
  const secret = getSessionSecret(c);
  const token = getCookie(c, "jwt");
  if (!secret || !token || !c.var.sql) return c.redirect("/login/admin", 302);
  let payload;
  try {
    payload = await verify(token, secret, { alg: "HS256", iss: "vakkarma", aud: "admin" });
  } catch {
    return c.redirect("/login/admin", 302);
  }
  if (typeof payload.exp !== "number" || typeof payload.csrf !== "string" ||
      !/^[0-9a-f-]{36}$/.test(payload.csrf)) return c.redirect("/login/admin", 302);
  const hash = await getPasswordHashRepository({ sql: c.var.sql, logger: c.var.logger });
  if (hash.isErr() || !equalToken(payload.session, sessionFingerprint(secret, hash.value.val))) {
    return c.redirect("/login/admin", 302);
  }
  if (!isSafeMethod(c.req.method)) {
    if (!isSameOrigin(c)) return c.text("Forbidden", 403);
    const body = await c.req.parseBody();
    if (!equalToken(body.csrf, payload.csrf)) return c.text("Forbidden", 403);
  }
  c.set("adminCsrf", payload.csrf);
  await next();
});
