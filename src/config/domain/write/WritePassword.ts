import { err, ok, type Result } from "neverthrow";

import { ValidationError } from "../../../shared/types/Error";
export type WritePassword = { readonly _type: "WritePassword"; readonly val: string };
export const createWritePassword = async (value: string): Promise<Result<WritePassword, ValidationError>> => {
  if (!value.length) return err(new ValidationError("パスワードを入力してください"));
  if (value.length < 12 || new TextEncoder().encode(value).length > 72)
    return err(new ValidationError("パスワードは12文字以上、UTF-8で72バイト以内にしてください"));
  return ok({ _type: "WritePassword", val: value });
};
