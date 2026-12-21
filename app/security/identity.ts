import { env } from "hono/adapter";

import type { Context } from "hono";
export const getIdentitySecret = (c: Context): string | undefined => {
  const value = env<{ IDENTITY_SECRET?: string }>(c).IDENTITY_SECRET;
  return value && new TextEncoder().encode(value).length >= 32 ? value : undefined;
};
