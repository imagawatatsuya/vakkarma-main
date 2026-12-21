import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

import { hash } from "bcrypt-ts";
import postgres from "postgres";

if (!process.stdin.isTTY || !process.stderr.isTTY || !process.env.DATABASE_URL) {
  console.error("対話端末と DATABASE_URL が必要です。");
  process.exit(1);
}
const muted = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
const input = createInterface({ input: process.stdin, output: muted, terminal: true });
const ask = async prompt => {
  process.stderr.write(prompt);
  const answer = await input.question("");
  process.stderr.write("\n");
  return answer;
};
let sql;
try {
  const url = new URL(process.env.DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Invalid URL");
  const target = decodeURIComponent(url.pathname.slice(1));
  if (!target) throw new Error("Invalid database");
  const confirmationTarget = await ask("接続先 " + url.hostname + "/" + target + " に設定します。DB名を入力 ");
  if (confirmationTarget !== target) throw new Error("Target mismatch");
  const password = await ask("新しい管理者パスワード（12文字以上、72バイト以内） ");
  const confirmation = await ask("確認のため再入力 ");
  if (password !== confirmation || password.length < 12 || Buffer.byteLength(password) > 72)
    throw new Error("Invalid password");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    (url.hostname === "db" && process.env.DB_ALLOW_INSECURE_LOCAL === "true");
  sql = postgres(url.toString(), { max: 1, prepare: false, ...(local ? {} : { ssl: "verify-full" }) });
  const passwordHash = await hash(password, 10);
  await sql.begin(async tx => {
    const rows = await tx`SELECT board_name FROM config FOR UPDATE`;
    if (rows.length !== 1) throw new Error("Invalid configuration");
    await tx`UPDATE config SET admin_password = ${passwordHash} WHERE board_name = ${rows[0].board_name}`;
  });
  console.log("管理者パスワードを設定しました。既存の管理者セッションは無効になります。");
} catch {
  console.error("設定できませんでした。入力条件、接続先、設定行を確認してください。");
  process.exitCode = 1;
} finally {
  input.close();
  if (sql) await sql.end({ timeout: 2 });
}
