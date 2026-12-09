import { createHmac, timingSafeEqual } from 'node:crypto';
import { EVENT, THEMES, type ThemeId } from '../../shared/event-config';
import type { EmailConfigStatus } from '../../shared/types';
import { env } from '../env';

export interface RegistrationEmailInput {
  name: string;
  email: string;
  theme: ThemeId;
  ticketCode: string;
  passUrl: string;
}

export function isEmailConfigured(): boolean {
  return Boolean(env.resendApiKey && env.emailFrom);
}

/** The default Resend test sender can only mail the account owner. */
function usingTestSender(): boolean {
  return /onboarding@resend\.dev/i.test(env.emailFrom);
}

/**
 * Configuration status for the organiser console. Never includes the API key;
 * the sender address is not secret and the operator must see which one is live.
 */
export function emailConfigStatus(): EmailConfigStatus {
  const missing: string[] = [];
  if (!env.resendApiKey) missing.push('RESEND_API_KEY');
  if (!env.emailFrom) missing.push('EMAIL_FROM');
  if (usingTestSender()) missing.push('EMAIL_FROM (verified sender domain)');
  if (!env.publicBaseUrl) missing.push('PUBLIC_BASE_URL');
  return {
    configured: Boolean(env.resendApiKey && env.emailFrom),
    sender: env.emailFrom || null,
    usingTestSender: usingTestSender(),
    replyTo: env.emailReplyTo || null,
    webhookConfigured: Boolean(env.emailWebhookSecret),
    publicUrlConfigured: Boolean(env.publicBaseUrl),
    missing,
  };
}

const PALETTE: Record<ThemeId, { bg: string; panel: string; ink: string; accent: string; line: string }> = {
  sakura: { bg: '#100c0a', panel: '#181210', ink: '#f4ece0', accent: '#c0503f', line: 'rgba(244,236,224,0.18)' },
  midnight: { bg: '#05070c', panel: '#0b1018', ink: '#eef3fa', accent: '#d92b2b', line: 'rgba(238,243,250,0.18)' },
};

/**
 * Branded, lightweight email: one clear link to the personal pass (the pass
 * itself, with its QR and artwork, lives behind that link). No full-resolution
 * attachment, so delivery stays reliable at a burst and inboxes stay happy.
 */
export function buildEmail(input: RegistrationEmailInput): { html: string; text: string; subject: string } {
  const theme = THEMES[input.theme];
  const p = PALETTE[input.theme];
  const dress = EVENT.dressCode.map((item) => `${item.label} — ${item.value}`).join('  ·  ');
  const preheader = `Your AAGAAZ pass is ready. ${EVENT.dateLabel}, ${EVENT.time ?? ''} · ${EVENT.venue.hall}.`;

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AAGAAZ — ${escapeHtml(input.name)}</title></head>
<body style="margin:0;padding:0;background:${p.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${p.bg};">
  <tr><td align="center" style="padding:28px 16px;">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:${p.panel};border:1px solid ${p.line};">
      <tr><td style="padding:34px 34px 0 34px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="font-family:Georgia,'Times New Roman',serif;font-size:15px;letter-spacing:7px;color:${p.ink};">AAGAAZ</td>
          <td align="right" style="font-family:'Hiragino Mincho ProN',Georgia,serif;font-size:15px;color:${p.ink};opacity:0.7;">${EVENT.jp}</td>
        </tr></table>
        <div style="height:1px;background:${p.line};margin:18px 0 0 0;"></div>
      </td></tr>

      <tr><td style="padding:26px 34px 0 34px;">
        <div style="font-family:Helvetica,Arial,sans-serif;font-size:10px;letter-spacing:4px;color:${p.accent};text-transform:uppercase;">Invitation issued</div>
        <div style="font-family:Georgia,'Times New Roman',serif;font-size:34px;line-height:1.1;color:${p.ink};margin-top:14px;">${escapeHtml(input.name)}</div>
        <div style="font-family:Helvetica,Arial,sans-serif;font-size:13px;line-height:1.7;color:${p.ink};opacity:0.72;margin-top:12px;">
          Your pass to <strong style="font-weight:600;">${theme.name} — ${theme.place}</strong> is ready.
          Open it to see the invitation artwork and the QR code the organisers scan at the door.
        </div>
      </td></tr>

      <tr><td style="padding:24px 34px 0 34px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${p.line};border-bottom:1px solid ${p.line};">
          <tr>
            <td style="padding:14px 0;font-family:Helvetica,Arial,sans-serif;font-size:10px;letter-spacing:3px;color:${p.ink};opacity:0.5;width:34%;">DATE</td>
            <td style="padding:14px 0;font-family:Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:1px;color:${p.ink};">${EVENT.dateLabel} · ${EVENT.time ?? ''}</td>
          </tr>
          <tr>
            <td style="padding:14px 0;border-top:1px solid ${p.line};font-family:Helvetica,Arial,sans-serif;font-size:10px;letter-spacing:3px;color:${p.ink};opacity:0.5;">VENUE</td>
            <td style="padding:14px 0;border-top:1px solid ${p.line};font-family:Helvetica,Arial,sans-serif;font-size:13px;color:${p.ink};">${EVENT.venue.hall}<br><span style="opacity:0.6;">${EVENT.venue.line}</span></td>
          </tr>
          <tr>
            <td style="padding:14px 0;border-top:1px solid ${p.line};font-family:Helvetica,Arial,sans-serif;font-size:10px;letter-spacing:3px;color:${p.ink};opacity:0.5;">DRESS</td>
            <td style="padding:14px 0;border-top:1px solid ${p.line};font-family:Helvetica,Arial,sans-serif;font-size:13px;color:${p.ink};">${escapeHtml(dress)}</td>
          </tr>
          <tr>
            <td style="padding:14px 0;border-top:1px solid ${p.line};font-family:Helvetica,Arial,sans-serif;font-size:10px;letter-spacing:3px;color:${p.ink};opacity:0.5;">PASS</td>
            <td style="padding:14px 0;border-top:1px solid ${p.line};font-family:'Courier New',monospace;font-size:13px;letter-spacing:2px;color:${p.ink};">${input.ticketCode}</td>
          </tr>
        </table>
      </td></tr>

      <tr><td style="padding:28px 34px 0 34px;">
        <a href="${input.passUrl}" style="display:inline-block;background:${p.accent};color:#120b09;text-decoration:none;font-family:Helvetica,Arial,sans-serif;font-size:11px;letter-spacing:4px;padding:16px 26px;text-transform:uppercase;">Open your pass</a>
        <div style="font-family:Helvetica,Arial,sans-serif;font-size:11px;line-height:1.7;color:${p.ink};opacity:0.55;margin-top:14px;">
          Download the invitation as PNG or print-ready PDF from the pass page. Keep this link to yourself — it is the pass.
        </div>
      </td></tr>

      <tr><td style="padding:30px 34px 34px 34px;">
        <div style="height:1px;background:${p.line};margin-bottom:16px;"></div>
        <div style="font-family:Helvetica,Arial,sans-serif;font-size:10px;letter-spacing:2px;line-height:1.9;color:${p.ink};opacity:0.45;text-transform:uppercase;">
          ${EVENT.tagline} · ${EVENT.venue.place}, ${EVENT.venue.city}<br>
          ${EVENT.hosts}<br>
          Issued to ${escapeHtml(input.name)} — one admission, one person.
        </div>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;

  const text = [
    'AAGAAZ — THE BEGINNING',
    '',
    `Hello ${input.name},`,
    '',
    `Your invitation has been issued for ${theme.name} — ${theme.place}.`,
    '',
    `DATE   ${EVENT.dateLabel}`,
    `TIME   ${EVENT.time ?? ''}`,
    `VENUE  ${EVENT.venue.hall}, ${EVENT.venue.line}`,
    `DRESS  ${dress}`,
    `PASS   ${input.ticketCode}`,
    '',
    `Open your pass: ${input.passUrl}`,
    '',
    'Present the QR code at the gate. One admission, one person.',
    `${EVENT.hosts}`,
  ].join('\n');

  return { html, text, subject: `AAGAAZ — your pass for ${EVENT.dateLabel}` };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export type SendResult =
  | { status: 'sent'; id: string }
  | { status: 'disabled' }
  | { status: 'failed'; error: string };

/**
 * Sends through Resend's HTTP API. Never throws: the caller records the
 * outcome so registration is not lost when email is unavailable.
 */
export async function sendRegistrationEmail(input: RegistrationEmailInput): Promise<SendResult> {
  if (!isEmailConfigured()) return { status: 'disabled' };

  const { html, text, subject } = buildEmail(input);
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.emailFrom,
        to: [input.email],
        subject,
        html,
        text,
        ...(env.emailReplyTo ? { reply_to: env.emailReplyTo } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return { status: 'failed', error: `${response.status} ${body.slice(0, 300)}`.trim() };
    }
    const payload = (await response.json().catch(() => ({}))) as { id?: string };
    return { status: 'sent', id: payload.id ?? 'unknown' };
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : 'Email request failed' };
  }
}

/**
 * A deliberately small message for the organiser "send test email" action.
 * It proves the key, sender and API path work. It never contains a pass link
 * or a bearer token. Provider acceptance is not delivery.
 */
export async function sendTestEmail(to: string): Promise<SendResult> {
  if (!isEmailConfigured()) return { status: 'disabled' };
  const text = [
    'AAGAAZ — email test',
    '',
    `This message was sent from ${env.emailFrom}.`,
    `Time: ${new Date().toISOString()}`,
    '',
    'If you can read this, the provider accepted mail from this deployment.',
    'Delivery to the inbox is confirmed only by a provider webhook event.',
  ].join('\n');
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;line-height:1.6;color:#191211;">
    <p style="letter-spacing:5px;font-size:12px;">AAGAAZ</p>
    <p><strong>Email test</strong></p>
    <p>This message was sent from ${escapeHtml(env.emailFrom)}.</p>
    <p>If you can read this, the provider accepted mail from this deployment.</p>
    <p style="font-size:12px;opacity:0.6;">Delivery to the inbox is confirmed only by a provider webhook event.</p>
  </div>`;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.emailFrom,
        to: [to],
        subject: 'AAGAAZ — email test',
        html,
        text,
        ...(env.emailReplyTo ? { reply_to: env.emailReplyTo } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return { status: 'failed', error: `${response.status} ${body.slice(0, 300)}`.trim() };
    }
    const payload = (await response.json().catch(() => ({}))) as { id?: string };
    return { status: 'sent', id: payload.id ?? 'unknown' };
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : 'Email request failed' };
  }
}

/**
 * Svix signature (used by Resend webhooks):
 *   signed content = `${id}.${timestamp}.${body}`
 *   signature      = base64(HMAC-SHA256(base64decode(secret), signed content))
 * Multiple space-separated signatures may be sent; any match is accepted.
 */
export function verifyWebhookSignature(
  headers: { id: string; timestamp: string; signature: string },
  body: string,
  secret: string,
): boolean {
  if (!headers.id || !headers.timestamp || !headers.signature) return false;
  const timestamp = Number(headers.timestamp);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) return false;

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key)
    .update(`${headers.id}.${headers.timestamp}.${body}`)
    .digest();
  const candidates = headers.signature.split(' ').map((part) => part.split(',')[1]).filter(Boolean);
  return candidates.some((candidate) => {
    try {
      const provided = Buffer.from(candidate, 'base64');
      return provided.length === expected.length && timingSafeEqual(provided, expected);
    } catch {
      return false;
    }
  });
}
