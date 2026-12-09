import { createApiApp } from "./app.js";

interface RateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

type WorkerEnv = Record<string, string | undefined> & {
  API_RATE_LIMIT?: RateLimitBinding;
  AUTH_RATE_LIMIT?: RateLimitBinding;
};

/** Cloudflare Workers entrypoint. */
export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const { API_RATE_LIMIT, AUTH_RATE_LIMIT, ...config } = env;
    if (config.APP_ENV === "production" && (!API_RATE_LIMIT || !AUTH_RATE_LIMIT)) {
      return new Response("Rate limits are unavailable", { status: 503 });
    }

    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/v1/")) {
      const key = request.headers.get("CF-Connecting-IP") || "unknown";
      const authRoute = request.method === "POST" &&
        /^\/api\/v1\/auth\/(login|send-otp|verify-otp|refresh|forgot-password|sso\/token)(\/|$)/.test(path);
      const api = await API_RATE_LIMIT?.limit({ key });
      const auth = authRoute ? await AUTH_RATE_LIMIT?.limit({ key }) : undefined;
      if (api?.success === false || auth?.success === false) {
        return Response.json({
          success: false,
          error: { code: "RATE_LIMITED", message: "Too many requests" },
        }, { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
      }
    }

    const { app } = createApiApp({ env: config });
    return app.fetch(request);
  },
};
