import crypto from 'node:crypto';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { ROLES } from '../utils/constants.js';
import {
  generateOpaqueToken,
  hashToken,
  signAccessToken,
} from '../utils/jwt.js';
import { comparePassword, hashPassword } from '../utils/password.js';
import { isSmtpConfigured, sendPasswordResetEmail, sendWelcomeEmail } from './email.service.js';
import { ensureDefaultPermissions, getPermissionsForRole } from './rbac.service.js';

export const REFRESH_COOKIE_NAME = 'laprimora_refresh_token';
const DEFAULT_REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REMEMBER_ME_REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

const isCrossSiteHttpsRequest = (req) => {
  if (!req || typeof req.get !== 'function') {
    return false;
  }

  const origin = String(req.get('origin') || '').trim();
  if (!origin.toLowerCase().startsWith('https://')) {
    return false;
  }

  const forwardedProto = String(req.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isHttps = Boolean(req.secure) || forwardedProto === 'https';
  if (!isHttps) {
    return false;
  }

  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = String(req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(requestHost) && originHost !== requestHost;
  } catch {
    return false;
  }
};

export const getRefreshCookieOptions = (rememberMe = false, req = null) => {
  const crossSiteHttps = isCrossSiteHttpsRequest(req);
  const sameSite = env.COOKIE_SAME_SITE || (crossSiteHttps ? 'none' : 'lax');
  const secure =
    sameSite === 'none' || env.NODE_ENV === 'production' || crossSiteHttps;

  return {
    httpOnly: true,
    secure,
    sameSite,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
    path: '/api',
    maxAge: rememberMe ? REMEMBER_ME_REFRESH_TTL_MS : DEFAULT_REFRESH_TTL_MS,
  };
};

export const serializeUser = (user, extras = {}) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  phone: user.phone ?? null,
  role: user.role,
  department: user.department ?? null,
  avatarUrl: user.avatarUrl ?? null,
  genderPreference: user.genderPreference ?? null,
  birthday: user.birthday ?? null,
  status: user.status,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
  ...extras,
});

const buildAuthUserPayload = async (user) => {
  const [{ allowedPaths, permissionsMap }, wallet] = await Promise.all([
    getPermissionsForRole(user.role),
    user.role === ROLES.CUSTOMER
      ? prisma.wallet.findUnique({
          where: { userId: user.id },
          select: { balance: true, rewardPoints: true },
        })
      : Promise.resolve(null),
  ]);

  return serializeUser(user, {
    permissions: allowedPaths,
    permissionsMap,
    ...(wallet
      ? {
          walletBalance: Number(wallet.balance),
          rewardPoints: wallet.rewardPoints,
        }
      : {}),
  });
};

const issueSessionTokens = async (user, meta = {}, rememberMe = false, txClient = prisma) => {
  const rawRefreshToken = generateOpaqueToken(48);
  const refreshTokenHash = hashToken(rawRefreshToken);
  const ttlMs = rememberMe ? REMEMBER_ME_REFRESH_TTL_MS : DEFAULT_REFRESH_TTL_MS;

  await txClient.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: refreshTokenHash,
      userAgent: meta.userAgent ? String(meta.userAgent).slice(0, 255) : null,
      ipAddress: meta.ipAddress ? String(meta.ipAddress).slice(0, 64) : null,
      expiresAt: new Date(Date.now() + ttlMs),
    },
  });

  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    role: user.role,
  });

  return { accessToken, rawRefreshToken, rememberMe };
};

export const registerCustomer = async (input, meta = {}) => {
  const email = input.email.trim().toLowerCase();

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existing) {
    throw new ApiError(409, 'An account with this email already exists', {
      code: 'EMAIL_EXISTS',
    });
  }

  const passwordHash = await hashPassword(input.password);

  const createdUser = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: input.name.trim(),
        email,
        passwordHash,
        phone: input.phone || null,
        role: ROLES.CUSTOMER,
        status: 'Active',
        genderPreference: input.genderPreference || null,
      },
    });

    await tx.customerProfile.upsert({
      where: { email },
      update: {
        userId: user.id,
        name: user.name,
        phone: user.phone,
        ...(input.city ? { city: input.city } : {}),
      },
      create: {
        userId: user.id,
        name: user.name,
        email,
        phone: user.phone,
        city: input.city || null,
        segment: 'New',
      },
    });

    const wallet = await tx.wallet.create({
      data: {
        userId: user.id,
        balance: 250.0,
        rewardPoints: 500,
      },
    });

    await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        type: 'Credit',
        amount: 250.0,
        pointsDelta: 500,
        reason: 'Welcome Bonus',
      },
    });

    await tx.wishlist.create({
      data: { userId: user.id },
    });

    await tx.cart.create({
      data: { userId: user.id },
    });

    return user;
  });

  const session = await issueSessionTokens(createdUser, meta, false);
  const userPayload = await buildAuthUserPayload(createdUser);

  await sendWelcomeEmail({ user: userPayload }).catch(() => {});

  return {
    user: userPayload,
    accessToken: session.accessToken,
    rawRefreshToken: session.rawRefreshToken,
    rememberMe: false,
  };
};

export const loginUser = async ({ email, password, role, rememberMe = false }, meta = {}) => {
  if (!email && !password && role) {
    return loginDemoUser(role, meta);
  }

  const normalizedEmail = String(email || '').trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (!user) {
    throw new ApiError(401, 'Invalid email or password', {
      code: 'INVALID_CREDENTIALS',
    });
  }

  const isPasswordValid = await comparePassword(password, user.passwordHash);
  if (!isPasswordValid) {
    throw new ApiError(401, 'Invalid email or password', {
      code: 'INVALID_CREDENTIALS',
    });
  }

  if (user.status !== 'Active') {
    throw new ApiError(
      403,
      `Account is ${user.status.toLowerCase()}. Please contact support.`,
      { code: 'ACCOUNT_INACTIVE' }
    );
  }

  const session = await issueSessionTokens(user, meta, Boolean(rememberMe));
  const userPayload = await buildAuthUserPayload(user);

  return {
    user: userPayload,
    accessToken: session.accessToken,
    rawRefreshToken: session.rawRefreshToken,
    rememberMe: Boolean(rememberMe),
  };
};

export const loginDemoUser = async (role, meta = {}) => {
  if (env.NODE_ENV === 'production') {
    throw new ApiError(403, 'Quick role login is disabled in production', {
      code: 'ROLE_LOGIN_DISABLED',
    });
  }

  await ensureDefaultPermissions();

  const isAdmin = role === ROLES.ADMIN;
  const email = isAdmin ? 'demo.admin@laprimora.com' : 'demo.customer@laprimora.com';
  const name = isAdmin ? 'Ananya Mehta' : 'Riya Kapoor';

  let user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    const generatedSecret = crypto.randomBytes(24).toString('hex');
    const passwordHash = await hashPassword(generatedSecret);

    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name,
          email,
          passwordHash,
          phone: isAdmin ? '+91 98200 00001' : '+91 98200 00002',
          role: isAdmin ? ROLES.ADMIN : ROLES.CUSTOMER,
          department: isAdmin ? 'Executive Atelier' : null,
          status: 'Active',
        },
      });

      if (!isAdmin) {
        await tx.customerProfile.upsert({
          where: { email },
          update: { userId: created.id, name: created.name, phone: created.phone },
          create: {
            userId: created.id,
            name: created.name,
            email,
            phone: created.phone,
            city: 'Mumbai',
            segment: 'VIP',
          },
        });

        await tx.wallet.create({
          data: {
            userId: created.id,
            balance: 250.0,
            rewardPoints: 500,
          },
        });
      }

      return created;
    });
  } else if (
    user.status !== 'Active' ||
    user.name === 'Ananya Mehta (Demo Admin)' ||
    user.name === 'Riya Kapoor (Demo Customer)'
  ) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        status: 'Active',
        ...(user.name === 'Ananya Mehta (Demo Admin)' || user.name === 'Riya Kapoor (Demo Customer)'
          ? { name }
          : {}),
      },
    });
  }

  const session = await issueSessionTokens(user, meta, false);
  const userPayload = await buildAuthUserPayload(user);

  return {
    user: userPayload,
    accessToken: session.accessToken,
    rawRefreshToken: session.rawRefreshToken,
  };
};

export const refreshSession = async (rawRefreshToken, meta = {}) => {
  if (!rawRefreshToken) {
    throw new ApiError(401, 'Refresh token is missing', {
      code: 'MISSING_REFRESH_TOKEN',
    });
  }

  const tokenHash = hashToken(rawRefreshToken);

  const existingToken = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!existingToken) {
    throw new ApiError(401, 'Invalid refresh session', {
      code: 'INVALID_REFRESH_TOKEN',
    });
  }

  if (existingToken.revokedAt !== null) {
    // Reuse detection: revoke all active sessions for this user
    await prisma.refreshToken.updateMany({
      where: {
        userId: existingToken.userId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    throw new ApiError(401, 'Refresh token has been revoked', {
      code: 'REFRESH_TOKEN_REVOKED',
    });
  }

  if (existingToken.expiresAt <= new Date()) {
    await prisma.refreshToken.update({
      where: { id: existingToken.id },
      data: { revokedAt: new Date() },
    });

    throw new ApiError(401, 'Refresh session has expired', {
      code: 'REFRESH_TOKEN_EXPIRED',
    });
  }

  if (existingToken.user.status !== 'Active') {
    await prisma.refreshToken.update({
      where: { id: existingToken.id },
      data: { revokedAt: new Date() },
    });

    throw new ApiError(403, 'Account is suspended or inactive', {
      code: 'ACCOUNT_INACTIVE',
    });
  }

  const sessionTtlMs = existingToken.expiresAt.getTime() - existingToken.createdAt.getTime();
  const rememberMe = sessionTtlMs > DEFAULT_REFRESH_TTL_MS + 60 * 1000;

  const session = await prisma.$transaction(async (tx) => {
    const updated = await tx.refreshToken.updateMany({
      where: {
        id: existingToken.id,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    if (updated.count === 0) {
      throw new ApiError(401, 'Refresh token has already been used', {
        code: 'REFRESH_TOKEN_REVOKED',
      });
    }

    return issueSessionTokens(existingToken.user, meta, rememberMe, tx);
  });

  const userPayload = await buildAuthUserPayload(existingToken.user);

  return {
    user: userPayload,
    accessToken: session.accessToken,
    rawRefreshToken: session.rawRefreshToken,
    rememberMe,
  };
};

export const getCurrentUser = async (userId) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new ApiError(401, 'Authenticated user no longer exists', {
      code: 'UNAUTHORIZED',
    });
  }

  if (user.status !== 'Active') {
    throw new ApiError(403, 'Account is suspended or inactive', {
      code: 'ACCOUNT_INACTIVE',
    });
  }

  return buildAuthUserPayload(user);
};

export const logoutSession = async (rawRefreshToken) => {
  if (!rawRefreshToken) return;

  const tokenHash = hashToken(rawRefreshToken);
  await prisma.refreshToken.updateMany({
    where: {
      tokenHash,
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
};

export const logoutAllSessions = async (userId) => {
  await prisma.refreshToken.updateMany({
    where: {
      userId,
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
};

export const requestPasswordReset = async (email) => {
  const normalizedEmail = email.trim().toLowerCase();
  const smtpConfigured = isSmtpConfigured();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
    },
  });

  if (!user || user.status !== 'Active') {
    return {
      emailDeliveryConfigured: smtpConfigured,
      emailDelivered: false,
    };
  }

  const rawResetToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawResetToken);
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: {
        userId: user.id,
        usedAt: null,
      },
      data: { usedAt: new Date() },
    });

    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });
  });

  const primaryFrontendOrigin =
    env.NODE_ENV === 'production'
      ? (env.SITE_URL || env.FRONTEND_URL.split(',')[0].trim() || 'https://laprimora.in').replace(/\/+$/, '')
      : (env.FRONTEND_URL.split(',')[0].trim() || 'http://localhost:3000').replace(/\/+$/, '');
  const resetUrl = `${primaryFrontendOrigin}/reset-password?token=${rawResetToken}`;

  const deliveryResult = await sendPasswordResetEmail({
    to: user.email,
    name: user.name,
    resetUrl,
  });

  return {
    emailDeliveryConfigured: deliveryResult.configured,
    emailDelivered: deliveryResult.delivered,
  };
};

export const resetPasswordWithToken = async ({ token, newPassword }) => {
  const tokenHash = hashToken(token.trim());

  const resetRecord = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!resetRecord || resetRecord.usedAt !== null) {
    throw new ApiError(400, 'Invalid or already used password reset token', {
      code: 'INVALID_RESET_TOKEN',
    });
  }

  if (resetRecord.expiresAt <= new Date()) {
    await prisma.passwordResetToken.update({
      where: { id: resetRecord.id },
      data: { usedAt: new Date() },
    });
    throw new ApiError(400, 'Password reset token has expired', {
      code: 'RESET_TOKEN_EXPIRED',
    });
  }

  if (resetRecord.user.status !== 'Active') {
    throw new ApiError(403, 'Account is suspended or inactive', {
      code: 'ACCOUNT_INACTIVE',
    });
  }

  const nextPasswordHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: resetRecord.userId },
      data: { passwordHash: nextPasswordHash },
    });

    await tx.passwordResetToken.update({
      where: { id: resetRecord.id },
      data: { usedAt: new Date() },
    });

    await tx.refreshToken.updateMany({
      where: {
        userId: resetRecord.userId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  });
};
