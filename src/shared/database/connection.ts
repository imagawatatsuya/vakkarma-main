export type DatabaseBindings = {
  DATABASE_URL?: string;
  DB_ALLOW_INSECURE_LOCAL?: string;
  HYPERDRIVE?: { connectionString: string };
};

export function resolveDatabaseConnection(bindings: DatabaseBindings, worker: boolean) {
  if (worker && bindings.HYPERDRIVE) {
    const url = bindings.HYPERDRIVE.connectionString;
    const parsed = new URL(url);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new Error("Invalid Hyperdrive URL");
    return { url, hyperdrive: true, local: false };
  }

  const url = bindings.DATABASE_URL;
  if (!url) throw new Error("Database unavailable");
  const parsed = new URL(url);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new Error("Invalid database URL");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    (parsed.hostname === "db" && bindings.DB_ALLOW_INSECURE_LOCAL === "true");
  if (worker && !local) throw new Error("A Hyperdrive binding is required for remote Workers");
  return { url, hyperdrive: false, local };
}
