import type { DailyQuotaUsage } from "@ucb/shared-types";
import { AppError } from "../errors.js";

export interface QuotaLimits {
  maxDailyReads: number;
  maxDailyWrites: number;
  maxDailyEmails: number;
  maxDailyApiRequests: number;
}

export class QuotaGuard {
  private currentDateUtc = "";
  private reads = 0;
  private writes = 0;
  private emails = 0;
  private apiRequests = 0;

  constructor(
    private limits: QuotaLimits,
    private readonly nowFn: () => Date = () => new Date()
  ) {
    this.rotateIfNeeded();
  }

  private rotateIfNeeded(): void {
    const today = this.nowFn().toISOString().slice(0, 10);
    if (today !== this.currentDateUtc) {
      this.currentDateUtc = today;
      this.reads = 0;
      this.writes = 0;
      this.emails = 0;
      this.apiRequests = 0;
    }
  }

  public updateLimits(limits: Partial<QuotaLimits>): void {
    this.limits = { ...this.limits, ...limits };
  }

  public consumeApiRequest(): void {
    this.rotateIfNeeded();
    if (this.apiRequests + 1 > this.limits.maxDailyApiRequests) {
      throw new AppError(
        429,
        "QUOTA_EXCEEDED",
        "Daily free-tier API request quota reached; operation safely halted to avoid charges"
      );
    }
    this.apiRequests += 1;
  }

  public consumeReads(count = 1): void {
    this.rotateIfNeeded();
    if (this.reads + count > this.limits.maxDailyReads) {
      throw new AppError(
        429,
        "QUOTA_EXCEEDED",
        "Daily Firestore free-tier read quota safety limit reached; operation safely halted"
      );
    }
    this.reads += count;
  }

  public consumeWrites(count = 1): void {
    this.rotateIfNeeded();
    if (this.writes + count > this.limits.maxDailyWrites) {
      throw new AppError(
        429,
        "QUOTA_EXCEEDED",
        "Daily Firestore free-tier write quota safety limit reached; operation safely halted"
      );
    }
    this.writes += count;
  }

  public consumeEmail(count = 1): void {
    this.rotateIfNeeded();
    if (this.emails + count > this.limits.maxDailyEmails) {
      throw new AppError(
        429,
        "QUOTA_EXCEEDED",
        "Daily free-tier email quota safety limit reached; OTP delivery safely halted"
      );
    }
    this.emails += count;
  }

  public snapshot(): DailyQuotaUsage {
    this.rotateIfNeeded();
    return {
      dateUtc: this.currentDateUtc,
      estimatedReads: this.reads,
      estimatedWrites: this.writes,
      estimatedEmails: this.emails,
      estimatedApiRequests: this.apiRequests,
      limits: { ...this.limits },
      note: "应用侧实时估算值（用于免费额度安全熔断）；官方实际计费与配额请以 Google Cloud / Firebase Console 及 Cloudflare Dashboard 为准。",
      updatedAt: this.nowFn().toISOString(),
    };
  }
}
