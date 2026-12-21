import { env, getRuntimeKey } from "hono/adapter";
import postgres from "postgres";

import type { MiddlewareHandler } from "hono";

export type DbClient = postgres.Sql;
type DbEnv<K extends string> = { Variables: { [key in K]: DbClient } };
let shared: DbClient | undefined;

export const dbClientMiddlewareConditional = <K extends string>(options: {
  contextKey: K;
  envKey: string;
}): MiddlewareHandler<DbEnv<K>> => async (c, next) => {
  const url = env<Record<string, string | undefined>>(c)[options.envKey];
  if (!url) return c.text("Service Unavailable", 503);
  const worker = getRuntimeKey() === "workerd";
  let client: DbClient;
  try {
    const parsed = new URL(url);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new Error("Invalid database URL");
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
      (parsed.hostname === "db" && env<{ DB_ALLOW_INSECURE_LOCAL?: string }>(c).DB_ALLOW_INSECURE_LOCAL === "true");
    const createClient = () => postgres(url, {
      max: worker ? 1 : 10, prepare: false, connect_timeout: 10,
      ...(local ? {} : { ssl: "verify-full" as const }),
    });
    client = worker ? createClient() : (shared ??= createClient());
  } catch {
    return c.text("Service Unavailable", 503);
  }
  c.set(options.contextKey, client);
  try {
    await next();
  } finally {
    if (worker) {
      try { await client.end({ timeout: 1 }); } catch { /* Connection is already unavailable. */ }
    }
  }
};
