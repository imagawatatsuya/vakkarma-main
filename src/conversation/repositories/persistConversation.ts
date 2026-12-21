import { err, ok } from "neverthrow";

import { DatabaseError } from "../../shared/types/Error";
import { createReadResponseNumber } from "../domain/read/ReadResponseNumber";
import { createReadThreadId } from "../domain/read/ReadThreadId";
import { isSage } from "../domain/write/WriteMail";

import type { VakContext } from "../../shared/types/VakContext";
import type { WriteResponse } from "../domain/write/WriteResponse";
import type { WriteThread } from "../domain/write/WriteThread";
import type { TransactionSql } from "postgres";

const insertResponse = async (tx: TransactionSql, r: WriteResponse, number: number) => {
  const trip = r.authorName.val._type === "some" ? r.authorName.val.trip : null;
  await tx`
    INSERT INTO responses (id, thread_id, response_number, author_name, mail, posted_at, response_content, hash_id, trip)
    VALUES (${r.id.val}::uuid, ${r.threadId.val}::uuid, ${number},
      ${r.authorName.val.authorName}, ${r.mail.val}, ${r.postedAt.val},
      ${r.responseContent.val}, ${r.hashId.val}, ${trip})
  `;
};
export const persistNewThread = async ({ sql, logger }: VakContext, t: WriteThread, r: WriteResponse) => {
  try {
    await sql.begin(async tx => {
      // Serialize allocation of the legacy, second-based thread key.
      await tx`SELECT pg_advisory_xact_lock(1742386021)`;
      let epoch = t.epochId.val;
      for (let attempt = 0; ; attempt++) {
        const existing = await tx`SELECT 1 FROM threads WHERE epoch_id = ${epoch}`;
        if (!existing.length) break;
        if (attempt >= 9) throw new Error("Thread key allocation failed");
        epoch++;
      }
      await tx`INSERT INTO threads (id, title, posted_at, updated_at, epoch_id)
        VALUES (${t.id.val}::uuid, ${t.title.val}, ${t.postedAt.val}, ${t.updatedAt.val}, ${epoch})`;
      await insertResponse(tx, r, 1);
    });
    return createReadThreadId(t.id.val);
  } catch {
    logger.error({ operation: "persistNewThread", message: "Thread transaction failed" });
    return err(new DatabaseError("スレッドを保存できませんでした"));
  }
};
export const persistReply = async ({ sql, logger }: VakContext, r: WriteResponse) => {
  try {
    const number = await sql.begin(async tx => {
      const thread = await tx`SELECT id FROM threads WHERE id = ${r.threadId.val}::uuid FOR UPDATE`;
      if (!thread.length) throw new Error("Thread not found");
      const rows = await tx<{ number: number }[]>`SELECT COALESCE(MAX(response_number), 0) + 1 AS number
        FROM responses WHERE thread_id = ${r.threadId.val}::uuid`;
      const next = rows[0].number;
      await insertResponse(tx, r, next);
      if (!isSage(r.mail)) await tx`UPDATE threads SET updated_at = GREATEST(updated_at, ${r.postedAt.val})
        WHERE id = ${r.threadId.val}::uuid`;
      return next;
    });
    const threadId = await createReadThreadId(r.threadId.val);
    const responseNumber = await createReadResponseNumber(number);
    if (threadId.isErr() || responseNumber.isErr()) throw new Error("Invalid result");
    return ok({ threadId: threadId.value, responseNumber: responseNumber.value });
  } catch {
    logger.error({ operation: "persistReply", message: "Reply transaction failed" });
    return err(new DatabaseError("投稿を保存できませんでした"));
  }
};
