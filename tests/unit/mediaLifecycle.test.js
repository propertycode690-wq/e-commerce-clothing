import { describe, expect, it, vi } from 'vitest';
import {
  destroyCloudinaryAsset,
  processMediaCleanupTasks,
  resolveAssetCleanupTarget,
} from '../../src/services/mediaLifecycle.service.js';

const createMockDb = (initialTasks = [], referenced = false) => {
  const tasks = new Map(initialTasks.map((t) => [t.id, { ...t }]));
  const refObj = referenced ? { id: 'ref-1' } : null;

  return {
    _tasks: tasks,
    productImage: { findFirst: vi.fn(async () => refObj) },
    category: { findFirst: vi.fn(async () => null) },
    brand: { findFirst: vi.fn(async () => null) },
    collection: { findFirst: vi.fn(async () => null) },
    campaign: { findFirst: vi.fn(async () => null) },
    storeSettings: { findFirst: vi.fn(async () => null) },
    mediaCleanupTask: {
      findMany: vi.fn(async ({ where }) => {
        const ids = where?.id?.in;
        return Array.from(tasks.values()).filter((t) => {
          if (ids && !ids.includes(t.id)) return false;
          if (where?.status && t.status !== where.status) return false;
          return true;
        });
      }),
      update: vi.fn(async ({ where, data }) => {
        const cur = tasks.get(where.id);
        const next = { ...cur, ...data };
        tasks.set(where.id, next);
        return next;
      }),
    },
  };
};

describe('Media lifecycle & safe asset cleanup (MP-2)', () => {
  it('resolves cleanup targets without deriving Cloudinary publicId from URLs', () => {
    expect(
      resolveAssetCleanupTarget({
        url: 'https://res.cloudinary.com/demo/image/upload/v1/la-primora/products/item.jpg',
        publicId: 'la-primora/products/item',
        storageProvider: 'cloudinary',
      })
    ).toEqual({
      storageProvider: 'cloudinary',
      publicId: 'la-primora/products/item',
      url: 'https://res.cloudinary.com/demo/image/upload/v1/la-primora/products/item.jpg',
    });

    // External URL without publicId must not be deleted
    expect(
      resolveAssetCleanupTarget({
        url: 'https://images.unsplash.com/photo-123456',
      })
    ).toBeNull();

    // Explicit external provider must never be deleted
    expect(
      resolveAssetCleanupTarget({
        url: 'https://images.unsplash.com/photo-123456',
        storageProvider: 'external',
      })
    ).toBeNull();

    // Legacy /uploads/ record without storageProvider resolves to local
    expect(
      resolveAssetCleanupTarget({
        url: '/uploads/1700000000-kurta.jpg',
      })
    ).toEqual({
      storageProvider: 'local',
      publicId: '1700000000-kurta.jpg',
      url: '/uploads/1700000000-kurta.jpg',
    });
  });

  it('destroys Cloudinary assets cleanly and handles not-found idempotently', async () => {
    const client = {
      uploader: {
        destroy: vi
          .fn()
          .mockResolvedValueOnce({ result: 'ok' })
          .mockResolvedValueOnce({ result: 'not found' }),
      },
    };

    const res1 = await destroyCloudinaryAsset('la-primora/products/a', { cloudinaryClient: client });
    expect(res1).toMatchObject({ deleted: true, result: 'ok' });

    const res2 = await destroyCloudinaryAsset('la-primora/products/b', { cloudinaryClient: client });
    expect(res2).toMatchObject({ deleted: true, result: 'not found' });

    await expect(destroyCloudinaryAsset('../bad', { cloudinaryClient: client })).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_PUBLIC_ID',
    });
  });

  it('skips shared assets that are still referenced in DB', async () => {
    const mockDb = createMockDb(
      [
        {
          id: 'task-shared',
          publicId: 'la-primora/products/shared-1',
          url: 'https://res.cloudinary.com/demo/image/upload/v1/shared.jpg',
          storageProvider: 'cloudinary',
          resourceType: 'image',
          status: 'Pending',
          attempts: 0,
        },
      ],
      true
    );

    const destroySpy = vi.fn();
    const summary = await processMediaCleanupTasks(['task-shared'], {
      dbClient: mockDb,
      cloudinaryClient: { uploader: { destroy: destroySpy } },
    });

    expect(destroySpy).not.toHaveBeenCalled();
    expect(summary.skippedShared).toBe(1);
    expect(mockDb._tasks.get('task-shared').status).toBe('Skipped_Shared');
  });

  it('tracks failed deletions with backoff and completes on subsequent retry', async () => {
    const mockDb = createMockDb(
      [
        {
          id: 'task-retry',
          publicId: 'la-primora/products/retry-1',
          url: 'https://res.cloudinary.com/demo/image/upload/v1/retry.jpg',
          storageProvider: 'cloudinary',
          resourceType: 'image',
          status: 'Pending',
          attempts: 0,
        },
      ],
      false
    );

    const failingClient = {
      uploader: {
        destroy: vi.fn().mockRejectedValueOnce(new Error('Transient 503')),
      },
    };

    const failSummary = await processMediaCleanupTasks(['task-retry'], {
      dbClient: mockDb,
      cloudinaryClient: failingClient,
    });
    expect(failSummary.failed).toBe(1);
    const afterFail = mockDb._tasks.get('task-retry');
    expect(afterFail.status).toBe('Pending');
    expect(afterFail.attempts).toBe(1);
    expect(afterFail.nextRetryAt).toBeInstanceOf(Date);

    // Next retry succeeds
    const okClient = {
      uploader: {
        destroy: vi.fn().mockResolvedValueOnce({ result: 'ok' }),
      },
    };
    const okSummary = await processMediaCleanupTasks(['task-retry'], {
      dbClient: mockDb,
      cloudinaryClient: okClient,
    });
    expect(okSummary.completed).toBe(1);
    expect(mockDb._tasks.get('task-retry').status).toBe('Completed');
    expect(mockDb._tasks.get('task-retry').attempts).toBe(2);
  });
});
