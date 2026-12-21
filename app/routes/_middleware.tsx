import { pinoLogger, type PinoLogger } from "hono-pino";
import { createRoute } from "honox/factory";

import { csrf } from "../middlewares/csrfMiddleware";
import {
  dbClientMiddlewareConditional,
  type DbClient,
} from "../middlewares/dbInitializeMiddleware";
import { requestSizeLimit, requestRateLimit } from "../middlewares/requestLimits";
import { securityHeaders } from "../middlewares/securityHeaders";

export default createRoute(
  pinoLogger({
    pino: {
      level: "warn",
      redact: ["error", "err", "password", "token", "mail", "ipAddress", "authorName", "message"],
    },
  }),
  securityHeaders(),
  requestSizeLimit(),
  csrf(),
  dbClientMiddlewareConditional({
    envKey: "DATABASE_URL",
    contextKey: "sql",
  }),
  requestRateLimit()
);

declare module "hono" {
  interface ContextVariableMap {
    logger: PinoLogger;
    sql: DbClient;
  }
}
