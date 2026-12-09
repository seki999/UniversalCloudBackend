import type { ApiErrorCode, ApiResponse } from "@ucb/shared-types";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export class AppError extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    public readonly code: ApiErrorCode,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function okResponse<T>(data: T, requestId: string, nowIso: string): ApiResponse<T> {
  return {
    success: true,
    data,
    requestId,
    timestamp: nowIso,
  };
}

export function errorResponse(
  code: ApiErrorCode,
  message: string,
  requestId: string,
  nowIso: string,
  details?: unknown
): ApiResponse<never> {
  return {
    success: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
    requestId,
    timestamp: nowIso,
  };
}
