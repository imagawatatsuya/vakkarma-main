import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { Hono } from "hono";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { requestRateLimit } from "../../../app/middlewares/requestLimits";

import { getLatest10ThreadsWithResponsesRepository } from "./getLatest10ThreadsWithResposesRepository";
import { persistNewThread, persistReply } from "./persistConversation";

import type { VakContext } from "../../shared/types/VakContext";
import type { WriteResponse } from "../domain/write/WriteResponse";
import type { WriteThread } from "../domain/write/WriteThread";

vi.mock("../../../app/utils/getIpAddress", () => ({ getIpAddress: () => "192.0.2.10" }));

const url = process.env.TEST_DATABASE_URL;
const read = (path: string) => readFileSync(new URL("../../../" + path, import.meta.url), "utf8");
describe.skipIf(!url)("isolated PostgreSQL security integration", () => {
  let sql: ReturnType<typeof postgres>;
  let ownsTables = false;
  let ownsSecurity = false;
  const createdRoles: string[] = [];
  let context: VakContext;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/vakkarma_test")
      throw new Error("Only a disposable localhost vakkarma_test database is allowed");
    sql = postgres(url!, { max: 10, prepare: false });
    const existing = await sql`SELECT to_regclass('public.threads') AS threads,
      to_regclass('public.responses') AS responses, to_regclass('public.config') AS config,
      to_regnamespace('app_security') AS security`;
    if (Object.values(existing[0]).some(Boolean)) throw new Error("Test database is not empty");
    ownsTables = true;
    await sql.unsafe(read("db/migrations/20240629000000_create_tables.sql").split("--migrate:down")[0]).simple();
    ownsSecurity = true;
    await sql.unsafe(read("db/migrations/20261222000000_security_rate_limits.sql").split("--migrate:down")[0]).simple();
    await sql.unsafe(read("db/migrations/20261222000001_disable_default_password.sql").split("--migrate:down")[0]).simple();
    for (const role of ["anon", "authenticated"]) {
      const found = await sql`SELECT 1 FROM pg_roles WHERE rolname = ${role}`;
      if (!found.length) {
        await sql.unsafe("CREATE ROLE " + role);
        createdRoles.push(role);
      }
    }
    await sql.unsafe(`ALTER TABLE public.threads ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.responses ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.config ENABLE ROW LEVEL SECURITY;
      GRANT SELECT ON public.threads, public.responses TO anon, authenticated;
      CREATE POLICY public_read_threads ON public.threads FOR SELECT TO anon, authenticated USING (true);
      CREATE POLICY public_read_responses ON public.responses FOR SELECT TO anon, authenticated USING (true);`).simple();
    context = { sql, logger: { error: vi.fn() } as unknown as VakContext["logger"] };
  }, 30000);
  afterAll(async () => {
    if (!sql) return;
    try {
      if (ownsTables) await sql.unsafe("DROP TABLE IF EXISTS public.responses, public.threads, public.config CASCADE").simple();
      if (ownsSecurity) await sql.unsafe("DROP SCHEMA IF EXISTS app_security CASCADE");
      for (const role of createdRoles) {
        await sql.unsafe("REVOKE ALL ON SCHEMA public FROM " + role);
        await sql.unsafe("DROP ROLE " + role);
      }
    } finally { await sql.end(); }
  }, 30000);

  const make = () => {
    const id = randomUUID(), date = new Date();
    const thread = { _type: "WriteThread", id: { val: id }, title: { val: "test" },
      postedAt: { val: date }, updatedAt: { val: date },
      epochId: { val: Math.floor(date.getTime() / 1000) } } as WriteThread;
    const response = { _type: "WriteResponse", id: { val: randomUUID() }, threadId: { val: id },
      authorName: { val: { _type: "none", authorName: "test" } }, mail: { val: "" },
      postedAt: { val: date }, responseContent: { val: "test" }, hashId: { val: "testhash" } } as WriteResponse;
    return { thread, response };
  };
  it("reports the existing schema and effective public privileges without changing them", async () => {
    const [row] = await sql.unsafe(read("ops/supabase/preflight.sql"));
    expect(row.preflight.tables).toHaveLength(3);
    expect(row.preflight.orphan_responses_exist).toBe(false);
    expect(row.preflight.security_schema_exists).toBe(true);
    expect(row.preflight.public_column_access).toContainEqual(expect.objectContaining({
      role: "anon", table: "responses", column: "mail", select: true
    }));
  });

  it("allows the dedicated application role through RLS with limited privileges", async () => {
    const role = "vakkarma_test_app_" + randomUUID().replace(/-/g, "");
    await sql.unsafe("CREATE ROLE " + role + " LOGIN");
    createdRoles.push(role);
    const single = postgres(url!, { max: 1, prepare: false });
    try {
      const setup = read("ops/supabase/configure-app-role.sql").replace(/\bvakkarma_app\b/g, role);
      for (const privilege of ["DELETE ON public.responses", "UPDATE ON public.config", "SELECT ON public.config", "TRIGGER ON app_security.rate_limits"]) {
        await sql.unsafe("GRANT " + privilege + " TO " + role);
        await expect(single.unsafe(setup).simple()).rejects.toThrow("Application role has unexpected effective privileges");
        await single.unsafe("ROLLBACK");
        await sql.unsafe("REVOKE " + privilege + " FROM " + role);
      }
      await single.unsafe(setup).simple();
    } finally { await single.end(); }
    const id = randomUUID();
    await sql.begin(async tx => {
      await tx.unsafe("SET LOCAL ROLE " + role);
      await tx`INSERT INTO public.threads (id, title, posted_at, updated_at, epoch_id)
        VALUES (${id}, 'role test', now(), now(), 9000000000)`;
      await tx`INSERT INTO public.responses (id, thread_id, response_number, author_name, mail, posted_at, response_content, hash_id)
        VALUES (${randomUUID()}, ${id}, 1, 'test', '', now(), 'test', 'test')`;
      await tx`UPDATE public.threads SET updated_at = now() WHERE id = ${id}`;
      await tx`UPDATE public.config SET board_name = board_name`;
      await tx`INSERT INTO app_security.rate_limits (bucket_key, window_id, attempts, expires_at)
        VALUES ('role-test', 1, 1, now())`;
      await tx`DELETE FROM app_security.rate_limits WHERE bucket_key = 'role-test'`;
    });
    for (const query of ["DELETE FROM public.responses", "DELETE FROM public.threads", "DELETE FROM public.config",
      "UPDATE public.threads SET title = 'forbidden'", "UPDATE public.responses SET mail = 'forbidden'", "INSERT INTO public.config (board_name) VALUES ('forbidden')"]) {
      await expect(sql.begin(async tx => {
        await tx.unsafe("SET LOCAL ROLE " + role);
        return tx.unsafe(query);
      })).rejects.toThrow();
    }
  });

  it("reads multiple threads with Hyperdrive's disabled type discovery", async () => {
    const first = make(), second = make();
    expect((await persistNewThread(context, first.thread, first.response)).isOk()).toBe(true);
    expect((await persistNewThread(context, second.thread, second.response)).isOk()).toBe(true);
    const hyperdriveSql = postgres(url!, { max: 1, prepare: true, fetch_types: false });
    try {
      const result = await getLatest10ThreadsWithResponsesRepository(
                {
          ...context,
          sql: hyperdriveSql,
          logger: { debug: vi.fn(), info: vi.fn(), error: vi.fn() } as unknown as VakContext["logger"],
        },
        { threadIds: [first.thread.id, second.thread.id] }
      );
      expect(result.isOk()).toBe(true);
      if (result.isOk()) expect(result.value.map(row => row.threadId.val).sort())
        .toEqual([first.thread.id.val, second.thread.id.val].sort());
    } finally { await hyperdriveSql.end(); }
  }, 30000);
  it("serializes replies and rolls back a failed thread creation", async () => {
    const { thread, response } = make();
    expect((await persistNewThread(context, thread, response)).isOk()).toBe(true);
    const replies = await Promise.all(Array.from({ length: 25 }, () =>
      persistReply(context, { ...response, id: { ...response.id, val: randomUUID() } })));
    expect(replies.every(r => r.isOk())).toBe(true);
    const rows = await sql<{ response_number: number }[]>`SELECT response_number FROM responses
      WHERE thread_id = ${thread.id.val} ORDER BY response_number`;
    expect(rows.map(r => r.response_number)).toEqual(Array.from({ length: 26 }, (_, i) => i + 1));
    const failed = make();
    const duplicate = { ...failed.response, id: response.id };
    expect((await persistNewThread(context, failed.thread, duplicate)).isErr()).toBe(true);
    const orphan = await sql`SELECT 1 FROM threads WHERE id = ${failed.thread.id.val}`;
    expect(orphan.length).toBe(0);
  }, 30000);

  it("enforces a shared atomic rate limit", async () => {
    vi.stubEnv("RATE_LIMIT_SECRET", "test-rate-secret-at-least-32-bytes");
    const app = new Hono();
    app.use("*", async (c, next) => { c.set("sql", sql); await next(); });
    app.use("*", requestRateLimit());
    app.post("/login/admin", c => c.text("ok"));
    try {
      const responses = await Promise.all(Array.from({ length: 12 }, () =>
        app.request("/login/admin", { method: "POST" })));
      expect(responses.filter(r => r.status === 200).length).toBe(5);
      expect(responses.filter(r => r.status === 429).length).toBe(7);
    } finally { vi.unstubAllEnvs(); }
  }, 30000);

  it("disables the known initial password and validates the foreign key", async () => {
    const rows = await sql`SELECT admin_password = '!disabled!' AS disabled FROM config`;
    expect(rows[0].disabled).toBe(true);
    const single = postgres(url!, { max: 1, prepare: false });
    try { await single.unsafe(read("ops/supabase/enforce-conversation-foreign-key.sql")).simple(); }
    finally { await single.end(); }
    await expect(sql`INSERT INTO responses (id, thread_id, response_number, author_name, mail, posted_at, response_content, hash_id)
      VALUES (${randomUUID()}, ${randomUUID()}, 1, 'test', '', now(), 'test', 'testhash')`).rejects.toThrow();
  });

  it("limits Supabase roles to the maintenance probe", async () => {
    const single = postgres(url!, { max: 1, prepare: false });
    try { await single.unsafe(read("ops/supabase/lockdown-public-api.sql")).simple(); }
    finally { await single.end(); }
    const probe = await sql.begin(async tx => {
      await tx.unsafe("SET LOCAL ROLE anon");
      return tx`SELECT id FROM public.threads LIMIT 1`;
    });
    expect(probe.length).toBeGreaterThan(0);
    for (const role of ["anon", "authenticated"]) {
      const [access] = await sql`SELECT has_schema_privilege(${role}, 'app_security', 'USAGE') AS schema_access,
        has_any_column_privilege(${role}, 'app_security.rate_limits', 'SELECT,INSERT,UPDATE') AS column_access,
        has_column_privilege(${role}, 'public.config', 'admin_password', 'SELECT') AS password_access`;
      expect(access).toEqual({ schema_access: false, column_access: false, password_access: false });
    }
    for (const query of ["SELECT title FROM public.threads", "SELECT mail FROM public.responses", "SELECT admin_password FROM public.config"]) {
      await expect(sql.begin(async tx => {
        await tx.unsafe("SET LOCAL ROLE anon");
        return tx.unsafe(query);
      })).rejects.toThrow();
    }
  });
});
