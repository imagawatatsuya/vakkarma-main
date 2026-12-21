import { createHmac } from "node:crypto";

export const createTrip = (tripKey: string, secret: string): string =>
  createHmac("sha256", secret).update("trip-v1\0").update(tripKey).digest("base64")
    .slice(0, 12).replace(/\+/g, ".").replace(/\//g, "$");
