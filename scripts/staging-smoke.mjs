import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import iconv from "iconv-lite";

export function validateStagingOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("STAGING_ORIGIN が無効です"); }
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      url.href !== url.origin + "/" ||
      url.hostname !== "vakkarma-main-staging.papehiko.workers.dev") {
    throw new Error("STAGING_ORIGIN は専用の workers.dev ステージング URL を指定してください");
  }
  return url.origin;
}

export async function runStagingSmoke({ origin, password, fetchImpl = fetch, id = randomUUID() }) {
  const base = validateStagingOrigin(origin);
  if (typeof password !== "string" || !password) throw new Error("ステージング管理者パスワードが必要です");
  const checks = [];
  const request = async (path, options = {}) => {
    try {
      return await fetchImpl(base + path, { ...options, redirect: "manual", signal: AbortSignal.timeout(15000) });
    } catch { throw new Error("ステージングとの通信に失敗しました"); }
  };
  const post = (path, fields, cookie, requestOrigin = base) => request(path, {
    method: "POST",
    headers: { origin: requestOrigin, "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams(fields)
  });
  const expect = (condition, label) => {
    if (!condition) throw new Error(label + " の検証に失敗しました");
    checks.push(label);
  };
  const login = await post("/login/admin", { adminPassword: password });
  expect(login.status === 303, "管理者ログイン");
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  expect(typeof cookie === "string" && /^jwt=[^;]+$/.test(cookie), "セッション取得");
  let csrf;
  let failure;
  try {
    const admin = await request("/admin", { headers: { cookie } });
    expect(admin.status === 200, "管理画面");
    csrf = (await admin.text()).match(/name="csrf"[^>]*value="([0-9a-f-]{36})"/)?.[1];
    expect(!!csrf, "CSRF トークン");
    const denied = await post("/admin", { csrf }, cookie, "https://invalid.example");
    expect(denied.status === 403, "外部オリジンの拒否");
    const invalidCsrf = await post("/admin", { csrf: "invalid" }, cookie);
    expect(invalidCsrf.status === 403, "無効な CSRF トークンの拒否");
    const title = "staging-smoke-" + id;
    const first = "staging-first-" + id;
    const reply = "staging-reply-" + id;
    const thread = await post("/threads", { title, name: "staging-test", mail: "sage", content: first });
    expect(thread.status === 303, "スレッド作成");
    const path = thread.headers.get("location");
    expect(typeof path === "string" && /^\/threads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(path), "スレッド URL");
    const posted = await post(path + "/responses", { name: "staging-test", mail: "sage", content: reply });
    expect(posted.status === 303, "返信");
    const readBack = await request(path);
    expect(readBack.status === 200, "スレッド取得");
    const html = await readBack.text();
    expect(html.includes(title) && html.includes(first) && html.includes(reply), "投稿の読み戻し");
    const legacy = await post("/test/bbs.cgi", { subject: "staging-legacy-" + id, MESSAGE: "staging-test", FROM: "staging-test" });
    expect(legacy.status === 200 && new TextDecoder("shift_jis").decode(await legacy.arrayBuffer()).includes("書きこみが終りました。"), "旧形式投稿");
    const other = await post("/threads", { title: "staging-order-" + id, name: "staging-test", content: "staging-order-first-" + id });
    expect(other.status === 303 && /^\/threads\/[0-9a-f-]{36}$/.test(other.headers.get("location") ?? ""), "比較用スレッド作成");
    const subjects = async () => {
      const response = await request("/senbura/subject.txt");
      expect(response.status === 200, "スレッド一覧取得");
      return new TextDecoder("shift_jis").decode(await response.arrayBuffer()).split(/\r?\n/);
    };
    const before = await subjects();
    const position = (lines, name) => lines.findIndex(line => line.includes("<>" + name + " ("));
    const firstPosition = position(before, title);
    const otherPosition = position(before, "staging-order-" + id);
    expect(otherPosition >= 0 && firstPosition > otherPosition, "sage 比較前の順序");
    const epoch = before[firstPosition].match(/^(\d+)\.dat<>/)?.[1];
    expect(!!epoch, "dat 番号");
    const sage = await post(path + "/responses", { name: "staging-test", mail: "sage", content: "staging-sage-" + id });
    expect(sage.status === 303, "sage 投稿");
    const after = await subjects();
    expect(position(after, "staging-order-" + id) >= 0 && position(after, title) > position(after, "staging-order-" + id), "sage で順序を維持");
    const legacyText = "staging-legacy-reply-" + id + " 日本語";
    const encoded = Array.from(iconv.encode(legacyText, "shift_jis"), byte => "%" + byte.toString(16).padStart(2, "0")).join("");
    const legacyReply = await request("/test/bbs.cgi", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "key=" + epoch + "&FROM=staging-test&mail=sage&MESSAGE=" + encoded
    });
    expect(legacyReply.status === 200 && new TextDecoder("shift_jis").decode(await legacyReply.arrayBuffer()).includes("書きこみが終りました。"), "旧形式返信");
    const parallel = Array.from({ length: 4 }, (_, i) => "staging-parallel-" + id + "-" + i);
    const postedParallel = await Promise.allSettled(parallel.map(content => post(path + "/responses", { name: "staging-test", mail: "sage", content })));
    expect(postedParallel.every(response => response.status === "fulfilled" && response.value.status === 303), "同時投稿");
    const dat = await request("/senbura/dat/" + epoch + ".dat");
    expect(dat.status === 200, "dat 取得");
    const datText = new TextDecoder("shift_jis").decode(await dat.arrayBuffer());
    const datLines = datText.split(/\r?\n/);
    expect([first, reply, "staging-sage-" + id, legacyText, ...parallel].every(text => datLines.filter(line => line.includes(text)).length === 1), "dat 互換性と同時投稿の読み戻し");
  } catch (error) { failure = error; }
  if (csrf) {
    try {
      const logout = await post("/admin/logout", { csrf }, cookie);
      const cleared = logout.headers.getSetCookie().some(value => /^jwt=;/i.test(value) && /(?:;\s*Max-Age=0(?:;|$)|;\s*Expires=Thu, 01 Jan 1970)/i.test(value));
      expect(logout.status === 303 && cleared, "ログアウト");
    } catch (error) { failure ??= error; }
  }
  if (failure) throw failure;
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv.includes("--allow-staging-writes")) {
      throw new Error("隔離ステージングへの投稿を許可する --allow-staging-writes が必要です");
    }
    const checks = await runStagingSmoke({ origin: process.env.STAGING_ORIGIN, password: process.env.STAGING_ADMIN_PASSWORD });
    console.log(checks.join("\n"));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "ステージング検証に失敗しました");
    process.exitCode = 1;
  }
}
