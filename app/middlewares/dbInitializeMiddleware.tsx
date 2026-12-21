import { env, getRuntimeKey } from "hono/adapter";
import postgres from "postgres";

import { resolveDatabaseConnection, type DatabaseBindings } from "../../src/shared/database/connection";

import type { MiddlewareHandler } from "hono";

export type DbClient = postgres.Sql;

type DbEnv<K extends string> = { Variables: { [key in K]: DbClient } };
let shared: DbClient | undefined;

export const dbClientMiddlewareConditional = <K extends string>(options: {
  contextKey: K;
}): MiddlewareHandler<DbEnv<K>> => async (c, next) => {
  const worker = getRuntimeKey() === "workerd";
  let client: DbClient;
  try {
    const connection = resolveDatabaseConnection(env<DatabaseBindings>(c), worker);
    const createClient = () => postgres(connection.url, {
      max: worker ? 1 : 10,
      // Hyperdrive requires prepared statements for reliable transaction pooling.
      prepare: connection.hyperdrive,
      connect_timeout: 10,
      ...(connection.hyperdrive ? { fetch_types: false } :
        connection.local ? {} : { ssl: "verify-full" as const }),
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
