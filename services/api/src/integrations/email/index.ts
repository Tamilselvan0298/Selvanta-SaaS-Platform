import nodemailer from "nodemailer";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";

export interface EmailMessagePayload {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  fromName?: string;
}

export interface EmailSendResult {
  sent: boolean;
  provider: "smtp" | "resend" | "unconfigured" | "custom";
  error?: string;
}

export type EmailSender = (payload: EmailMessagePayload) => Promise<EmailSendResult>;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatPaiseInr(paise: bigint | string): string {
  const value = typeof paise === "bigint" ? paise : BigInt(paise);
  const rupees = value / 100n;
  const rem = value % 100n;
  const formatted = rupees.toLocaleString("en-IN");
  return rem === 0n ? `₹${formatted}` : `₹${formatted}.${rem.toString().padStart(2, "0")}`;
}

function buildFromHeader(fromName?: string): string {
  const configured = env.EMAIL_FROM.trim();
  const smtpUser = env.SMTP_USER?.trim();

  // Extract raw email address from "Name <addr@domain>" if present
  const emailMatch = configured.match(/<([^>]+)>/);
  const rawAddress = emailMatch?.[1] ?? (configured.includes("@") ? configured : smtpUser);
  const address =
    smtpUser && env.SMTP_HOST?.includes("gmail") ? smtpUser : rawAddress || "no-reply@selvanta.in";

  if (fromName) {
    const safeName = fromName.replace(/[\r\n"<>]/g, "").trim();
    return `"${safeName}" <${address}>`;
  }
  return configured.includes("<") ? configured : `"SELVANTA Commerce" <${address}>`;
}

export async function sendTransactionalEmail(
  payload: EmailMessagePayload,
): Promise<EmailSendResult> {
  const smtpHost = env.SMTP_HOST?.trim();
  const smtpUser = env.SMTP_USER?.trim();
  const smtpPass = env.SMTP_PASS?.trim();
  const resendKey = env.RESEND_API_KEY?.trim();

  const from = buildFromHeader(payload.fromName);

  // Priority 1: Standard SMTP (e.g., Gmail App Password, Zoho, Brevo, AWS SES)
  if (smtpHost && smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE === "true" || env.SMTP_PORT === 465,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });

      await transporter.sendMail({
        from,
        to: payload.to,
        replyTo: payload.replyTo,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      });

      logger.info(
        { to: payload.to, subject: payload.subject, provider: "smtp" },
        "Email delivered",
      );
      return { sent: true, provider: "smtp" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "SMTP send failed";
      logger.error({ to: payload.to, subject: payload.subject, err: message }, "SMTP email failed");
      return { sent: false, provider: "smtp", error: message };
    }
  }

  // Priority 2: Resend REST API (free 3,000 emails/month)
  if (resendKey) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [payload.to],
          reply_to: payload.replyTo,
          subject: payload.subject,
          html: payload.html,
          text: payload.text,
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        logger.error(
          { to: payload.to, status: response.status, body: errText },
          "Resend email failed",
        );
        return { sent: false, provider: "resend", error: `HTTP ${response.status}` };
      }

      logger.info(
        { to: payload.to, subject: payload.subject, provider: "resend" },
        "Email delivered",
      );
      return { sent: true, provider: "resend" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Resend request failed";
      logger.error({ to: payload.to, err: message }, "Resend email error");
      return { sent: false, provider: "resend", error: message };
    }
  }

  logger.warn(
    { to: payload.to, subject: payload.subject },
    "Email skipped: configure SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY in services/api/.env to send live emails",
  );
  return { sent: false, provider: "unconfigured" };
}

export async function sendClientOnboardingWelcomeEmail(
  params: {
    ownerName: string;
    ownerEmail: string;
    storeName: string;
    planName: string;
    billingCycle: string;
    amountPaise: string;
    storefrontUrl: string;
    merchantLoginUrl: string;
    passwordSetupLink: string;
  },
  sender: EmailSender = sendTransactionalEmail,
): Promise<EmailSendResult> {
  const safeName = escapeHtml(params.ownerName);
  const safeStore = escapeHtml(params.storeName);
  const safePlan = escapeHtml(params.planName);
  const safeEmail = escapeHtml(params.ownerEmail);
  const formattedAmount = formatPaiseInr(params.amountPaise);

  const subject = `Welcome to SELVANTA — Set your password for ${params.storeName}`;
  const text = [
    `Hello ${params.ownerName},`,
    "",
    `Your SELVANTA ${params.planName} (${params.billingCycle}) subscription (${formattedAmount}) is active and your store "${params.storeName}" has been provisioned.`,
    "",
    `Login Email (Username): ${params.ownerEmail}`,
    `Step 1 - Set Your Private Password (one-time secure link): ${params.passwordSetupLink}`,
    `Step 2 - Open Merchant Dashboard: ${params.merchantLoginUrl}`,
    `Your Storefront URL: ${params.storefrontUrl}`,
    "",
    "Upload your logo, hero banner, and products inside your dashboard, then click Publish Store to go live.",
    "",
    "— SELVANTA Commerce Platform",
  ].join("\n");

  const html = `
  <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#0b051d;color:#f8fafc;border-radius:16px;">
    <p style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#fbbf24;margin:0;">SELVANTA Commerce Platform</p>
    <h1 style="font-size:24px;margin:12px 0 8px;color:#ffffff;">Welcome, ${safeName}!</h1>
    <p style="font-size:14px;line-height:1.6;color:#cbd5e1;">
      Your <strong>${safePlan}</strong> subscription (${escapeHtml(params.billingCycle)} · ${formattedAmount}) is verified and your online store <strong>${safeStore}</strong> is ready.
    </p>
    <div style="background:#150933;border:1px solid #3b1d7a;border-radius:12px;padding:16px;margin:20px 0;">
      <p style="margin:0 0 6px;font-size:13px;color:#94a3b8;">Login Username (Email):</p>
      <p style="margin:0 0 12px;font-size:15px;font-weight:bold;color:#ffffff;">${safeEmail}</p>
      <p style="margin:0 0 6px;font-size:13px;color:#94a3b8;">Your Storefront URL:</p>
      <p style="margin:0;font-size:14px;color:#c4b5fd;">${escapeHtml(params.storefrontUrl)}</p>
    </div>
    <p style="margin:24px 0;">
      <a href="${escapeHtml(params.passwordSetupLink)}" style="display:inline-block;background:#f59e0b;color:#0f172a;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:999px;font-size:14px;">
        Step 1: Set Your Password →
      </a>
    </p>
    <p style="font-size:13px;color:#cbd5e1;">
      After setting your password, sign into your Merchant Dashboard here:<br/>
      <a href="${escapeHtml(params.merchantLoginUrl)}" style="color:#a78bfa;">${escapeHtml(params.merchantLoginUrl)}</a>
    </p>
  </div>`;

  return sender({
    to: params.ownerEmail,
    subject,
    text,
    html,
    fromName: "SELVANTA Onboarding",
  });
}

export async function sendPlatformNewSubscriberAlertEmail(
  params: {
    adminEmail: string;
    ownerName: string;
    ownerEmail: string;
    ownerPhone: string;
    storeName: string;
    storeSlug: string;
    planName: string;
    billingCycle: string;
    amountPaise: string;
  },
  sender: EmailSender = sendTransactionalEmail,
): Promise<EmailSendResult> {
  const formattedAmount = formatPaiseInr(params.amountPaise);
  const subject = `[SELVANTA] New ${params.planName} subscriber: ${params.storeName} (${formattedAmount})`;
  const text = `New SELVANTA store purchased!\nStore: ${params.storeName} (${params.storeSlug})\nOwner: ${params.ownerName} <${params.ownerEmail}> | ${params.ownerPhone}\nPlan: ${params.planName} (${params.billingCycle}) — ${formattedAmount}`;
  const html = `
  <div style="font-family:Arial,sans-serif;max-width:560px;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">
    <h2 style="margin:0 0 12px;color:#4c1d95;">New SELVANTA Subscription Purchased</h2>
    <p><strong>Store:</strong> ${escapeHtml(params.storeName)} (<code>${escapeHtml(params.storeSlug)}</code>)</p>
    <p><strong>Owner:</strong> ${escapeHtml(params.ownerName)} (${escapeHtml(params.ownerEmail)} · ${escapeHtml(params.ownerPhone)})</p>
    <p><strong>Plan:</strong> ${escapeHtml(params.planName)} (${escapeHtml(params.billingCycle)}) — <strong>${formattedAmount}</strong></p>
  </div>`;

  return sender({
    to: params.adminEmail,
    subject,
    text,
    html,
    replyTo: params.ownerEmail,
    fromName: "SELVANTA Platform Alerts",
  });
}

export interface OrderEmailContext {
  storeName: string;
  storeSupportEmail?: string | null;
  orderNumber: string;
  paymentMethod: "COD" | "ONLINE";
  customerName: string;
  customerEmail?: string | null;
  customerPhone: string;
  shippingAddress: string;
  totalPaise: string;
  items: Array<{
    productName: string;
    quantity: number;
    lineTotalPaise: string;
  }>;
}

export async function sendStoreOrderNotifications(
  ctx: OrderEmailContext,
  sender: EmailSender = sendTransactionalEmail,
): Promise<{ customerEmailSent: boolean; storeEmailSent: boolean }> {
  const totalFormatted = formatPaiseInr(ctx.totalPaise);
  const paymentLabel =
    ctx.paymentMethod === "ONLINE" ? "Paid Online (Razorpay)" : "Cash on Delivery (COD)";

  const itemLinesText = ctx.items
    .map(
      (item) => `- ${item.productName} x ${item.quantity}: ${formatPaiseInr(item.lineTotalPaise)}`,
    )
    .join("\n");

  const itemRowsHtml = ctx.items
    .map(
      (item) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #eee;">${escapeHtml(item.productName)} &times; ${item.quantity}</td><td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;font-weight:bold;">${formatPaiseInr(item.lineTotalPaise)}</td></tr>`,
    )
    .join("");

  let customerEmailSent = false;
  let storeEmailSent = false;

  // 1. Customer Order Confirmation Email (branded with that store's name + Reply-To store's support email)
  if (ctx.customerEmail) {
    const subject = `Order Confirmed (${ctx.orderNumber}) — ${ctx.storeName}`;
    const text = [
      `Hi ${ctx.customerName},`,
      "",
      `Thank you for shopping with ${ctx.storeName}! Your order ${ctx.orderNumber} is confirmed.`,
      `Payment: ${paymentLabel}`,
      "",
      "Items:",
      itemLinesText,
      "",
      `Total: ${totalFormatted}`,
      `Shipping Address: ${ctx.shippingAddress}`,
      ctx.storeSupportEmail
        ? `\nQuestions? Reply to this email or contact ${ctx.storeSupportEmail}.`
        : "",
    ].join("\n");

    const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:14px;color:#111827;">
      <p style="font-size:12px;text-transform:uppercase;letter-spacing:1.5px;color:#7b1e3c;margin:0;">${escapeHtml(ctx.storeName)}</p>
      <h1 style="font-size:22px;margin:8px 0;">Order Confirmed!</h1>
      <p style="font-size:14px;color:#4b5563;">Hi ${escapeHtml(ctx.customerName)}, thank you for your order <strong>${escapeHtml(ctx.orderNumber)}</strong> (${escapeHtml(paymentLabel)}).</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">${itemRowsHtml}</table>
      <p style="font-size:16px;font-weight:bold;text-align:right;">Total: ${totalFormatted}</p>
      <p style="font-size:13px;color:#4b5563;background:#f9fafb;padding:12px;border-radius:8px;">
        <strong>Delivery Address:</strong><br/>${escapeHtml(ctx.shippingAddress)}
      </p>
    </div>`;

    const res = await sender({
      to: ctx.customerEmail,
      subject,
      text,
      html,
      replyTo: ctx.storeSupportEmail ?? undefined,
      fromName: ctx.storeName,
    });
    customerEmailSent = res.sent;
  }

  // 2. Store Contact / Owner New Order Alert Email
  if (ctx.storeSupportEmail) {
    const subject = `[New Order ${ctx.orderNumber}] ${totalFormatted} — ${ctx.storeName}`;
    const text = [
      `You received a new order on ${ctx.storeName}!`,
      `Order Number: ${ctx.orderNumber}`,
      `Payment: ${paymentLabel}`,
      `Customer: ${ctx.customerName} (${ctx.customerPhone}${ctx.customerEmail ? ` · ${ctx.customerEmail}` : ""})`,
      `Address: ${ctx.shippingAddress}`,
      "",
      "Items:",
      itemLinesText,
      "",
      `Total: ${totalFormatted}`,
    ].join("\n");

    const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:14px;color:#111827;">
      <p style="font-size:12px;text-transform:uppercase;letter-spacing:1.5px;color:#059669;margin:0;">New Order Received · ${escapeHtml(ctx.storeName)}</p>
      <h2 style="margin:8px 0;">Order ${escapeHtml(ctx.orderNumber)} — ${totalFormatted}</h2>
      <p style="font-size:14px;color:#374151;"><strong>Payment:</strong> ${escapeHtml(paymentLabel)}</p>
      <p style="font-size:14px;color:#374151;"><strong>Customer:</strong> ${escapeHtml(ctx.customerName)} · ${escapeHtml(ctx.customerPhone)} ${ctx.customerEmail ? `(${escapeHtml(ctx.customerEmail)})` : ""}</p>
      <p style="font-size:14px;color:#374151;"><strong>Shipping Address:</strong> ${escapeHtml(ctx.shippingAddress)}</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">${itemRowsHtml}</table>
      <p style="font-size:16px;font-weight:bold;text-align:right;">Order Total: ${totalFormatted}</p>
    </div>`;

    const res = await sender({
      to: ctx.storeSupportEmail,
      subject,
      text,
      html,
      replyTo: ctx.customerEmail ?? undefined,
      fromName: `${ctx.storeName} Orders`,
    });
    storeEmailSent = res.sent;
  }

  return { customerEmailSent, storeEmailSent };
}

export async function sendStoreContactInquiryEmail(
  params: {
    storeName: string;
    storeSupportEmail: string;
    senderName: string;
    senderEmail: string;
    senderPhone?: string | null;
    message: string;
  },
  sender: EmailSender = sendTransactionalEmail,
): Promise<EmailSendResult> {
  const subject = `[Store Inquiry] Message from ${params.senderName} — ${params.storeName}`;
  const text = [
    `New customer inquiry received for ${params.storeName}:`,
    `Name: ${params.senderName}`,
    `Email: ${params.senderEmail}`,
    params.senderPhone ? `Phone: ${params.senderPhone}` : "",
    "",
    "Message:",
    params.message,
  ]
    .filter(Boolean)
    .join("\n");

  const html = `
  <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:14px;color:#111827;">
    <p style="font-size:12px;text-transform:uppercase;letter-spacing:1.5px;color:#7c3aed;margin:0;">Customer Inquiry · ${escapeHtml(params.storeName)}</p>
    <h2 style="margin:8px 0 12px;">Message from ${escapeHtml(params.senderName)}</h2>
    <p style="font-size:13px;color:#4b5563;"><strong>Email:</strong> ${escapeHtml(params.senderEmail)}${params.senderPhone ? ` · <strong>Phone:</strong> ${escapeHtml(params.senderPhone)}` : ""}</p>
    <div style="margin-top:14px;padding:14px;background:#f8fafc;border-radius:10px;font-size:14px;white-space:pre-line;">${escapeHtml(params.message)}</div>
  </div>`;

  return sender({
    to: params.storeSupportEmail,
    subject,
    text,
    html,
    replyTo: params.senderEmail,
    fromName: `${params.storeName} Contact`,
  });
}
