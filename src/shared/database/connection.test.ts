import { describe, expect, it } from "vitest";

import { resolveDatabaseConnection } from "./connection";

describe("database connection selection", () => {
  it("requires Hyperdrive for remote Workers", () => {
    expect(() => resolveDatabaseConnection({ DATABASE_URL: "postgres://example.org/db" }, true)).toThrow();
    expect(() => resolveDatabaseConnection({}, true)).toThrow();
  });

  it("prefers the binding and rejects an invalid binding without fallback", () => {
    const bindings = { DATABASE_URL: "postgres://localhost/db", HYPERDRIVE: { connectionString: "postgres://hyperdrive/db" } };
    expect(resolveDatabaseConnection(bindings, true)).toEqual({
      url: "postgres://hyperdrive/db", hyperdrive: true, local: false,
    });
    expect(() => resolveDatabaseConnection({ ...bindings, HYPERDRIVE: { connectionString: "https://example.org" } }, true)).toThrow();
  });

  it("allows local development and requires explicit opt-in for the Docker host", () => {
    expect(resolveDatabaseConnection({ DATABASE_URL: "postgres://127.0.0.1/db" }, true).local).toBe(true);
    expect(() => resolveDatabaseConnection({ DATABASE_URL: "postgres://db/db" }, true)).toThrow();
    expect(resolveDatabaseConnection({ DATABASE_URL: "postgres://db/db", DB_ALLOW_INSECURE_LOCAL: "true" }, true).local).toBe(true);
  });

  it("preserves validated non-Worker connections", () => {
    expect(resolveDatabaseConnection({ DATABASE_URL: "postgres://example.org/db" }, false)).toEqual({
      url: "postgres://example.org/db", hyperdrive: false, local: false,
    });
    expect(() => resolveDatabaseConnection({ DATABASE_URL: "https://example.org" }, false)).toThrow();
  });
});
