import { formatDateInTimezone, hmacSha256Hex } from "@ucb/auth-core";
import type { LocaleCode } from "@ucb/shared-types";

export interface OtpEmailPayload {
  to: string;
  siteName: string;
  code: string; // Passed ONLY to EmailProvider in memory; NEVER logged!
  loginTimeUtc: string;
  timezone: string;
  locale: LocaleCode;
  browser: string;
  operatingSystem: string;
  ipAddress: string;
  expiresInMinutes: number;
}

export interface EmailSendResult {
  delivered: boolean;
  provider: string;
  messageId?: string;
  isMock: boolean;
  remainingDailyQuota?: number;
  error?: string;
}

export interface EmailProvider {
  readonly name: string;
  readonly isMock: boolean;
  sendOtpEmail(payload: OtpEmailPayload): Promise<EmailSendResult>;
}

/**
 * Build rich, security-hardened HTML and plain-text OTP email content.
 * Contains: site name, 6-digit code, Asia/Tokyo login time, browser, OS,
 * 5-minute validity notice, and unauthorized login warning.
 */
export function buildOtpEmailContent(payload: OtpEmailPayload): {
  subject: string;
  text: string;
  html: string;
} {
  const localTime = formatDateInTimezone(
    payload.loginTimeUtc,
    payload.timezone || "Asia/Tokyo",
    payload.locale || "zh-CN"
  );

  const escapeHtml = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const site = escapeHtml(payload.siteName);
  const browser = escapeHtml(payload.browser);
  const os = escapeHtml(payload.operatingSystem);
  const timeStr = escapeHtml(`${localTime} (${payload.timezone || "Asia/Tokyo"})`);

  const subject = `[${payload.siteName}] 登录安全验证码 / Login Verification Code`;

  const text = [
    `网站名称: ${payload.siteName}`,
    `登录验证码: ${payload.code}`,
    `有效期: ${payload.expiresInMinutes} 分钟（仅限本次登录使用，切勿告知他人）`,
    `登录时间: ${localTime} (${payload.timezone || "Asia/Tokyo"})`,
    `浏览器信息: ${payload.browser}`,
    `操作系统: ${payload.operatingSystem}`,
    ``,
    `安全提示：如果本次登录并非您本人操作，请立即忽略此邮件、尽快修改登录密码，并在管理后台撤销可疑设备的会话与信任状态。`,
  ].join("\n");

  const html = `<!doctype html>
<html lang="zh-CN">
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f4f6f8;margin:0;padding:24px;color:#1f2937;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb;overflow:hidden;">
    <div style="background:#1d4ed8;color:#ffffff;padding:20px 24px;">
      <h2 style="margin:0;font-size:18px;">${site} — 二阶段登录验证</h2>
    </div>
    <div style="padding:24px;">
      <p style="margin:0 0 12px;">您正在登录 <strong>${site}</strong>，请输入以下 6 位数字验证码完成身份验证：</p>
      <div style="text-align:center;margin:24px 0;padding:18px;background:#eff6ff;border:1px dashed #3b82f6;border-radius:8px;">
        <span style="font-size:32px;font-weight:700;letter-spacing:8px;color:#1e3a8a;font-family:monospace;">${escapeHtml(payload.code)}</span>
      </div>
      <p style="margin:0 0 16px;font-size:14px;color:#b91c1c;font-weight:600;">
        该验证码仅在 ${payload.expiresInMinutes} 分钟内有效，且仅可使用一次。请勿向任何人泄露此验证码。
      </p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;background:#f9fafb;border-radius:6px;">
        <tr><td style="padding:8px 12px;color:#6b7280;width:120px;">网站名称</td><td style="padding:8px 12px;font-weight:500;">${site}</td></tr>
        <tr><td style="padding:8px 12px;color:#6b7280;">登录时间</td><td style="padding:8px 12px;font-weight:500;">${timeStr}</td></tr>
        <tr><td style="padding:8px 12px;color:#6b7280;">浏览器信息</td><td style="padding:8px 12px;font-weight:500;">${browser}</td></tr>
        <tr><td style="padding:8px 12px;color:#6b7280;">操作系统</td><td style="padding:8px 12px;font-weight:500;">${os}</td></tr>
      </table>
      <div style="margin-top:20px;padding:12px 14px;background:#fef2f2;border-left:4px solid #dc2626;font-size:13px;color:#7f1d1d;">
        <strong>非本人操作提示：</strong>如果这不是您本人的登录尝试，说明您的密码可能已泄露。请立即修改密码，并登录后台撤销全部设备信任与在线 Session。
      </div>
    </div>
  </div>
</body>
</html>`;

  return { subject, text, html };
}

/**
 * Protected Google Apps Script MailApp Provider.
 * Signs every request with HMAC-SHA256 + timestamp to prevent unauthorized relay abuse.
 */
export class AppsScriptEmailProvider implements EmailProvider {
  readonly name = "apps-script";
  readonly isMock = false;

  constructor(
    private readonly config: {
      webhookUrl: string;
      sharedSecret: string;
      fetchImpl?: typeof fetch;
    }
  ) {}

  async sendOtpEmail(payload: OtpEmailPayload): Promise<EmailSendResult> {
    if (!this.config.webhookUrl || !this.config.sharedSecret) {
      return {
        delivered: false,
        provider: this.name,
        isMock: false,
        error: "Apps Script webhook URL or shared secret is not configured",
      };
    }

    const content = buildOtpEmailContent(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const bodyObj = {
      to: payload.to,
      subject: content.subject,
      text: content.text,
      html: content.html,
      timestamp,
    };
    const rawBody = JSON.stringify(bodyObj);
    const signature = await hmacSha256Hex(
      this.config.sharedSecret,
      `${timestamp}.${rawBody}`
    );

    const fetchFn = this.config.fetchImpl ?? fetch;
    try {
      const response = await fetchFn(this.config.webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-UCB-Timestamp": timestamp,
          "X-UCB-Signature": signature,
        },
        body: JSON.stringify({
          ...bodyObj,
          signature,
        }),
      });

      if (!response.ok) {
        return {
          delivered: false,
          provider: this.name,
          isMock: false,
          error: `Apps Script HTTP ${response.status}`,
        };
      }

      const result = (await response.json()) as {
        ok?: boolean;
        messageId?: string;
        remainingQuota?: number;
        error?: string;
      };

      if (!result.ok) {
        return {
          delivered: false,
          provider: this.name,
          isMock: false,
          remainingDailyQuota: result.remainingQuota,
          error: result.error ?? "Apps Script rejected request",
        };
      }

      return {
        delivered: true,
        provider: this.name,
        messageId: result.messageId,
        remainingDailyQuota: result.remainingQuota,
        isMock: false,
      };
    } catch (err) {
      return {
        delivered: false,
        provider: this.name,
        isMock: false,
        error: err instanceof Error ? err.message : "Network error sending email",
      };
    }
  }
}

/**
 * Optional Brevo (formerly Sendinblue) Transactional Email API v3 Provider.
 * Free tier: 300 emails/day (subject to Brevo current terms).
 */
export class BrevoEmailProvider implements EmailProvider {
  readonly name = "brevo";
  readonly isMock = false;

  constructor(
    private readonly config: {
      apiKey: string;
      senderEmail: string;
      senderName: string;
      fetchImpl?: typeof fetch;
    }
  ) {}

  async sendOtpEmail(payload: OtpEmailPayload): Promise<EmailSendResult> {
    if (!this.config.apiKey || !this.config.senderEmail) {
      return {
        delivered: false,
        provider: this.name,
        isMock: false,
        error: "Brevo API key or sender email is not configured",
      };
    }

    const content = buildOtpEmailContent(payload);
    const fetchFn = this.config.fetchImpl ?? fetch;

    try {
      const response = await fetchFn("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "api-key": this.config.apiKey,
        },
        body: JSON.stringify({
          sender: {
            email: this.config.senderEmail,
            name: this.config.senderName || "UniversalCloudBackend",
          },
          to: [{ email: payload.to }],
          subject: content.subject,
          textContent: content.text,
          htmlContent: content.html,
        }),
      });

      if (!response.ok) {
        return {
          delivered: false,
          provider: this.name,
          isMock: false,
          error: `Brevo HTTP ${response.status}`,
        };
      }

      const data = (await response.json()) as { messageId?: string };
      return {
        delivered: true,
        provider: this.name,
        messageId: data.messageId,
        isMock: false,
      };
    } catch (err) {
      return {
        delivered: false,
        provider: this.name,
        isMock: false,
        error: err instanceof Error ? err.message : "Brevo network error",
      };
    }
  }
}

/**
 * Local/Test Mock Email Provider.
 * ONLY permitted in local/test environments. Stores messages in memory for
 * automated testing without claiming real cloud delivery.
 */
export interface RecordedMockEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  code: string;
  sentAt: string;
}

export class MockEmailProvider implements EmailProvider {
  readonly name = "mock";
  readonly isMock = true;
  public readonly inbox: RecordedMockEmail[] = [];

  async sendOtpEmail(payload: OtpEmailPayload): Promise<EmailSendResult> {
    const content = buildOtpEmailContent(payload);
    const messageId = `mock_${Date.now()}_${this.inbox.length + 1}`;
    this.inbox.push({
      to: payload.to,
      subject: content.subject,
      text: content.text,
      html: content.html,
      code: payload.code,
      sentAt: new Date().toISOString(),
    });
    return {
      delivered: true,
      provider: this.name,
      messageId,
      isMock: true,
      remainingDailyQuota: 100 - this.inbox.length,
    };
  }

  getLatestFor(email: string): RecordedMockEmail | undefined {
    for (let i = this.inbox.length - 1; i >= 0; i--) {
      if (this.inbox[i]!.to.toLowerCase() === email.toLowerCase()) {
        return this.inbox[i];
      }
    }
    return undefined;
  }

  clear(): void {
    this.inbox.length = 0;
  }
}
