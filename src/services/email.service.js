import { prisma } from '../config/database.js';
import { env } from '../config/env.js';

let testTransporterOverride = null;

export const setEmailTransporterOverride = (transporter) => {
  testTransporterOverride = transporter || null;
};

export const resetEmailTransporterOverride = () => {
  testTransporterOverride = null;
};

export const resolveSmtpCredentials = () => {
  const host = String(process.env.EMAIL_HOST || process.env.SMTP_HOST || env.EMAIL_HOST || env.SMTP_HOST || '').trim();
  const port = Number(process.env.EMAIL_PORT || process.env.SMTP_PORT || env.EMAIL_PORT || env.SMTP_PORT || 587) || 587;
  const user = String(process.env.EMAIL_USER || process.env.SMTP_USER || env.EMAIL_USER || env.SMTP_USER || '').trim();
  const password = String(
    process.env.EMAIL_PASSWORD || process.env.SMTP_PASSWORD || env.EMAIL_PASSWORD || env.SMTP_PASSWORD || ''
  );
  const fromEmail = String(
    process.env.EMAIL_FROM ||
      process.env.SMTP_FROM_EMAIL ||
      env.EMAIL_FROM ||
      env.SMTP_FROM_EMAIL ||
      user ||
      ''
  ).trim();
  const fromName = String(
    process.env.EMAIL_FROM_NAME || env.EMAIL_FROM_NAME || 'La Primorà'
  ).trim();

  return { host, port, user, password, fromEmail, fromName };
};

export const isSmtpConfigured = () => {
  if (testTransporterOverride) return true;
  const cfg = resolveSmtpCredentials();
  return Boolean(cfg.host && cfg.port && cfg.user && cfg.password && cfg.fromEmail);
};

export const getEmailConfigStatus = () => {
  const cfg = resolveSmtpCredentials();
  return {
    configured: Boolean(cfg.host && cfg.port && cfg.user && cfg.password && cfg.fromEmail),
    host: cfg.host || null,
    port: cfg.port || 587,
    userConfigured: Boolean(cfg.user),
    passwordConfigured: Boolean(cfg.password),
    fromEmail: cfg.fromEmail || 'laprimoraclothing@gmail.com',
    fromName: cfg.fromName || 'La Primorà',
    officialEmail: 'laprimoraclothing@gmail.com',
  };
};

export const escapeHtml = (input = '') =>
  String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const resolvePublicContext = async () => {
  try {
    const store = await prisma.storeSettings.findFirst();
    const rawSiteUrl =
      env.NODE_ENV === 'production'
        ? store?.storeUrl || env.SITE_URL || 'https://laprimora.in'
        : store?.storeUrl || env.SITE_URL || env.FRONTEND_URL.split(',')[0].trim() || 'https://laprimora.in';
    const siteUrl = String(rawSiteUrl).trim().replace(/\/+$/, '');

    return {
      brandName: store?.websiteName || store?.storeName || 'La Primorà',
      siteUrl: /^https?:\/\//i.test(siteUrl) ? siteUrl : 'https://laprimora.in',
      officialEmail: store?.officialEmail || store?.supportEmail || 'laprimoraclothing@gmail.com',
      supportEmail: store?.supportEmail || store?.officialEmail || 'laprimoraclothing@gmail.com',
      emailPreferences:
        store?.emailPreferences && typeof store.emailPreferences === 'object'
          ? store.emailPreferences
          : {
              welcomeEmail: true,
              orderConfirmation: true,
              paymentConfirmation: true,
              orderCancellation: true,
              returnRefund: true,
            },
    };
  } catch {
    return {
      brandName: 'La Primorà',
      siteUrl: env.SITE_URL || 'https://laprimora.in',
      officialEmail: 'laprimoraclothing@gmail.com',
      supportEmail: 'laprimoraclothing@gmail.com',
      emailPreferences: {
        welcomeEmail: true,
        orderConfirmation: true,
        paymentConfirmation: true,
        orderCancellation: true,
        returnRefund: true,
      },
    };
  }
};

const renderBrandEmailHtml = ({ brandName, siteUrl, supportEmail, heading, intro, bodyHtml, ctaLabel, ctaUrl }) => `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#FCF9F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#292326;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#FFFFFF;border:1px solid #EFE7EA;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background:linear-gradient(135deg,#420B20,#78163B);padding:24px 28px;color:#FFFFFF;">
              <div style="font-size:20px;font-weight:700;letter-spacing:0.04em;">${escapeHtml(brandName)}</div>
              <div style="font-size:11px;opacity:0.85;letter-spacing:0.14em;text-transform:uppercase;margin-top:4px;">Style That Speaks Louder</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h2 style="margin:0 0 12px 0;font-size:20px;color:#292326;">${escapeHtml(heading)}</h2>
              <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#4E464A;">${intro}</p>
              ${bodyHtml}
              ${
                ctaLabel && ctaUrl
                  ? `<div style="margin:24px 0 8px 0;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:12px 22px;background:#78163B;color:#FFFFFF;text-decoration:none;border-radius:10px;font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;">${escapeHtml(ctaLabel)}</a></div>`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background:#FAF5F7;border-top:1px solid #EFE7EA;font-size:12px;color:#6E6569;line-height:1.6;">
              <div>Visit us: <a href="${escapeHtml(siteUrl)}" style="color:#78163B;text-decoration:none;">${escapeHtml(siteUrl)}</a></div>
              <div>Support: <a href="mailto:${escapeHtml(supportEmail)}" style="color:#78163B;text-decoration:none;">${escapeHtml(supportEmail)}</a></div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;

const createTransporter = async () => {
  if (testTransporterOverride) return testTransporterOverride;
  const nodemailer = await import('nodemailer');
  const cfg = resolveSmtpCredentials();
  return nodemailer.default.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: {
      user: cfg.user,
      pass: cfg.password,
    },
  });
};

export const sendTransactionalEmail = async ({
  to,
  subject,
  text,
  html,
  eventKey = null,
  prefKey = null,
}) => {
  const recipient = String(to || '').trim().toLowerCase();
  if (!recipient) {
    return { delivered: false, configured: isSmtpConfigured(), reason: 'MISSING_RECIPIENT' };
  }

  const ctx = await resolvePublicContext();
  if (prefKey && ctx.emailPreferences?.[prefKey] === false) {
    return {
      delivered: false,
      configured: isSmtpConfigured(),
      skipped: true,
      reason: 'PREFERENCE_DISABLED',
    };
  }

  if (eventKey) {
    const existingLog = await prisma.auditLog.findFirst({
      where: {
        action: 'EMAIL_SENT',
        entityType: 'Email',
        summary: eventKey.slice(0, 255),
      },
      select: { id: true },
    });
    if (existingLog) {
      return {
        delivered: false,
        configured: isSmtpConfigured(),
        duplicatePrevented: true,
        reason: 'DUPLICATE_PREVENTED',
      };
    }
  }

  if (!isSmtpConfigured()) {
    return {
      delivered: false,
      configured: false,
      reason: 'SMTP_NOT_CONFIGURED',
    };
  }

  const cfg = resolveSmtpCredentials();
  const senderAddress = cfg.fromEmail || ctx.officialEmail || 'laprimoraclothing@gmail.com';
  const fromHeader = cfg.fromName ? `"${cfg.fromName.replace(/"/g, '')}" <${senderAddress}>` : senderAddress;

  try {
    const transporter = await createTransporter();
    await transporter.sendMail({
      from: fromHeader,
      replyTo: ctx.supportEmail || ctx.officialEmail || senderAddress,
      to: recipient,
      subject,
      text,
      html,
    });

    await prisma.auditLog
      .create({
        data: {
          action: 'EMAIL_SENT',
          entityType: 'Email',
          summary: (eventKey || subject).slice(0, 255),
          metadata: { to: recipient, prefKey: prefKey || 'system' },
        },
      })
      .catch(() => {});

    return { delivered: true, configured: true };
  } catch (err) {
    const safeErr = String(err?.message || 'SMTP_DELIVERY_FAILED').slice(0, 220);
    await prisma.auditLog
      .create({
        data: {
          action: 'EMAIL_DELIVERY_FAILED',
          entityType: 'Email',
          summary: (eventKey || subject).slice(0, 255),
          metadata: { to: recipient, reason: safeErr },
        },
      })
      .catch(() => {});

    return {
      delivered: false,
      configured: true,
      reason: safeErr,
    };
  }
};

export const sendPasswordResetEmail = async ({ to, name, resetUrl }) => {
  const ctx = await resolvePublicContext();
  const safeName = escapeHtml(name || 'Valued Client');
  return sendTransactionalEmail({
    to,
    subject: `${ctx.brandName} — Password Reset Request`,
    text: `Hello ${name || 'Valued Client'},\n\nUse the link below within 30 minutes to reset your ${ctx.brandName} password:\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: renderBrandEmailHtml({
      ...ctx,
      heading: 'Reset Your Password',
      intro: `Hello ${safeName}, we received a request to reset your ${escapeHtml(ctx.brandName)} account password.`,
      bodyHtml: `<p style="font-size:13px;color:#4E464A;line-height:1.6;">Click the button below within 30 minutes to choose a new password. If you did not request this change, no action is needed.</p>`,
      ctaLabel: 'Reset Password',
      ctaUrl: resetUrl,
    }),
  });
};

export const sendWelcomeEmail = async ({ user }) => {
  if (!user?.email) return { delivered: false, reason: 'MISSING_RECIPIENT' };
  const ctx = await resolvePublicContext();
  const safeName = escapeHtml(user.name || 'Valued Client');
  return sendTransactionalEmail({
    to: user.email,
    prefKey: 'welcomeEmail',
    eventKey: `WELCOME:${user.id}`,
    subject: `Welcome to ${ctx.brandName}`,
    text: `Hello ${user.name || 'Valued Client'},\n\nWelcome to ${ctx.brandName}! Your customer account is now active at ${ctx.siteUrl}.\n\nExplore our curated collections at ${ctx.siteUrl}/products`,
    html: renderBrandEmailHtml({
      ...ctx,
      heading: `Welcome to ${ctx.brandName}`,
      intro: `Hello ${safeName}, thank you for creating your account with ${escapeHtml(ctx.brandName)}.`,
      bodyHtml: `<p style="font-size:13px;color:#4E464A;line-height:1.6;">Your customer account and welcome credit are ready. Sign in anytime to track your orders, saved addresses, and wishlist.</p>`,
      ctaLabel: 'Explore Boutique',
      ctaUrl: `${ctx.siteUrl}/products`,
    }),
  });
};

export const sendOrderConfirmationEmail = async ({ order }) => {
  const recipient = order?.customer?.email || order?.user?.email;
  if (!recipient || !order?.id) return { delivered: false, reason: 'MISSING_RECIPIENT' };
  const ctx = await resolvePublicContext();
  const safeName = escapeHtml(order.customer?.name || 'Valued Client');
  const items = Array.isArray(order.items) ? order.items : [];
  const itemsText = items
    .map((it) => `- ${it.productName || it.name} x${it.quantity} — ₹${Number(it.lineTotal ?? it.total ?? 0).toFixed(2)}`)
    .join('\n');
  const itemsRows = items
    .map(
      (it) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #EFE7EA;">${escapeHtml(it.productName || it.name)}${
          it.size ? ` (${escapeHtml(it.size)})` : ''
        }</td><td style="padding:8px;border-bottom:1px solid #EFE7EA;">x${Number(it.quantity)}</td><td style="padding:8px 0;border-bottom:1px solid #EFE7EA;text-align:right;">₹${Number(
          it.lineTotal ?? it.total ?? 0
        ).toFixed(2)}</td></tr>`
    )
    .join('');

  return sendTransactionalEmail({
    to: recipient,
    prefKey: 'orderConfirmation',
    eventKey: `ORDER_CONFIRM:${order.id}`,
    subject: `${ctx.brandName} — Order #${order.orderNumber} Received`,
    text: `Hello ${order.customer?.name || 'Valued Client'},\n\nThank you for placing Order #${order.orderNumber}.\n\nItems:\n${itemsText}\n\nTotal Payable: ₹${Number(order.totalAmount).toFixed(2)}\nPayment Method: ${order.paymentMethod}\nPayment Status: ${order.paymentStatus}\n\nView order details: ${ctx.siteUrl}/orders/${order.id}`,
    html: renderBrandEmailHtml({
      ...ctx,
      heading: `Order #${order.orderNumber} Placed`,
      intro: `Hello ${safeName}, thank you for your order with ${escapeHtml(ctx.brandName)}.`,
      bodyHtml: `
        <table width="100%" cellspacing="0" cellpadding="0" style="font-size:13px;border-collapse:collapse;margin-bottom:16px;">
          <thead><tr><th align="left" style="padding:6px 0;border-bottom:1px solid #DFC6CE;">Item</th><th align="left" style="padding:6px 8px;border-bottom:1px solid #DFC6CE;">Qty</th><th align="right" style="padding:6px 0;border-bottom:1px solid #DFC6CE;">Amount</th></tr></thead>
          <tbody>${itemsRows}</tbody>
        </table>
        <div style="font-size:13px;background:#FCF9F6;border:1px solid #EFE7EA;border-radius:10px;padding:12px;">
          <div><strong>Order Amount:</strong> ₹${Number(order.totalAmount).toFixed(2)}</div>
          <div><strong>Payment Method:</strong> ${escapeHtml(order.paymentMethod)}</div>
          <div><strong>Payment Status:</strong> ${escapeHtml(order.paymentStatus)}</div>
        </div>`,
      ctaLabel: 'View Order',
      ctaUrl: `${ctx.siteUrl}/orders/${order.id}`,
    }),
  });
};

export const sendPaymentConfirmationEmail = async ({ order, paymentRef, gatewayLabel }) => {
  const recipient = order?.customer?.email || order?.customerProfile?.email || order?.user?.email;
  if (!recipient || !order?.id) return { delivered: false, reason: 'MISSING_RECIPIENT' };
  const ctx = await resolvePublicContext();
  const safeRef = escapeHtml(paymentRef || 'Verified');

  return sendTransactionalEmail({
    to: recipient,
    prefKey: 'paymentConfirmation',
    eventKey: `PAYMENT_PAID:${order.id}:${paymentRef || 'VERIFIED'}`,
    subject: `${ctx.brandName} — Payment Confirmed for Order #${order.orderNumber}`,
    text: `Your payment of ₹${Number(order.totalAmount).toFixed(2)} for Order #${order.orderNumber} via ${gatewayLabel || order.paymentMethod} has been verified (Ref: ${paymentRef || 'Verified'}).\n\nView your order: ${ctx.siteUrl}/orders/${order.id}`,
    html: renderBrandEmailHtml({
      ...ctx,
      heading: `Payment Confirmed — #${order.orderNumber}`,
      intro: `We have verified your payment of <strong>₹${Number(order.totalAmount).toFixed(2)}</strong>.`,
      bodyHtml: `
        <div style="font-size:13px;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;padding:14px;color:#065F46;">
          <div><strong>Order Number:</strong> #${escapeHtml(order.orderNumber)}</div>
          <div><strong>Channel:</strong> ${escapeHtml(gatewayLabel || order.paymentMethod)}</div>
          <div><strong>Verified Reference:</strong> ${safeRef}</div>
          <div><strong>Order Status:</strong> Confirmed</div>
        </div>`,
      ctaLabel: 'Track Order',
      ctaUrl: `${ctx.siteUrl}/orders/${order.id}`,
    }),
  });
};

export const sendOrderCancellationEmail = async ({ order, reason }) => {
  const recipient = order?.customer?.email || order?.customerProfile?.email || order?.user?.email;
  if (!recipient || !order?.id) return { delivered: false, reason: 'MISSING_RECIPIENT' };
  const ctx = await resolvePublicContext();

  return sendTransactionalEmail({
    to: recipient,
    prefKey: 'orderCancellation',
    eventKey: `ORDER_CANCEL:${order.id}`,
    subject: `${ctx.brandName} — Order #${order.orderNumber} Cancelled`,
    text: `Order #${order.orderNumber} (₹${Number(order.totalAmount).toFixed(2)}) has been cancelled.\nReason: ${reason || 'Cancelled by request'}.\n${
      order.paymentStatus === 'Refunded' ? 'A refund record has been initiated against your verified payment.' : ''
    }\n\nDetails: ${ctx.siteUrl}/orders/${order.id}`,
    html: renderBrandEmailHtml({
      ...ctx,
      heading: `Order #${order.orderNumber} Cancelled`,
      intro: `Your order #${escapeHtml(order.orderNumber)} has been cancelled as requested.`,
      bodyHtml: `
        <div style="font-size:13px;background:#FFF1F2;border:1px solid #FECDD3;border-radius:10px;padding:14px;color:#881337;">
          <div><strong>Order Amount:</strong> ₹${Number(order.totalAmount).toFixed(2)}</div>
          <div><strong>Reason:</strong> ${escapeHtml(reason || 'Cancelled by request')}</div>
          ${
            order.paymentStatus === 'Refunded'
              ? '<div style="margin-top:6px;"><strong>Refund Status:</strong> Refund initiated against your verified payment.</div>'
              : ''
          }
        </div>`,
      ctaLabel: 'View Order History',
      ctaUrl: `${ctx.siteUrl}/orders/${order.id}`,
    }),
  });
};

export const sendReturnUpdateEmail = async ({ returnRequest, refund = null, eventType }) => {
  const recipient = returnRequest?.customerEmail;
  if (!recipient || !returnRequest?.id) return { delivered: false, reason: 'MISSING_RECIPIENT' };
  const ctx = await resolvePublicContext();
  const statusLabel = returnRequest.status || eventType;
  const refundProcessedText =
    refund && refund.status === 'Processed'
      ? `\nRefund Reference: ${refund.refundReference} — ₹${Number(refund.amount).toFixed(2)} (Processed)`
      : refund && refund.status === 'Initiated'
      ? `\nRefund Reference: ${refund.refundReference} — ₹${Number(refund.amount).toFixed(2)} (Initiated)`
      : '';

  return sendTransactionalEmail({
    to: recipient,
    prefKey: 'returnRefund',
    eventKey: `RETURN_${eventType}:${returnRequest.id}${refund ? `:${refund.id}` : ''}`,
    subject: `${ctx.brandName} — Return ${returnRequest.returnNumber} (${statusLabel})`,
    text: `Update for Return ${returnRequest.returnNumber} (Order #${returnRequest.orderNumber}):\nStatus: ${statusLabel}\nItem: ${returnRequest.itemSummary || returnRequest.item}${refundProcessedText}\n\nView returns: ${ctx.siteUrl}/returns`,
    html: renderBrandEmailHtml({
      ...ctx,
      heading: `Return ${returnRequest.returnNumber} — ${statusLabel}`,
      intro: `Here is the latest update on your return request for Order #${escapeHtml(returnRequest.orderNumber)}.`,
      bodyHtml: `
        <div style="font-size:13px;background:#FCF9F6;border:1px solid #EFE7EA;border-radius:10px;padding:14px;">
          <div><strong>Item:</strong> ${escapeHtml(returnRequest.itemSummary || returnRequest.item)}</div>
          <div><strong>Status:</strong> ${escapeHtml(statusLabel)}</div>
          ${
            refund
              ? `<div><strong>Refund:</strong> ₹${Number(refund.amount).toFixed(2)} (${escapeHtml(refund.status)} • Ref: ${escapeHtml(refund.refundReference)})</div>`
              : ''
          }
        </div>`,
      ctaLabel: 'View Returns',
      ctaUrl: `${ctx.siteUrl}/returns`,
    }),
  });
};

export const sendRefundCompletedEmail = async ({ order, refund }) => {
  const recipient = order?.customerProfile?.email || order?.user?.email || order?.customer?.email;
  if (!recipient || !refund?.id || refund.status !== 'Processed') {
    return { delivered: false, reason: 'REFUND_NOT_PROCESSED' };
  }
  const ctx = await resolvePublicContext();

  return sendTransactionalEmail({
    to: recipient,
    prefKey: 'returnRefund',
    eventKey: `REFUND_PROCESSED:${refund.id}`,
    subject: `${ctx.brandName} — Refund Processed for Order #${order.orderNumber}`,
    text: `Your refund of ₹${Number(refund.amount).toFixed(2)} for Order #${order.orderNumber} (Ref: ${refund.refundReference}) has been processed.\n\nView order: ${ctx.siteUrl}/orders/${order.id}`,
    html: renderBrandEmailHtml({
      ...ctx,
      heading: `Refund Processed — #${order.orderNumber}`,
      intro: `Your refund of <strong>₹${Number(refund.amount).toFixed(2)}</strong> has been processed.`,
      bodyHtml: `
        <div style="font-size:13px;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;padding:14px;color:#065F46;">
          <div><strong>Order Number:</strong> #${escapeHtml(order.orderNumber)}</div>
          <div><strong>Refund Reference:</strong> ${escapeHtml(refund.refundReference)}</div>
          <div><strong>Status:</strong> Processed</div>
        </div>`,
      ctaLabel: 'View Order',
      ctaUrl: `${ctx.siteUrl}/orders/${order.id}`,
    }),
  });
};
