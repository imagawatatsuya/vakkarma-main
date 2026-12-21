import iconv from "iconv-lite";
import { describe, expect, it, vi } from "vitest";

import { runStagingSmoke, validateStagingOrigin } from "./staging-smoke.mjs";

const origin = "https://vakkarma-main-staging.papehiko.workers.dev";
const csrf = "12345678-1234-1234-1234-123456789abc";
const threadPath = "/threads/12345678-1234-1234-1234-123456789abc";
const reply = (body, status = 200, headers = {}) => new Response(body, { status, headers });

describe("staging smoke", () => {
  it("rejects production, credentials, other hosts and non-origin URLs", () => {
    for (const value of [
      "https://vakkarma-main.example.workers.dev",
      "https://vakkarma-main-staging.attacker.workers.dev",
      "https://vakkarma-main-staging.papehiko.workers.dev.evil.test",
      "https://user@vakkarma-main-staging.example.workers.dev",
      origin + "/admin", origin + "?x=1", "http://vakkarma-main-staging.example.workers.dev"
    ]) expect(() => validateStagingOrigin(value)).toThrow();
    expect(validateStagingOrigin(origin + "/")).toBe(origin);
  });

  it("checks login, posting, read-back, legacy posting and logout without following redirects", async () => {
    const calls = [];
    let acceptInvalidCsrf = false;
    let wrongLogoutCookie = false;
    let wrongSageOrder = false;
    let failParallel = false;
    let duplicateParallel = false;
    let subjectCalls = 0;
    const fetchImpl = vi.fn(async (url, options) => {
      calls.push({ url, options });
      expect(options.redirect).toBe("manual");
      const path = new URL(url).pathname;
      if (path === "/login/admin") { subjectCalls = 0; return reply(null, 303, { "set-cookie": "jwt=test-token; HttpOnly" }); }
      if (path === "/admin" && !options.method) return reply('<input name="csrf" value="' + csrf + '">');
      if (path === "/admin") return reply(null, acceptInvalidCsrf && options.headers.origin === origin ? 200 : 403);
      if (path === "/threads") return reply(null, 303, { location: options.body.get("title").startsWith("staging-order-") ? "/threads/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" : threadPath });
      if (path === threadPath + "/responses") {
        if (failParallel && options.body.get("content").endsWith("-0")) throw new Error("network failure");
        return reply(null, 303);
      }
      if (path === "/senbura/subject.txt") {
        subjectCalls++;
        const first = "123.dat<>staging-smoke-test (1)\r\n";
        const other = "456.dat<>staging-order-test (1)\r\n";
        return reply(iconv.encode(wrongSageOrder && subjectCalls > 1 ? first + other : other + first, "shift_jis"));
      }
      if (path === "/senbura/dat/123.dat") return reply(iconv.encode("staging-first-test staging-reply-test staging-sage-test staging-legacy-reply-test 日本語 " +
        Array.from({ length: 4 }, (_, i) => "staging-parallel-test-" + i).join(" ") + (duplicateParallel ? "\r\nstaging-parallel-test-0" : ""), "shift_jis"));
      if (path === threadPath) return reply("staging-smoke-test staging-first-test staging-reply-test");
      if (path === "/test/bbs.cgi") return reply(iconv.encode("書きこみが終りました。", "shift_jis"));
      if (path === "/admin/logout") return reply(null, 303, { "set-cookie": (wrongLogoutCookie ? "other" : "jwt") + "=; Max-Age=0" });
      throw new Error("Unexpected request");
    });
    const checks = await runStagingSmoke({ origin, password: "test-password", fetchImpl, id: "test" });
    expect(checks).toContain("投稿の読み戻し");
    expect(checks).toContain("ログアウト");
    expect(checks).toContain("sage で順序を維持");
    expect(checks).toContain("dat 互換性と同時投稿の読み戻し");
    expect(calls.every(call => call.url.startsWith(origin + "/"))).toBe(true);
    const adminPosts = calls.filter(call => call.url === origin + "/admin" && call.options.method);
    expect(adminPosts[0].options.headers.origin).toBe("https://invalid.example");
    expect(adminPosts[1].options.headers.origin).toBe(origin);
    expect(adminPosts[1].options.body.get("csrf")).toBe("invalid");
    wrongSageOrder = true;
    await expect(runStagingSmoke({ origin, password: "test-password", fetchImpl, id: "test" })).rejects.toThrow("sage で順序");
    wrongSageOrder = false;
    failParallel = true;
    await expect(runStagingSmoke({ origin, password: "test-password", fetchImpl, id: "test" })).rejects.toThrow("同時投稿");
    failParallel = false;
    duplicateParallel = true;
    await expect(runStagingSmoke({ origin, password: "test-password", fetchImpl, id: "test" })).rejects.toThrow("dat 互換性");
    duplicateParallel = false;
    acceptInvalidCsrf = true;
    await expect(runStagingSmoke({ origin, password: "test-password", fetchImpl, id: "test" })).rejects.toThrow("無効な CSRF");
    acceptInvalidCsrf = false;
    wrongLogoutCookie = true;
    await expect(runStagingSmoke({ origin, password: "test-password", fetchImpl, id: "test" })).rejects.toThrow("ログアウト");
  });

  it("stops on login redirects and attempts logout after a later failure", async () => {
    const redirected = vi.fn(async () => reply(null, 302, { location: "https://evil.example/" }));
    await expect(runStagingSmoke({ origin, password: "test", fetchImpl: redirected })).rejects.toThrow("管理者ログイン");
    expect(redirected).toHaveBeenCalledTimes(1);
    const fetchImpl = vi.fn(async (url, options) => {
      const path = new URL(url).pathname;
      if (path === "/login/admin") return reply(null, 303, { "set-cookie": "jwt=test-token" });
      if (path === "/admin" && !options.method) return reply('<input name="csrf" value="' + csrf + '">');
      if (path === "/admin") return reply(null, 403);
      if (path === "/threads") return reply(null, 500);
      if (path === "/admin/logout") return reply(null, 303, { "set-cookie": "jwt=; Max-Age=0" });
      throw new Error("Unexpected request");
    });
    await expect(runStagingSmoke({ origin, password: "test", fetchImpl })).rejects.toThrow("スレッド作成");
    expect(fetchImpl.mock.calls.at(-1)[0]).toBe(origin + "/admin/logout");
  });
});
