/**
 * UniversalCloudBackend — Protected Google Apps Script MailApp Relay
 *
 * SECURITY DESIGN:
 * - Deployed as Web App ("Execute as: Me", "Who has access: Anyone") so that
 *   Cloudflare Workers can POST directly via HTTPS without interactive Google login.
 * - NEVER an open unauthenticated relay:
 *   1. Every request MUST carry a valid HMAC-SHA256 signature computed with
 *      Script Property `UCB_SHARED_SECRET`.
 *   2. Timestamp MUST be within +/- 120 seconds. A script lock and durable
 *      signature reservations reject replays and enforce a per-recipient cooldown.
 *   3. Recipient email MUST match Script Property `UCB_ALLOWED_RECIPIENTS`
 *      (comma-separated allowlist, e.g., your Hotmail address).
 *   4. Checks `MailApp.getRemainingDailyQuota()` before sending; stops safely
 *      if quota is exhausted rather than failing unpredictably.
 *   5. Never logs OTP code or email body.
 *
 * REQUIRED SCRIPT PROPERTIES (Project Settings -> Script Properties):
 * - UCB_SHARED_SECRET      : 64-char random hex secret (same as APPS_SCRIPT_SHARED_SECRET)
 * - UCB_ALLOWED_RECIPIENTS : Comma-separated allowed emails (e.g. yourname@hotmail.com)
 * - UCB_MIN_QUOTA_RESERVE  : Optional integer reserve (default 5)
 */

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: "Empty request body" });
    }

    var props = PropertiesService.getScriptProperties();
    var sharedSecret = props.getProperty("UCB_SHARED_SECRET");
    var allowedCsv = props.getProperty("UCB_ALLOWED_RECIPIENTS") || "";
    var minReserve = parseInt(props.getProperty("UCB_MIN_QUOTA_RESERVE") || "5", 10);

    if (!sharedSecret || sharedSecret.length < 32) {
      return jsonResponse({ ok: false, error: "Relay secret not configured" });
    }

    var payload = JSON.parse(e.postData.contents);
    var providedSig = String(payload.signature || "");
    var timestamp = String(payload.timestamp || "");

    // 1. Timestamp replay window check (+/- 120s)
    var nowSec = Math.floor(Date.now() / 1000);
    var reqSec = parseInt(timestamp, 10);
    if (!/^\d{10}$/.test(timestamp) || Math.abs(nowSec - reqSec) > 120) {
      return jsonResponse({ ok: false, error: "Request timestamp outside allowed window" });
    }

    // 2. Verify HMAC-SHA256 over canonical payload (without signature field)
    var canonicalBody = JSON.stringify({
      to: payload.to,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
      timestamp: timestamp,
    });
    var expectedSig = computeHmacSha256Hex(sharedSecret, timestamp + "." + canonicalBody);
    if (!constantTimeEquals(providedSig, expectedSig)) {
      return jsonResponse({ ok: false, error: "Invalid HMAC signature" });
    }

    // 3. Enforce strict recipient allowlist
    var toEmail = String(payload.to || "").trim().toLowerCase();
    var allowedList = allowedCsv
      .split(",")
      .map(function (s) {
        return s.trim().toLowerCase();
      })
      .filter(Boolean);

    if (allowedList.length === 0 || allowedList.indexOf(toEmail) === -1) {
      return jsonResponse({ ok: false, error: "Recipient email is not in server allowlist" });
    }

    // Reserve the signature before delivery. Keep it until the signed timestamp expires.
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) {
      return jsonResponse({ ok: false, error: "Relay busy" });
    }
    try {
      var replayKey = "UCB_REPLAY_" + expectedSig;
      var recipientKey = "UCB_COOLDOWN_" + computeHmacSha256Hex(sharedSecret, toEmail);
      var stored = props.getProperties();
      Object.keys(stored).forEach(function (key) {
        if (/^UCB_(REPLAY|COOLDOWN)_/.test(key) && Number(stored[key]) < nowSec) {
          props.deleteProperty(key);
        }
      });
      if (Number(stored[replayKey]) >= nowSec || Number(stored[recipientKey]) >= nowSec) {
        return jsonResponse({ ok: false, error: "Duplicate request or recipient cooldown" });
      }
      props.setProperty(replayKey, String(reqSec + 120));
      props.setProperty(recipientKey, String(nowSec + 59));
    } finally {
      lock.releaseLock();
    }

    // 4. Enforce free MailApp daily quota safety reserve
    var remaining = MailApp.getRemainingDailyQuota();
    if (remaining <= minReserve) {
      return jsonResponse({
        ok: false,
        error: "Google Apps Script daily email quota exhausted",
        remainingQuota: remaining,
      });
    }

    // 5. Send email via MailApp (never log body/code)
    MailApp.sendEmail({
      to: toEmail,
      subject: String(payload.subject || "Login Verification Code"),
      body: String(payload.text || ""),
      htmlBody: String(payload.html || ""),
    });

    return jsonResponse({
      ok: true,
      messageId: "gas_" + Date.now(),
      remainingQuota: MailApp.getRemainingDailyQuota(),
    });
  } catch (err) {
    // Log generic error only; never log payload or OTP
    console.error("MailApp relay error");
    return jsonResponse({ ok: false, error: "Internal relay error" });
  }
}

function doGet() {
  return jsonResponse({
    ok: false,
    error: "Method not allowed. Authenticated POST required.",
  });
}

function computeHmacSha256Hex(secret, message) {
  var sigBytes = Utilities.computeHmacSha256Signature(
    message,
    secret,
    Utilities.Charset.UTF_8
  );
  return sigBytes
    .map(function (byte) {
      var v = byte < 0 ? byte + 256 : byte;
      return ("0" + v.toString(16)).slice(-2);
    })
    .join("");
}

function constantTimeEquals(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
