import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { resolveUploadFolder, storageConfig } from '../../src/config/storage.js';
import { deleteUploadedFile, processUploadedFiles } from '../../src/services/upload.service.js';

const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const createMockCloudinaryClient = (handler) => ({
  uploader: {
    upload_stream(options, cb) {
      const chunks = [];
      return new Writable({
        write(chunk, _encoding, next) {
          chunks.push(chunk);
          next();
        },
        final(next) {
          const buf = Buffer.concat(chunks);
          handler({ options, buffer: buf }, cb);
          next();
        },
      });
    },
  },
});

describe('Cloudinary upload foundation (MP-1)', () => {
  it('resolves predictable folder scopes and rejects path traversal', () => {
    const base = storageConfig.cloudinaryFolder;
    expect(resolveUploadFolder('products')).toBe(`${base}/products`);
    expect(resolveUploadFolder('categories')).toBe(`${base}/categories`);
    expect(resolveUploadFolder('brands')).toBe(`${base}/brands`);
    expect(resolveUploadFolder('collections')).toBe(`${base}/collections`);
    expect(resolveUploadFolder('campaigns')).toBe(`${base}/campaigns`);
    expect(resolveUploadFolder('store')).toBe(`${base}/store`);
    expect(resolveUploadFolder()).toBe(`${base}/general`);

    expect(() => resolveUploadFolder('../secrets')).toThrow(/Invalid upload folder/i);
    expect(() => resolveUploadFolder('unknown-scope')).toThrow(/Unsupported upload folder/i);
  });

  it('rejects empty, oversized, wrong-MIME, and spoofed-signature files before upload', async () => {
    const mockClient = createMockCloudinaryClient((_req, cb) => {
      cb(null, { secure_url: 'https://res.cloudinary.com/demo/image/upload/v1/x.png', public_id: 'x' });
    });

    await expect(processUploadedFiles([], { cloudinaryClient: mockClient })).rejects.toMatchObject({
      statusCode: 400,
      code: 'NO_FILE_UPLOADED',
    });

    await expect(
      processUploadedFiles(
        [{ originalname: 'bad.txt', mimetype: 'text/plain', buffer: VALID_1X1_PNG, size: VALID_1X1_PNG.length }],
        { cloudinaryClient: mockClient }
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_FILE_TYPE' });

    await expect(
      processUploadedFiles(
        [{ originalname: 'fake.png', mimetype: 'image/png', buffer: Buffer.from('not-an-image-at-all'), size: 19 }],
        { cloudinaryClient: mockClient }
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_IMAGE_CONTENT' });

    await expect(
      processUploadedFiles(
        [{ originalname: 'empty.png', mimetype: 'image/png', buffer: Buffer.alloc(0), size: 0 }],
        { cloudinaryClient: mockClient }
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'EMPTY_FILE' });

    const oversized = Buffer.concat([VALID_1X1_PNG, Buffer.alloc(5 * 1024 * 1024 + 10)]);
    await expect(
      processUploadedFiles(
        [{ originalname: 'huge.png', mimetype: 'image/png', buffer: oversized, size: oversized.length }],
        { cloudinaryClient: mockClient }
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'UPLOAD_ERROR' });

    const tooMany = Array.from({ length: 9 }, (_, idx) => ({
      originalname: `img-${idx}.png`,
      mimetype: 'image/png',
      buffer: VALID_1X1_PNG,
      size: VALID_1X1_PNG.length,
    }));
    await expect(processUploadedFiles(tooMany, { cloudinaryClient: mockClient })).rejects.toMatchObject({
      statusCode: 400,
      code: 'TOO_MANY_FILES',
    });
  });

  it('classifies Cloudinary auth errors safely without leaking secrets', async () => {
    const authFailClient = createMockCloudinaryClient((_req, cb) => {
      cb({ http_code: 401, message: 'Invalid Signature secret_xyz' });
    });

    await expect(
      processUploadedFiles(
        [{ originalname: 'ok.png', mimetype: 'image/png', buffer: VALID_1X1_PNG, size: VALID_1X1_PNG.length }],
        { cloudinaryClient: authFailClient }
      )
    ).rejects.toMatchObject({
      statusCode: 502,
      code: 'CLOUDINARY_AUTH_ERROR',
    });
  });

  it('uploads single valid image to Cloudinary and returns complete metadata', async () => {
    let capturedFolder = null;
    const mockClient = createMockCloudinaryClient(({ options }, cb) => {
      capturedFolder = options.folder;
      cb(null, {
        secure_url: 'https://res.cloudinary.com/demo/image/upload/v123/la-primora/products/dress_abc.png',
        public_id: 'la-primora/products/dress_abc',
        format: 'png',
        resource_type: 'image',
        width: 800,
        height: 1000,
        bytes: VALID_1X1_PNG.length,
      });
    });

    const result = await processUploadedFiles(
      [{ originalname: 'dress.png', mimetype: 'image/png', buffer: VALID_1X1_PNG, size: VALID_1X1_PNG.length }],
      { folder: 'products', cloudinaryClient: mockClient }
    );

    expect(capturedFolder).toBe(`${storageConfig.cloudinaryFolder}/products`);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      url: 'https://res.cloudinary.com/demo/image/upload/v123/la-primora/products/dress_abc.png',
      publicId: 'la-primora/products/dress_abc',
      storageProvider: 'cloudinary',
      format: 'png',
      resourceType: 'image',
      width: 800,
      height: 1000,
      originalName: 'dress.png',
      mimeType: 'image/png',
    });
  });

  it('cleans up temporary disk files on both success and failure', async () => {
    const tmpSuccess = path.join(os.tmpdir(), `laprimora-test-ok-${Date.now()}.png`);
    const tmpFail = path.join(os.tmpdir(), `laprimora-test-fail-${Date.now()}.png`);
    await fs.writeFile(tmpSuccess, VALID_1X1_PNG);
    await fs.writeFile(tmpFail, VALID_1X1_PNG);

    const okClient = createMockCloudinaryClient((_req, cb) => {
      cb(null, {
        secure_url: 'https://res.cloudinary.com/demo/image/upload/v1/ok.png',
        public_id: 'la-primora/general/ok',
        format: 'png',
        resource_type: 'image',
        width: 1,
        height: 1,
      });
    });

    await processUploadedFiles(
      [{ originalname: 'ok.png', mimetype: 'image/png', path: tmpSuccess, size: VALID_1X1_PNG.length }],
      { cloudinaryClient: okClient }
    );
    await expect(fs.access(tmpSuccess)).rejects.toThrow();

    const failClient = createMockCloudinaryClient((_req, cb) => {
      const err = new Error('connect ETIMEDOUT');
      err.code = 'ETIMEDOUT';
      cb(err);
    });

    await expect(
      processUploadedFiles(
        [{ originalname: 'fail.png', mimetype: 'image/png', path: tmpFail, size: VALID_1X1_PNG.length }],
        { cloudinaryClient: failClient }
      )
    ).rejects.toMatchObject({ statusCode: 504, code: 'CLOUDINARY_UPLOAD_TIMEOUT' });
    await expect(fs.access(tmpFail)).rejects.toThrow();
  });

  it('reports partial failures in batch uploads without losing succeeded metadata', async () => {
    let callCount = 0;
    const partialClient = createMockCloudinaryClient((_req, cb) => {
      callCount += 1;
      if (callCount === 1) {
        return cb(null, {
          secure_url: 'https://res.cloudinary.com/demo/image/upload/v1/first.png',
          public_id: 'la-primora/products/first',
          format: 'png',
          resource_type: 'image',
          width: 100,
          height: 100,
        });
      }
      const err = new Error('Network unreachable');
      err.code = 'ECONNRESET';
      return cb(err);
    });

    await expect(
      processUploadedFiles(
        [
          { originalname: 'first.png', mimetype: 'image/png', buffer: VALID_1X1_PNG, size: VALID_1X1_PNG.length },
          { originalname: 'second.png', mimetype: 'image/png', buffer: VALID_1X1_PNG, size: VALID_1X1_PNG.length },
        ],
        { folder: 'products', cloudinaryClient: partialClient }
      )
    ).rejects.toMatchObject({
      statusCode: 502,
      code: 'PARTIAL_UPLOAD_FAILURE',
      details: {
        uploaded: [
          expect.objectContaining({
            url: 'https://res.cloudinary.com/demo/image/upload/v1/first.png',
            publicId: 'la-primora/products/first',
            storageProvider: 'cloudinary',
            originalName: 'first.png',
          }),
        ],
        failed: [
          expect.objectContaining({
            originalName: 'second.png',
            code: 'CLOUDINARY_NETWORK_ERROR',
          }),
        ],
      },
    });
  });

  it('validates legacy local delete identifier strictly', async () => {
    await expect(deleteUploadedFile('../etc/passwd')).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_FILE_ID',
    });
  });
});
