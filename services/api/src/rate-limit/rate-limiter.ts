import { AppError } from "../errors.js";

interface Bucket {
  timestamps: number[];
}

/**
 * In-memory sliding-window rate limiter for per-IP and per-user protection
 * (OTP sends, password brute-force, login attempts, API burst protection).
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly nowFn: () => Date = () => new Date()) {}

  public check(key: string, maxRequests: number, windowSeconds: number): void {
    const now = this.nowFn().getTime();
    const cutoff = now - windowSeconds * 1000;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      this.buckets.set(key, bucket);
    }
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length >= maxRequests) {
      throw new AppError(
        429,
        "RATE_LIMITED",
        "Too many requests. Please wait before trying again.",
        { retryAfterSeconds: windowSeconds }
      );
    }
    bucket.timestamps.push(now);
  }

  public reset(): void {
    this.buckets.clear();
  }
}
