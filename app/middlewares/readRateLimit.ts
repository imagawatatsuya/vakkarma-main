import { getRuntimeKey } from "hono/adapter";
import { createMiddleware } from "hono/factory";

import { getIpAddress } from "../utils/getIpAddress";

type ReadRateLimitBinding = {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
};

export const readRateLimit = () => createMiddleware(async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") return next();
  const limiter = (c.env as { READ_RATE_LIMITER?: ReadRateLimitBinding } | undefined)?.READ_RATE_LIMITER;
  if (!limiter) {
    return getRuntimeKey() === "workerd" ? c.text("Service Unavailable", 503) : next();
  }
  const ip = getIpAddress(c);
  if (!ip) return c.text("Service Unavailable", 503);
  try {
    const { success } = await limiter.limit({ key: ip });
    if (!success) {
      c.header("Retry-After", "60");
      return c.text("Too Many Requests", 429);
    }
  } catch {
    return c.text("Service Unavailable", 503);
  }
  await next();
});
