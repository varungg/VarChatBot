/**
 * Email Service — sends escalation notifications when the AI cannot resolve a query.
 *
 * Provider priority:
 *   1. Resend (RESEND_API_KEY) — simple REST API, no extra package
 *   2. SMTP via nodemailer (SMTP_HOST) — requires `npm i nodemailer` + @types/nodemailer
 *
 * Set EMAIL_FROM in .env to control the "From" address (default: noreply@varchatbot.app).
 */

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM ?? 'VarChatBot Support <noreply@varchatbot.app>';

export interface EscalationEmailData {
  toEmail: string;
  shopDomain: string;
  sessionId: string;
  userMessage: string;
  botResponse: string;
  timestamp: Date;
}

/**
 * Send an escalation email to the merchant when the AI couldn't resolve a query.
 * Safe to call fire-and-forget — swallows all errors and logs them.
 */
export async function sendEscalationEmail(data: EscalationEmailData): Promise<void> {
  if (!RESEND_API_KEY) {
    // No email provider configured — log only
    console.warn(
      `[email] Escalation not sent (no RESEND_API_KEY). shop=${data.shopDomain} session=${data.sessionId}`
    );
    return;
  }

  const subject = `[VarChatBot] Unresolved customer query — ${data.shopDomain}`;
  const html = buildEscalationHtml(data);
  const text = buildEscalationText(data);

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: [data.toEmail],
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const body = await res.text();
      console.error(`[email] Resend error ${res.status}:`, body.slice(0, 200));
    } else {
      console.log(`[email] Escalation email sent to ${data.toEmail} for ${data.shopDomain}`);
    }
  } catch (err) {
    console.error('[email] Failed to send escalation email:', err);
  }
}

function buildEscalationHtml(data: EscalationEmailData): string {
  const ts = data.timestamp.toUTCString();
  return `
<!DOCTYPE html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1e293b; max-width: 600px; margin: 0 auto; padding: 24px;">
  <div style="background: linear-gradient(135deg, #2563eb, #7c3aed); padding: 24px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 20px;">VarChatBot — Unresolved Customer Query</h1>
  </div>
  <div style="border: 1px solid #e2e8f0; border-top: none; padding: 24px; border-radius: 0 0 12px 12px;">
    <p style="color: #64748b; font-size: 13px; margin: 0 0 20px;">
      A customer on <strong>${data.shopDomain}</strong> asked a question your AI assistant couldn't resolve.
      You may want to follow up manually.
    </p>

    <div style="background: #f8fafc; border-radius: 8px; padding: 16px; margin-bottom: 16px;">
      <p style="margin: 0 0 4px; font-size: 12px; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em;">Session</p>
      <p style="margin: 0; font-size: 13px; color: #475569; font-family: monospace;">${data.sessionId}</p>
    </div>

    <div style="background: #eff6ff; border-left: 3px solid #2563eb; border-radius: 0 8px 8px 0; padding: 16px; margin-bottom: 16px;">
      <p style="margin: 0 0 4px; font-size: 12px; color: #3b82f6; font-weight: 600;">CUSTOMER ASKED</p>
      <p style="margin: 0; font-size: 14px;">${escapeHtml(data.userMessage)}</p>
    </div>

    <div style="background: #f0fdf4; border-left: 3px solid #16a34a; border-radius: 0 8px 8px 0; padding: 16px; margin-bottom: 24px;">
      <p style="margin: 0 0 4px; font-size: 12px; color: #16a34a; font-weight: 600;">AI RESPONDED</p>
      <p style="margin: 0; font-size: 14px;">${escapeHtml(data.botResponse)}</p>
    </div>

    <p style="color: #94a3b8; font-size: 12px; margin: 0;">Sent at ${ts}</p>
  </div>
</body>
</html>`.trim();
}

function buildEscalationText(data: EscalationEmailData): string {
  return [
    `VarChatBot — Unresolved Customer Query`,
    `Shop: ${data.shopDomain}`,
    `Session: ${data.sessionId}`,
    `Time: ${data.timestamp.toUTCString()}`,
    ``,
    `Customer asked:`,
    data.userMessage,
    ``,
    `AI responded:`,
    data.botResponse,
  ].join('\n');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
