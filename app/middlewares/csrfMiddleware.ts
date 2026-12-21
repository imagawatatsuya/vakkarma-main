import { createMiddleware } from "hono/factory";

import { isSafeMethod, isSameOrigin } from "../security/adminSession";

export const csrf = () => createMiddleware(async (c, next) => {
  if (isSafeMethod(c.req.method)) return next();
  // The legacy posting endpoint has no cookie-based privileges.
  const legacyPost = c.req.method === "POST" && c.req.path === "/test/bbs.cgi";
  if (!isSameOrigin(c) && !(legacyPost && !c.req.header("origin"))) {
    return c.text("Forbidden", 403);
  }
  await next();
});
