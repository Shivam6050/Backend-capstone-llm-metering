/**
 * Production Email Service
 *
 * Uses Nodemailer with SMTP for sending transactional emails.
 *
 * Configuration (via environment variables):
 *   EMAIL_HOST    - SMTP host (e.g. smtp.gmail.com, smtp.resend.com)
 *   EMAIL_PORT    - SMTP port (default: 587 for TLS, 465 for SSL)
 *   EMAIL_SECURE  - 'true' for SSL/port 465, 'false' for TLS/STARTTLS
 *   EMAIL_USER    - SMTP username / email address
 *   EMAIL_PASS    - SMTP password or app password
 *   EMAIL_FROM    - Sender name + address (e.g. "FlyRank AI <no-reply@flyrank.ai>")
 *
 * In development (EMAIL_HOST not set): logs reset token to console only. No email sent.
 */

import nodemailer, { type Transporter } from 'nodemailer';

const isEmailConfigured =
  !!process.env.EMAIL_HOST &&
  !!process.env.EMAIL_USER &&
  !!process.env.EMAIL_PASS;

let transporter: Transporter | null = null;

if (isEmailConfigured) {
  transporter = nodemailer.createTransport({
    host: process.env.EMAIL_HOST,
    port: parseInt(process.env.EMAIL_PORT || '587', 10),
    secure: process.env.EMAIL_SECURE === 'true',
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
    tls: {
      rejectUnauthorized: process.env.NODE_ENV === 'production',
    },
  });
}

const FROM_ADDRESS = process.env.EMAIL_FROM || 'LLM Meter <no-reply@flyrank.ai>';

function resetOrigin(): string | undefined {
  const production = process.env.NODE_ENV === 'production';
  const vercelHost = process.env.VERCEL_ENV === 'preview'
    ? process.env.VERCEL_URL : process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  const base = process.env.APP_BASE_URL || (vercelHost ? 'https://' + vercelHost : undefined)
    || (production ? undefined : 'http://localhost:3000');
  if (!base) return;
  try {
    const url = new URL(base);
    if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return;
    if (production && (url.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return;
    return url.origin;
  } catch { return; }
}

export function recoveryAvailable() {
  return Boolean(resetOrigin()) && (process.env.NODE_ENV !== 'production' || Boolean(transporter));
}

export interface SendPasswordResetEmailParams {
  toEmail: string;
  toName: string;
  resetToken: string;
}

export async function sendPasswordResetEmail(params: SendPasswordResetEmailParams): Promise<void> {
  const { toEmail, toName, resetToken } = params;
  const origin = resetOrigin();
  if (!origin || (!transporter && process.env.NODE_ENV === 'production')) throw Error('Password recovery is unavailable');
  const resetLink = new URL('/reset-password', origin);
  resetLink.searchParams.set('token', resetToken);
  const resetUrl = resetLink.href;

  const safeName = toName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const subject = 'Reset your LLM Meter password';
  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #0f172a; color: #e2e8f0; border-radius: 12px;">
      <h2 style="color: #6366f1; font-size: 20px; margin-bottom: 8px;">🔐 Password Reset Request</h2>
      <p style="color: #94a3b8; font-size: 14px; margin-bottom: 24px;">
        Hi <strong style="color: #e2e8f0;">${safeName}</strong>, we received a request to reset your LLM Meter account password.
      </p>

      <a href="${resetUrl}"
        style="display: inline-block; background: #4f46e5; color: #ffffff; font-size: 14px; font-weight: 700;
               padding: 12px 28px; border-radius: 8px; text-decoration: none; margin-bottom: 24px;">
        Reset Password
      </a>

      <p>Already on the reset screen? Paste this code: <code>${resetToken}</code></p>

      <p style="color: #64748b; font-size: 12px;">
        This link expires in <strong>1 hour</strong>.
        If you did not request this, please ignore this email — your password will not be changed.
      </p>

      <hr style="border-color: #1e293b; margin: 20px 0;" />
      <p style="color: #475569; font-size: 11px;">
        LLM Meter<br/>
        If the button above doesn't work, copy and paste this link:<br/>
        <span style="color: #6366f1; word-break: break-all;">${resetUrl}</span>
      </p>
    </div>
  `;

  const textBody = `
Hi ${toName},

You requested a password reset for your LLM Meter account.

Reset your password by clicking this link (valid for 1 hour):
${resetUrl}

Or paste this code into the reset screen: ${resetToken}

If you didn't request this, please ignore this email.

— LLM Meter
  `.trim();

  if (!isEmailConfigured || !transporter) {
    // Development-only recovery link.
    console.log('\n' + '─'.repeat(60));
    console.log('[Email - DEV MODE] Password Reset Email would be sent:');
    console.log(`  To:    ${toName} <${toEmail}>`);
    console.log(`  Token: ${resetToken}`);
    console.log(`  URL:   ${resetUrl}`);
    console.log('─'.repeat(60) + '\n');
    return;
  }

  // Production: send real email
  await transporter.sendMail({
    from: FROM_ADDRESS,
    to: { name: toName, address: toEmail },
    subject,
    text: textBody,
    html: htmlBody,
  });


}
