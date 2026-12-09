import fs from 'node:fs/promises';
import path from 'node:path';
import { getCloudinaryClient } from '../config/cloudinary.js';
import { prisma } from '../config/database.js';
import { storageConfig } from '../config/storage.js';
import { ApiError } from '../utils/ApiError.js';

const MAX_CLEANUP_ATTEMPTS = 5;

export const isLocalUploadPath = (url = '') => {
  const trimmed = String(url || '').trim();
  return trimmed.startsWith('/uploads/') || trimmed.startsWith('uploads/');
};

export const extractLocalFilename = (url = '') => {
  if (!isLocalUploadPath(url)) return null;
  const normalized = String(url).trim().replace(/^\/?uploads\//, '');
  const base = path.basename(normalized);
  if (!base || base !== normalized || !/^[a-zA-Z0-9._-]+$/.test(base)) {
    return null;
  }
  return base;
};

/**
 * Resolves the storage provider for an asset record without deriving Cloudinary
 * public IDs from URLs. External third-party URLs (e.g. Unsplash) return null
 * so they are never sent to Cloudinary destroy or local unlink.
 */
export const resolveAssetCleanupTarget = ({ publicId = null, url = null, storageProvider = null } = {}) => {
  const cleanPublicId = publicId ? String(publicId).trim() : null;
  const cleanUrl = url ? String(url).trim() : null;
  const cleanProvider = storageProvider ? String(storageProvider).trim().toLowerCase() : null;

  if (cleanProvider === 'cloudinary') {
    if (!cleanPublicId) return null;
    return { storageProvider: 'cloudinary', publicId: cleanPublicId, url: cleanUrl };
  }

  if (cleanProvider === 'local') {
    const localName = cleanPublicId || extractLocalFilename(cleanUrl);
    if (!localName || !/^[a-zA-Z0-9._-]+$/.test(localName)) return null;
    return { storageProvider: 'local', publicId: localName, url: cleanUrl || `/uploads/${localName}` };
  }

  // Legacy records without explicit storageProvider
  if (isLocalUploadPath(cleanUrl)) {
    const localName = extractLocalFilename(cleanUrl);
    if (!localName) return null;
    return { storageProvider: 'local', publicId: localName, url: cleanUrl };
  }

  if (cleanPublicId) {
    return { storageProvider: 'cloudinary', publicId: cleanPublicId, url: cleanUrl };
  }

  return null;
};

const safeDeleteLocalAsset = async (filename) => {
  const cleanName = path.basename(String(filename || ''));
  if (!cleanName || cleanName !== filename || !/^[a-zA-Z0-9._-]+$/.test(cleanName)) {
    throw new ApiError(400, 'Invalid local file identifier', { code: 'INVALID_FILE_ID' });
  }

  const baseDir = path.resolve(storageConfig.localUploadsDir);
  const targetPath = path.resolve(baseDir, cleanName);
  if (!targetPath.startsWith(baseDir + path.sep)) {
    throw new ApiError(400, 'Invalid local file path', { code: 'INVALID_FILE_PATH' });
  }

  try {
    await fs.unlink(targetPath);
    return { deleted: true, publicId: cleanName, storageProvider: 'local', result: 'ok' };
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return { deleted: true, publicId: cleanName, storageProvider: 'local', result: 'not found' };
    }
    throw err;
  }
};

export const destroyCloudinaryAsset = async (
  publicId,
  { resourceType = 'image', timeoutMs = 10000, cloudinaryClient = null } = {}
) => {
  const trimmedId = String(publicId || '').trim();
  if (!trimmedId || trimmedId.length > 255 || trimmedId.includes('..') || trimmedId.includes('\\')) {
    throw new ApiError(400, 'Invalid Cloudinary publicId', { code: 'INVALID_PUBLIC_ID' });
  }

  const client = cloudinaryClient || getCloudinaryClient();
  if (!client) {
    throw new ApiError(503, 'Cloudinary media storage is not configured', {
      code: 'CLOUDINARY_NOT_CONFIGURED',
    });
  }

  let timer;
  try {
    const res = await Promise.race([
      client.uploader.destroy(trimmedId, {
        resource_type: resourceType || 'image',
        invalidate: true,
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error('Cloudinary deletion timed out');
          timeoutErr.code = 'ETIMEDOUT';
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);

    if (res?.result === 'ok' || res?.result === 'not found') {
      return {
        deleted: true,
        publicId: trimmedId,
        storageProvider: 'cloudinary',
        result: res.result,
      };
    }

    throw new ApiError(502, `Unexpected Cloudinary destroy response: ${res?.result || 'unknown'}`, {
      code: 'CLOUDINARY_DELETE_FAILED',
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const rawCode = String(err?.code || '').toUpperCase();
    if (rawCode === 'ETIMEDOUT' || rawCode === 'ESOCKETTIMEDOUT') {
      throw new ApiError(504, 'Cloudinary asset deletion timed out', {
        code: 'CLOUDINARY_DELETE_TIMEOUT',
      });
    }
    throw new ApiError(502, 'Failed to delete asset from Cloudinary', {
      code: 'CLOUDINARY_DELETE_FAILED',
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
};

/**
 * Checks whether an asset (by stored publicId or exact URL) is still referenced
 * by any active catalog or storefront settings record.
 */
export const isAssetReferencedInDb = async ({ publicId = null, url = null } = {}, dbClient = prisma) => {
  const cleanPublicId = publicId ? String(publicId).trim() : null;
  const cleanUrl = url ? String(url).trim() : null;
  if (!cleanPublicId && !cleanUrl) return false;

  const [productImg, category, brand, collection, campaign, storeSettings] = await Promise.all([
    dbClient.productImage.findFirst({
      where: {
        OR: [
          ...(cleanPublicId ? [{ publicId: cleanPublicId }] : []),
          ...(cleanUrl ? [{ url: cleanUrl }] : []),
        ],
      },
      select: { id: true },
    }),
    dbClient.category.findFirst({
      where: {
        OR: [
          ...(cleanPublicId ? [{ imagePublicId: cleanPublicId }] : []),
          ...(cleanUrl ? [{ imageUrl: cleanUrl }] : []),
        ],
      },
      select: { id: true },
    }),
    dbClient.brand.findFirst({
      where: {
        OR: [
          ...(cleanPublicId ? [{ logoPublicId: cleanPublicId }] : []),
          ...(cleanUrl ? [{ logoUrl: cleanUrl }] : []),
        ],
      },
      select: { id: true },
    }),
    dbClient.collection.findFirst({
      where: {
        OR: [
          ...(cleanPublicId ? [{ bannerPublicId: cleanPublicId }] : []),
          ...(cleanUrl ? [{ bannerUrl: cleanUrl }] : []),
        ],
      },
      select: { id: true },
    }),
    dbClient.campaign.findFirst({
      where: {
        OR: [
          ...(cleanPublicId ? [{ bannerPublicId: cleanPublicId }] : []),
          ...(cleanUrl ? [{ bannerUrl: cleanUrl }] : []),
        ],
      },
      select: { id: true },
    }),
    dbClient.storeSettings.findFirst({
      where: {
        OR: [
          ...(cleanPublicId
            ? [{ logoPublicId: cleanPublicId }, { faviconPublicId: cleanPublicId }]
            : []),
          ...(cleanUrl ? [{ logoUrl: cleanUrl }, { faviconUrl: cleanUrl }] : []),
        ],
      },
      select: { id: true },
    }),
  ]);

  return Boolean(productImg || category || brand || collection || campaign || storeSettings);
};

/**
 * Enqueues external asset deletions inside an active Prisma transaction so
 * public IDs are never lost if external cleanup fails after commit.
 */
export const enqueueMediaCleanupTasks = async (
  tx,
  assets = [],
  { entityType = null, entityId = null } = {}
) => {
  const seen = new Set();
  const createdIds = [];

  for (const raw of assets) {
    const target = resolveAssetCleanupTarget(raw);
    if (!target) continue;

    const dedupeKey = `${target.storageProvider}:${target.publicId}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const task = await tx.mediaCleanupTask.create({
      data: {
        publicId: target.publicId,
        url: target.url,
        storageProvider: target.storageProvider,
        resourceType: raw?.resourceType || 'image',
        entityType,
        entityId,
        status: 'Pending',
        attempts: 0,
      },
      select: { id: true },
    });
    createdIds.push(task.id);
  }

  return createdIds;
};

/**
 * Processes pending media cleanup tasks safely after DB commit.
 * Checks shared references before deleting and records retry backoff on error.
 */
export const processMediaCleanupTasks = async (
  taskIds = null,
  { limit = 25, cloudinaryClient = null, dbClient = prisma } = {}
) => {
  const where = Array.isArray(taskIds) && taskIds.length > 0
    ? { id: { in: taskIds }, status: 'Pending' }
    : {
        status: 'Pending',
        OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: new Date() } }],
      };

  if (Array.isArray(taskIds) && taskIds.length === 0) {
    return { processed: 0, completed: 0, skippedShared: 0, failed: 0, tasks: [] };
  }

  const tasks = await dbClient.mediaCleanupTask.findMany({
    where,
    orderBy: { createdAt: 'asc' },
    take: limit,
  });

  const summary = {
    processed: 0,
    completed: 0,
    skippedShared: 0,
    failed: 0,
    tasks: [],
  };

  for (const task of tasks) {
    summary.processed += 1;
    try {
      const stillReferenced = await isAssetReferencedInDb(
        { publicId: task.publicId, url: task.url },
        dbClient
      );

      if (stillReferenced) {
        const updated = await dbClient.mediaCleanupTask.update({
          where: { id: task.id },
          data: {
            status: 'Skipped_Shared',
            completedAt: new Date(),
            lastError: 'Asset is still referenced by another record',
          },
        });
        summary.skippedShared += 1;
        summary.tasks.push(updated);
        continue;
      }

      if (task.storageProvider === 'cloudinary') {
        await destroyCloudinaryAsset(task.publicId, {
          resourceType: task.resourceType || 'image',
          cloudinaryClient,
        });
      } else if (task.storageProvider === 'local') {
        await safeDeleteLocalAsset(task.publicId);
      }

      const updated = await dbClient.mediaCleanupTask.update({
        where: { id: task.id },
        data: {
          status: 'Completed',
          attempts: task.attempts + 1,
          lastError: null,
          nextRetryAt: null,
          completedAt: new Date(),
        },
      });
      summary.completed += 1;
      summary.tasks.push(updated);
    } catch (err) {
      const nextAttempts = task.attempts + 1;
      const exhausted = nextAttempts >= MAX_CLEANUP_ATTEMPTS;
      const delaySeconds = Math.min(3600, Math.pow(2, nextAttempts) * 30);
      const nextRetryAt = exhausted ? null : new Date(Date.now() + delaySeconds * 1000);
      const safeMsg = String(err?.message || 'External deletion failed').slice(0, 500);

      const updated = await dbClient.mediaCleanupTask.update({
        where: { id: task.id },
        data: {
          status: exhausted ? 'Failed' : 'Pending',
          attempts: nextAttempts,
          lastError: safeMsg,
          nextRetryAt,
        },
      });
      summary.failed += 1;
      summary.tasks.push(updated);
    }
  }

  return summary;
};

export const listMediaCleanupTasks = async ({ status = null, limit = 50 } = {}, dbClient = prisma) => {
  const where = status ? { status } : {};
  return dbClient.mediaCleanupTask.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: Math.min(100, Math.max(1, Number(limit) || 50)),
  });
};

export const retryMediaCleanupTasks = async (
  { includeFailed = true, limit = 25, cloudinaryClient = null } = {},
  dbClient = prisma
) => {
  if (includeFailed) {
    await dbClient.mediaCleanupTask.updateMany({
      where: { status: 'Failed' },
      data: { status: 'Pending', attempts: 0, nextRetryAt: null },
    });
  } else {
    await dbClient.mediaCleanupTask.updateMany({
      where: { status: 'Pending' },
      data: { nextRetryAt: null },
    });
  }

  return processMediaCleanupTasks(null, { limit, cloudinaryClient, dbClient });
};
