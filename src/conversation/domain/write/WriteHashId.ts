import { createHmac } from "node:crypto";

import { err, ok, type Result } from "neverthrow";

import { ValidationError } from "../../../shared/types/Error";

export type WriteHashId = { readonly _type: "WriteHashId"; readonly val: string };
export const generateWriteHashId = (ip: string, date: Date, secret?: string): Result<WriteHashId, ValidationError> => {
  if (!ip || !secret || new TextEncoder().encode(secret).length < 32 || !Number.isFinite(date.getTime()))
    return err(new ValidationError("投稿者識別子を生成できませんでした"));
  const day = date.toISOString().slice(0, 10);
  const hash = createHmac("sha256", secret).update("poster-v1\0").update(day).update("\0").update(ip).digest("base64");
  return ok({ _type: "WriteHashId", val: hash.slice(0, 8) });
};
export const createWriteHashId = (value: string): Result<WriteHashId, ValidationError> =>
  value.length === 8 ? ok({ _type: "WriteHashId", val: value }) : err(new ValidationError("ハッシュIDは8文字です"));
