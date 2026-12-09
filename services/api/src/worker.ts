import { createApiApp } from "./app.js";

/**
 * Cloudflare Workers Free Entrypoint (0 JPY/month, 100,000 requests/day).
 */
export default {
  async fetch(
    request: Request,
    env: Record<string, string | undefined>,
    _ctx: unknown
  ): Promise<Response> {
    const { app } = createApiApp({ env });
    return app.fetch(request);
  },
};
