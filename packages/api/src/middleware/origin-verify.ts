import { timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";

/**
 * Constant-time shared-secret guard ensuring Lambda Function URL traffic
 * originates from CloudFront when ORIGIN_VERIFY_SECRET is configured.
 */
export function createOriginVerifyMiddleware(
  expectedSecret?: string,
): MiddlewareHandler {
  if (!expectedSecret) {
    return async (_c, next) => {
      await next();
    };
  }

  const expectedBuffer = Buffer.from(expectedSecret, "utf8");

  return async (c, next) => {
    const provided = c.req.header("x-origin-verify");
    if (!provided) {
      return c.json({ error: "Forbidden" }, 403);
    }

    const providedBuffer = Buffer.from(provided, "utf8");
    if (
      providedBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(providedBuffer, expectedBuffer)
    ) {
      return c.json({ error: "Forbidden" }, 403);
    }

    await next();
  };
}
