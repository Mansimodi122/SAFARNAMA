import { config } from "../config.js";

/**
 * OTP & Password-Reset Delivery Adapter.
 * - Uses Twilio SMS API if TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER are set.
 * - Uses generic OTP webhook if OTP_PROVIDER_URL and OTP_PROVIDER_API_KEY are set.
 * - Otherwise operates via server-side callback/stub without leaking codes in HTTP responses.
 */
export function getOtpProviderStatus() {
  if (config.twilioAccountSid && config.twilioAuthToken && config.twilioFromNumber) {
    return { configured: true, mode: "Twilio SMS OTP" };
  }
  if (config.otpProviderUrl && config.otpProviderApiKey) {
    return { configured: true, mode: "Custom OTP Webhook" };
  }
  return { configured: false, mode: "Unconfigured (requires OTP_PROVIDER_URL or Twilio env credentials)" };
}

export async function sendPasswordResetOtp({ username, phone, code, expiresAt, onPasswordReset }) {
  if (typeof onPasswordReset === "function") {
    await onPasswordReset({ username, phone, code, expiresAt });
    return { delivered: true, channel: "hook" };
  }

  if (config.twilioAccountSid && config.twilioAuthToken && config.twilioFromNumber && phone) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.twilioAccountSid)}/Messages.json`;
      const body = new URLSearchParams({
        To: phone,
        From: config.twilioFromNumber,
        Body: `Safarnama password reset code for ${username}: ${code}. Valid for 15 minutes.`
      });
      const authHeader = Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString("base64");
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Basic ${authHeader}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: body.toString(),
        signal: controller.signal
      });
      if (res.ok) return { delivered: true, channel: "twilio" };
    } finally {
      clearTimeout(timer);
    }
  }

  if (config.otpProviderUrl && config.otpProviderApiKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(config.otpProviderUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.otpProviderApiKey}`,
          "x-api-key": config.otpProviderApiKey
        },
        body: JSON.stringify({ username, phone, code, expiresAt, purpose: "password_reset" }),
        signal: controller.signal
      });
      if (res.ok) return { delivered: true, channel: "webhook" };
    } finally {
      clearTimeout(timer);
    }
  }

  return { delivered: false, channel: "unconfigured" };
}
