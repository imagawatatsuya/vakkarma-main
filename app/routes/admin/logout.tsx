import { deleteCookie } from "hono/cookie";
import { createRoute } from "honox/factory";

// The admin middleware verifies the session and CSRF token.
// eslint-disable-next-line @typescript-eslint/naming-convention
export const POST = createRoute(async c => {
  deleteCookie(c, "jwt", { path: "/admin", secure: true, httpOnly: true, sameSite: "Strict" });
  return c.redirect("/login/admin", 303);
});
