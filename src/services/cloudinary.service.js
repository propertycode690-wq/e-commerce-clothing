import { v2 as cloudinary } from 'cloudinary';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { decryptSecret, encryptSecret, maskCredential } from '../utils/encryption.js';
import { recordAuditLog } from './audit.service.js';

let clientOverride = null;

export const setCloudinaryClientOverride = (mockClient) => {
  clientOverride = mockClient || null;
};

export const resetCloudinaryClientOverride = () => {
  clientOverride = null;
};

const getClient = () => clientOverride || cloudinary;

const normalizeFolder = (folder) => {
  const cleaned = String(folder || 'laprimora')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9/_-]/g, '');
  return cleaned || 'laprimora';
};

export const extractCloudinaryPublicId = (url = '') => {
  const raw = String(url || '').trim();
  if (!raw || !/^https?:\/\/res\.cloudinary\.com\//i.test(raw)) {
    return null;
  }
  try {
    const parsed = new URL(raw);
    const match = parsed.pathname.match(/\/image\/upload\/(?:v\d+\/)?(.+)$/i);
    if (!match?.[1]) return null;
    const withoutExt = match[1].replace(/\.[a-z0-9]+$/i, '');
    return decodeURIComponent(withoutExt);
  } catch {
    return null;
  }
};

export const deriveCloudinaryStatus = (row) => {
  const envConfigured = Boolean(
    env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
  );
  const dbConfigured = Boolean(
    row?.cloudinaryCloudName && row?.cloudinaryApiKey && row?.cloudinaryApiSecretEncrypted
  );
  const configured = dbConfigured || envConfigured;
  const enabled = dbConfigured ? Boolean(row?.cloudinaryEnabled) : envConfigured && Boolean(row?.cloudinaryEnabled);

  if (!configured) return 'Not Configured';
  if (!enabled) return 'Disabled';
  if (row?.cloudinaryLastTestOk === true) return 'Connected';
  if (row?.cloudinaryLastTestOk === false) return 'Connection Failed';
  return 'Configuration Saved';
};

export const formatCloudinaryPublicStatus = (row) => {
  const dbConfigured = Boolean(
    row?.cloudinaryCloudName && row?.cloudinaryApiKey && row?.cloudinaryApiSecretEncrypted
  );
  const envConfigured = Boolean(
    env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
  );
  const configured = dbConfigured || envConfigured;
  const enabled = configured && Boolean(row?.cloudinaryEnabled);
  const cloudName = row?.cloudinaryCloudName || (envConfigured ? env.CLOUDINARY_CLOUD_NAME : '');
  const apiKey = row?.cloudinaryApiKey || (envConfigured ? env.CLOUDINARY_API_KEY : '');
  const status = deriveCloudinaryStatus(row);

  return {
    provider: enabled && configured ? 'cloudinary' : 'local',
    status,
    configured,
    enabled,
    cloudName: cloudName || '',
    apiKeyMasked: maskCredential(apiKey),
    hasApiKey: Boolean(apiKey),
    hasApiSecret: Boolean(row?.cloudinaryApiSecretEncrypted || (envConfigured && env.CLOUDINARY_API_SECRET)),
    folder: normalizeFolder(row?.cloudinaryFolder),
    lastTestedAt: row?.cloudinaryLastTestedAt || null,
    lastTestOk: row?.cloudinaryLastTestOk ?? null,
    lastError: row?.cloudinaryLastError || null,
  };
};

const ensureStoreSettingsRow = async () => {
  let row = await prisma.storeSettings.findFirst();
  if (!row) {
    row = await prisma.storeSettings.create({
      data: {
        storeName: 'La Primorà',
        websiteName: 'La Primorà',
        storeUrl: 'https://laprimora.in',
        officialEmail: 'laprimoraclothing@gmail.com',
        supportEmail: 'laprimoraclothing@gmail.com',
        country: 'India',
        currency: 'INR',
      },
    });
  }
  return row;
};

export const getCloudinarySettingsStatus = async () => {
  const row = await ensureStoreSettingsRow();
  return formatCloudinaryPublicStatus(row);
};

export const resolveActiveCloudinaryCredentials = async () => {
  const row = await ensureStoreSettingsRow();

  if (row.cloudinaryCloudName && row.cloudinaryApiKey && row.cloudinaryApiSecretEncrypted) {
    const apiSecret = decryptSecret(row.cloudinaryApiSecretEncrypted);
    const configured = Boolean(row.cloudinaryCloudName && row.cloudinaryApiKey && apiSecret);
    return {
      configured,
      enabled: Boolean(row.cloudinaryEnabled) && configured,
      cloudName: row.cloudinaryCloudName,
      apiKey: row.cloudinaryApiKey,
      apiSecret,
      folder: normalizeFolder(row.cloudinaryFolder),
      source: 'database',
    };
  }

  const envConfigured = Boolean(
    env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
  );
  if (envConfigured) {
    return {
      configured: true,
      enabled: Boolean(row.cloudinaryEnabled),
      cloudName: env.CLOUDINARY_CLOUD_NAME,
      apiKey: env.CLOUDINARY_API_KEY,
      apiSecret: env.CLOUDINARY_API_SECRET,
      folder: normalizeFolder(row.cloudinaryFolder),
      source: 'env',
    };
  }

  return {
    configured: false,
    enabled: false,
    cloudName: '',
    apiKey: '',
    apiSecret: '',
    folder: normalizeFolder(row?.cloudinaryFolder),
    source: 'none',
  };
};

export const updateCloudinarySettings = async (input, actorUser) => {
  const existing = await ensureStoreSettingsRow();

  const nextCloudName =
    input.cloudName !== undefined ? String(input.cloudName || '').trim() : existing.cloudinaryCloudName || '';
  const nextApiKey =
    input.apiKey !== undefined ? String(input.apiKey || '').trim() : existing.cloudinaryApiKey || '';
  const rawNewSecret =
    input.apiSecret !== undefined && input.apiSecret !== null ? String(input.apiSecret).trim() : '';
  const nextFolder =
    input.folder !== undefined ? normalizeFolder(input.folder) : normalizeFolder(existing.cloudinaryFolder);
  const nextEnabled =
    input.enabled !== undefined ? Boolean(input.enabled) : Boolean(existing.cloudinaryEnabled);

  let nextEncryptedSecret = existing.cloudinaryApiSecretEncrypted || null;
  if (rawNewSecret) {
    nextEncryptedSecret = encryptSecret(rawNewSecret);
  }

  if (nextEnabled) {
    const hasSecret = Boolean(nextEncryptedSecret || env.CLOUDINARY_API_SECRET);
    if (!nextCloudName || !nextApiKey || !hasSecret) {
      throw new ApiError(
        422,
        'Cloud Name, API Key, and API Secret are required before enabling Cloudinary',
        { code: 'CLOUDINARY_CREDENTIALS_INCOMPLETE' }
      );
    }
  }

  const credentialsChanged =
    nextCloudName !== (existing.cloudinaryCloudName || '') ||
    nextApiKey !== (existing.cloudinaryApiKey || '') ||
    Boolean(rawNewSecret);

  const updated = await prisma.storeSettings.update({
    where: { id: existing.id },
    data: {
      cloudinaryEnabled: nextEnabled,
      cloudinaryCloudName: nextCloudName || null,
      cloudinaryApiKey: nextApiKey || null,
      cloudinaryApiSecretEncrypted: nextEncryptedSecret,
      cloudinaryFolder: nextFolder,
      ...(credentialsChanged
        ? {
            cloudinaryLastTestOk: null,
            cloudinaryLastTestedAt: null,
            cloudinaryLastError: null,
          }
        : {}),
    },
  });

  await recordAuditLog({
    actorUserId: actorUser?.id || null,
    action: 'CLOUDINARY_SETTINGS_UPDATED',
    entityType: 'StoreSettings',
    entityId: updated.id,
    summary: `Updated media storage settings (Cloudinary ${nextEnabled ? 'enabled' : 'disabled'})`,
    metadata: {
      enabled: nextEnabled,
      cloudNameConfigured: Boolean(nextCloudName),
      folder: nextFolder,
    },
  }).catch(() => {});

  return formatCloudinaryPublicStatus(updated);
};

export const testCloudinaryConnection = async (input = {}, actorUser) => {
  const existing = await ensureStoreSettingsRow();

  const cloudName =
    input.cloudName !== undefined && String(input.cloudName).trim()
      ? String(input.cloudName).trim()
      : existing.cloudinaryCloudName || env.CLOUDINARY_CLOUD_NAME || '';
  const apiKey =
    input.apiKey !== undefined && String(input.apiKey).trim()
      ? String(input.apiKey).trim()
      : existing.cloudinaryApiKey || env.CLOUDINARY_API_KEY || '';

  let apiSecret =
    input.apiSecret !== undefined && String(input.apiSecret).trim()
      ? String(input.apiSecret).trim()
      : '';

  if (!apiSecret) {
    if (existing.cloudinaryApiSecretEncrypted) {
      apiSecret = decryptSecret(existing.cloudinaryApiSecretEncrypted);
    } else if (env.CLOUDINARY_API_SECRET) {
      apiSecret = env.CLOUDINARY_API_SECRET;
    }
  }

  if (!cloudName || !apiKey || !apiSecret) {
    throw new ApiError(
      422,
      'Cloud Name, API Key, and API Secret are required to test Cloudinary connection',
      { code: 'CLOUDINARY_CREDENTIALS_INCOMPLETE' }
    );
  }

  const testingStoredCredentials =
    cloudName === (existing.cloudinaryCloudName || '') &&
    apiKey === (existing.cloudinaryApiKey || '');

  const client = getClient();
  const now = new Date();

  try {
    const pingResult = await client.api.ping({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
    });

    const isOk = pingResult?.status === 'ok' || Boolean(pingResult);
    if (!isOk) {
      throw new Error('Unexpected response from Cloudinary ping endpoint');
    }

    if (testingStoredCredentials || (!input.cloudName && !input.apiKey)) {
      await prisma.storeSettings.update({
        where: { id: existing.id },
        data: {
          cloudinaryLastTestedAt: now,
          cloudinaryLastTestOk: true,
          cloudinaryLastError: null,
        },
      });
    }

    await recordAuditLog({
      actorUserId: actorUser?.id || null,
      action: 'CLOUDINARY_CONNECTION_TESTED',
      entityType: 'StoreSettings',
      entityId: existing.id,
      summary: `Verified Cloudinary connectivity for cloud "${cloudName}"`,
    }).catch(() => {});

    return {
      connected: true,
      status: 'Connected',
      testedAt: now.toISOString(),
      message: `Successfully connected to Cloudinary cloud "${cloudName}"`,
    };
  } catch (err) {
    const rawMsg = err?.error?.message || err?.message || 'Cloudinary authentication failed';
    const safeMsg = String(rawMsg).slice(0, 220);

    if (testingStoredCredentials || (!input.cloudName && !input.apiKey)) {
      await prisma.storeSettings.update({
        where: { id: existing.id },
        data: {
          cloudinaryLastTestedAt: now,
          cloudinaryLastTestOk: false,
          cloudinaryLastError: safeMsg,
        },
      });
    }

    throw new ApiError(400, `Cloudinary connection failed: ${safeMsg}`, {
      code: 'CLOUDINARY_CONNECTION_FAILED',
    });
  }
};

export const uploadFileToCloudinary = async (filePath, creds) => {
  const client = getClient();
  const folder = normalizeFolder(creds.folder);

  try {
    const result = await client.uploader.upload(filePath, {
      cloud_name: creds.cloudName,
      api_key: creds.apiKey,
      api_secret: creds.apiSecret,
      folder,
      resource_type: 'image',
      use_filename: true,
      unique_filename: true,
    });

    if (!result?.secure_url || !result?.public_id) {
      throw new Error('Cloudinary did not return secure URL and public ID');
    }

    return {
      publicId: result.public_id,
      url: result.secure_url,
      width: result.width || null,
      height: result.height || null,
      format: result.format || null,
    };
  } catch (err) {
    const safeMsg = String(err?.error?.message || err?.message || 'Cloud upload error').slice(0, 200);
    throw new ApiError(502, `Cloudinary upload failed: ${safeMsg}`, {
      code: 'CLOUDINARY_UPLOAD_FAILED',
    });
  }
};

export const destroyCloudinaryAsset = async (publicId, creds) => {
  const client = getClient();
  try {
    const result = await client.uploader.destroy(publicId, {
      cloud_name: creds.cloudName,
      api_key: creds.apiKey,
      api_secret: creds.apiSecret,
      resource_type: 'image',
      invalidate: true,
    });

    if (result?.result === 'not found') {
      throw new ApiError(404, 'Image not found in Cloudinary storage', {
        code: 'FILE_NOT_FOUND',
      });
    }
    if (result?.result !== 'ok') {
      throw new Error(`Unexpected Cloudinary delete status: ${result?.result || 'unknown'}`);
    }

    return { deleted: true, publicId, storageProvider: 'cloudinary' };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const safeMsg = String(err?.error?.message || err?.message || 'Cloudinary delete failed').slice(0, 200);
    throw new ApiError(502, `Failed to delete image from Cloudinary: ${safeMsg}`, {
      code: 'CLOUDINARY_DELETE_FAILED',
    });
  }
};
