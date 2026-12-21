import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { Hono } from "hono";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { requestRateLimit } from "../../../app/middlewares/requestLimits";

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
      for (const role of createdRoles) await sql.unsafe("DROP ROLE " + role);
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
    for (const query of ["SELECT title FROM public.threads", "SELECT mail FROM public.responses", "SELECT admin_password FROM public.config"]) {
      await expect(sql.begin(async tx => {
        await tx.unsafe("SET LOCAL ROLE anon");
        return tx.unsafe(query);
      })).rejects.toThrow();
    }
  });
});
