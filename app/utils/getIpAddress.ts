import { isIP } from "node:net";

import { env, getRuntimeKey } from "hono/adapter";

import { getConnInfowithRuntimeSwitch } from "./getConnInfoRuntimeSwitch";

import type { Context } from "hono";

export const getIpAddress = (c: Context): string => {
  if (getRuntimeKey() === "workerd") {
    // Cloudflare sets this header at the Worker ingress.
    const address = c.req.header("CF-Connecting-IP") ?? "";
    return isIP(address) ? address : "";
  }
  const trusted = env<{ TRUSTED_PROXY_ID?: string }>(c).TRUSTED_PROXY_ID;
  const supplied = c.req.header("X-Custom-ProxyID");
  const forwarded = c.req.header("X-Forwarded-For") ?? "";
  if (trusted && supplied === trusted && isIP(forwarded)) return forwarded;
  const result = getConnInfowithRuntimeSwitch(c)();
  return result.isOk() && isIP(result.value) ? result.value : "";
};
