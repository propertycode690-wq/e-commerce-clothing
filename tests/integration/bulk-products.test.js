import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { env } from '../../src/config/env.js';
import {
  resetCloudinaryClientOverride,
  setCloudinaryClientOverride,
} from '../../src/services/cloudinary.service.js';
import { ensureDefaultPermissions } from '../../src/services/rbac.service.js';
import { hashPassword } from '../../src/utils/password.js';

const cleanupTestCatalog = async () => {
  await prisma.auditLog.deleteMany();
  await prisma.inventoryMovement.deleteMany();
  await prisma.productImage.deleteMany();
  await prisma.productVariant.deleteMany();
  await prisma.product.deleteMany();
  await prisma.brand.deleteMany();
  await prisma.category.deleteMany();
  await prisma.storeSettings.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.rolePermission.deleteMany();
  await prisma.user.deleteMany();
};

const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const buildXlsxBuffer = async (headers, rows) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Products');
  ws.addRow(headers);
  for (const r of rows) {
    ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
};

describe('Bulk Product Upload System (Excel, CSV, RBAC, Media, Validation & Import)', () => {
  let adminToken;
  let managerToken;
  let customerToken;
  let catWomenId;
  let catMenId;
  let catKidsId;
  let catAccId;

  beforeAll(async () => {
    expect(env.DATABASE_URL).toContain('e_commerce_test');
    await cleanupTestCatalog();
    await ensureDefaultPermissions();

    const pw = await hashPassword('BulkTest@123');
    await prisma.user.createMany({
      data: [
        { name: 'Bulk Admin', email: 'bulkadmin@laprimora.test', passwordHash: pw, role: 'Admin', status: 'Active' },
        { name: 'Bulk Manager', email: 'bulkmgr@laprimora.test', passwordHash: pw, role: 'Manager', status: 'Active' },
        { name: 'Bulk Customer', email: 'bulkcust@laprimora.test', passwordHash: pw, role: 'Customer', status: 'Active' },
      ],
    });

    const [aLogin, mLogin, cLogin] = await Promise.all([
      request(app).post('/api/auth/login').send({ email: 'bulkadmin@laprimora.test', password: 'BulkTest@123' }),
      request(app).post('/api/auth/login').send({ email: 'bulkmgr@laprimora.test', password: 'BulkTest@123' }),
      request(app).post('/api/auth/login').send({ email: 'bulkcust@laprimora.test', password: 'BulkTest@123' }),
    ]);

    adminToken = aLogin.body.data.accessToken;
    managerToken = mLogin.body.data.accessToken;
    customerToken = cLogin.body.data.accessToken;

    const categories = await Promise.all([
      prisma.category.create({ data: { name: "Women's Western", slug: 'womens-western', isActive: true } }),
      prisma.category.create({ data: { name: "Men's Casuals", slug: 'mens-casuals', isActive: true } }),
      prisma.category.create({ data: { name: 'Kids Collection', slug: 'kids-collection', isActive: true } }),
      prisma.category.create({ data: { name: 'Accessories', slug: 'accessories', isActive: true } }),
    ]);
    [catWomenId, catMenId, catKidsId, catAccId] = categories.map((c) => c.id);
  });

  afterAll(async () => {
    resetCloudinaryClientOverride();
    await cleanupTestCatalog();
    await prisma.$disconnect();
  });

  it('enforces Admin-only access across bulk upload endpoints', async () => {
    const unauth = await request(app).get('/api/products/bulk/meta');
    expect(unauth.status).toBe(401);

    const cust = await request(app)
      .get('/api/products/bulk/meta')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(cust.status).toBe(403);

    const mgr = await request(app)
      .post('/api/products/bulk/import')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ rows: [] });
    expect(mgr.status).toBe(403);

    const adm = await request(app)
      .get('/api/products/bulk/meta')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adm.status).toBe(200);
    expect(adm.body.data.categories.length).toBe(4);
  });

  it('downloads valid .xlsx and .csv templates populated with real DB categories', async () => {
    const xlsxRes = await request(app)
      .get('/api/products/bulk/template?format=xlsx')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain('spreadsheetml');
    expect(xlsxRes.body.subarray(0, 2).toString()).toBe('PK');

    const csvRes = await request(app)
      .get('/api/products/bulk/template?format=csv')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('sku,name,categoryId');
    expect(csvRes.text).toContain('LP-SAMPLE-W-001');
  });

  it('rejects unsupported file extensions and corrupted Excel files', async () => {
    const badExt = await request(app)
      .post('/api/products/bulk/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from('hello'), 'malware.exe');
    expect(badExt.status).toBe(400);
    expect(badExt.body.error.code).toBe('INVALID_BULK_FILE_TYPE');

    const badXlsx = await request(app)
      .post('/api/products/bulk/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from('not-really-xlsx'), 'corrupt.xlsx');
    expect(badXlsx.status).toBe(400);
    expect(badXlsx.body.error.code).toBe('INVALID_XLSX_FILE');
  });

  it('supports local fallback & Cloudinary uploads and binds images during bulk preview/import', async () => {
    // 1. Local fallback (default when Cloudinary not enabled)
    const localUp = await request(app)
      .post('/api/uploads/image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', VALID_1X1_PNG, 'bulk-local-shirt.png');
    expect(localUp.status).toBe(201);
    expect(localUp.body.data.file.storageProvider).toBe('local');
    const localUrl = localUp.body.data.file.url;
    expect(localUrl).toMatch(/^\/uploads\//);

    // 2. Configure Cloudinary via Settings API + verify /bulk/meta never exposes secrets
    const cfgRes = await request(app)
      .put('/api/settings/media/cloudinary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cloudName: 'test-cloud',
        apiKey: '1234567890',
        apiSecret: 'super-secret-xyz',
        folder: 'laprimora/bulk',
        enabled: true,
      });
    expect(cfgRes.status).toBe(200);

    const metaRes = await request(app)
      .get('/api/products/bulk/meta')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(metaRes.status).toBe(200);
    expect(metaRes.body.data.storage.provider).toBe('cloudinary');
    expect(JSON.stringify(metaRes.body.data)).not.toContain('super-secret-xyz');

    setCloudinaryClientOverride({
      uploader: {
        upload: async () => ({
          public_id: 'laprimora/bulk/dress',
          secure_url: 'https://res.cloudinary.com/test-cloud/image/upload/v1/laprimora/bulk/dress.png',
          width: 800,
          height: 1000,
        }),
        destroy: async () => ({ result: 'ok' }),
      },
    });

    const cloudUp = await request(app)
      .post('/api/uploads/image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', VALID_1X1_PNG, 'bulk-cloud-dress.png');
    expect(cloudUp.status).toBe(201);
    expect(cloudUp.body.data.file.storageProvider).toBe('cloudinary');
    expect(cloudUp.body.data.file.url).toContain('res.cloudinary.com');

    // 3. Test preview-rows binding filename 'bulk-cloud-dress.png' + ambiguous category override
    const revalRes = await request(app)
      .post('/api/products/bulk/preview-rows')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rows: [
          {
            rowNumber: 2,
            raw: {
              sku: 'MEDIA-MAP-001',
              name: 'Silk Evening Gown',
              category: 'Women', // ambiguous partial match!
              price: 3999,
              images: 'bulk-cloud-dress.png',
              stock: 5,
              status: 'Draft',
            },
          },
        ],
        uploadedMediaMap: {
          'bulk-cloud-dress.png': cloudUp.body.data.file,
        },
      });
    expect(revalRes.status).toBe(200);
    expect(revalRes.body.data.rows[0].validationStatus).toBe('error');
    expect(revalRes.body.data.rows[0].preview.categoryAmbiguous).toBe(true);
    expect(revalRes.body.data.rows[0].preview.images[0]).toContain('res.cloudinary.com');

    const resolvedRes = await request(app)
      .post('/api/products/bulk/preview-rows')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rows: [
          {
            rowNumber: 2,
            raw: {
              sku: 'MEDIA-MAP-001',
              name: 'Silk Evening Gown',
              category: 'Women',
              price: 3999,
              images: 'bulk-cloud-dress.png',
              stock: 5,
              status: 'Draft',
            },
          },
        ],
        categoryOverrides: { 2: catWomenId },
        uploadedMediaMap: {
          'bulk-cloud-dress.png': cloudUp.body.data.file,
        },
      });
    expect(resolvedRes.status).toBe(200);
    expect(resolvedRes.body.data.rows[0].validationStatus).toBe('valid');

    // Reset Cloudinary & delete local test image
    await request(app)
      .put('/api/settings/media/cloudinary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: false });
    resetCloudinaryClientOverride();

    await request(app)
      .post('/api/uploads/delete')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ url: localUrl, storageProvider: 'local' });
  });

  it('imports 18 valid clothing products across categories, skips/reports invalid rows cleanly, enforces idempotency & preserves Draft visibility', async () => {
    const headers = [
      'sku',
      'name',
      'category',
      'targetGender',
      'brand',
      'description',
      'price',
      'compareAtPrice',
      'costPrice',
      'badge',
      'tags',
      'images',
      'sizes',
      'colors',
      'variants',
      'stock',
      'weightKg',
      'freeShipping',
      'flashSale',
      'status',
    ];

    const categorySequence = [
      { cat: "Women's Western", gender: 'women', count: 5 },
      { cat: "Men's Casuals", gender: 'men', count: 5 },
      { cat: 'Kids Collection', gender: 'kids_boy', count: 4 },
      { cat: 'Accessories', gender: 'unisex', count: 4 },
    ];

    const validRows = [];
    let counter = 1;
    for (const grp of categorySequence) {
      for (let i = 0; i < grp.count; i += 1) {
        const sku = `BLK-E2E-${String(counter).padStart(3, '0')}`;
        const status = counter <= 3 ? 'Published' : 'DRAFT';
        const useJsonVariants = counter % 2 === 0;
        const variantsJson = useJsonVariants
          ? JSON.stringify([
              { size: 'S', color: 'Black', stock: 7, sku: `${sku}-S-BLK` },
              { size: 'M', color: 'Black', stock: 8, sku: `${sku}-M-BLK` },
            ])
          : '';
        validRows.push([
          sku,
          `Atelier Garment #${counter}`,
          grp.cat,
          grp.gender,
          'La Primora Studio',
          `Tailored garment #${counter} across ${grp.cat}`,
          1299 + counter * 100,
          1999 + counter * 100,
          550 + counter * 20,
          counter % 3 === 0 ? 'Bestseller' : 'New Arrival',
          `${grp.gender},atelier,sample`,
          'https://res.cloudinary.com/demo/image/upload/sample.jpg',
          useJsonVariants ? '' : 'M,L',
          useJsonVariants ? '' : 'Ivory,Navy',
          variantsJson,
          useJsonVariants ? 99 : 20, // variant sum (15) overrides 99 cleanly
          0.35,
          'True',
          'False',
          status,
        ]);
        counter += 1;
      }
    }

    // Add 3 intentional invalid rows to verify strict error reporting & non-creation of invalid products/categories
    const invalidRows = [
      // Duplicate SKU inside file
      ['BLK-E2E-001', 'Duplicate SKU Product', "Women's Western", 'women', 'La Primora Studio', '', 1499, '', '', '', '', '', '', '', '', 10, 0.3, 'true', 'false', 'Draft'],
      // Non-existent / unmapped category (must NOT auto-create!)
      ['BLK-BAD-CAT', 'Unknown Category Dress', 'Astronaut Suits', 'women', 'La Primora Studio', '', 1499, '', '', '', '', '', '', '', '', 10, 0.3, 'true', 'false', 'Draft'],
      // Disallowed Base64 image & missing name
      ['BLK-BAD-IMG', '', "Men's Casuals", 'men', 'La Primora Studio', '', -100, '', '', '', '', 'data:image/png;base64,AAAA', '', '', '', 5, 0.2, 'true', 'false', 'Draft'],
    ];

    const xlsxBuffer = await buildXlsxBuffer(headers, [...validRows, ...invalidRows]);

    // 1. Preview via /bulk/preview
    const previewRes = await request(app)
      .post('/api/products/bulk/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', xlsxBuffer, 'catalog-21.xlsx');

    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.totalRows).toBe(21);
    expect(previewRes.body.data.errorCount).toBe(3);
    expect(previewRes.body.data.importableCount).toBe(18);

    // Ensure variant stock override warning appeared
    const rowWithVariantOverride = previewRes.body.data.rows.find((r) => r.preview.sku === 'BLK-E2E-002');
    expect(rowWithVariantOverride.validationStatus).toBe('warning');
    expect(rowWithVariantOverride.preview.stock).toBe(15);

    // 2. Import via /bulk/import with idempotencyKey
    const idempotencyKey = 'test-bulk-import-key-1';
    const importRes = await request(app)
      .post('/api/products/bulk/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('idempotencyKey', idempotencyKey)
      .field('batchSize', '6')
      .attach('file', xlsxBuffer, 'catalog-21.xlsx');

    expect(importRes.status).toBe(200);
    expect(importRes.body.data.summary).toEqual({
      total: 21,
      imported: 18,
      failed: 0,
      skipped: 2,
      duplicates: 1,
    });
    expect(importRes.body.data.errors.length).toBe(3);
    expect(importRes.body.data.errorReportCsv).toContain('BLK-BAD-CAT');
    expect(importRes.body.data.errorReportCsv).toContain('BLK-E2E-001');

    // Verify no duplicate categories were auto-created ("Astronaut Suits" must NOT exist!)
    const catCount = await prisma.category.count();
    expect(catCount).toBe(4);
    const badCat = await prisma.category.findFirst({ where: { name: 'Astronaut Suits' } });
    expect(badCat).toBeNull();

    // Verify idempotent re-submission does not duplicate or error
    const repeatRes = await request(app)
      .post('/api/products/bulk/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('idempotencyKey', idempotencyKey)
      .attach('file', xlsxBuffer, 'catalog-21.xlsx');

    expect(repeatRes.status).toBe(200);
    expect(repeatRes.body.data.deduplicated).toBe(true);
    expect(repeatRes.body.data.summary.imported).toBe(18);

    // Verify exact DB counts: 18 products total (3 Published + 15 Draft)
    const dbProductCount = await prisma.product.count();
    expect(dbProductCount).toBe(18);

    // Verify Admin sees all 18, while Customer only sees 3 Published!
    const adminList = await request(app)
      .get('/api/products?limit=50')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminList.body.data.products.length).toBe(18);

    const custList = await request(app)
      .get('/api/products?limit=50')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custList.body.data.products.length).toBe(3);
    expect(custList.body.data.products.every((p) => p.status === 'Published')).toBe(true);

    // Verify variant inventory movement created cleanly
    const prod2 = await prisma.product.findUnique({
      where: { sku: 'BLK-E2E-002' },
      include: { variants: true, inventoryMovements: true },
    });
    expect(prod2.stock).toBe(15);
    expect(prod2.variants.length).toBe(2);
    expect(prod2.inventoryMovements.length).toBe(2);

    // Verify single Add Product still works independently
    const singleRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Single Added Couture Gown',
        sku: 'SINGLE-IND-001',
        categoryId: catWomenId,
        price: 5499,
        stock: 5,
        status: 'Published',
      });
    expect(singleRes.status).toBe(201);
  });
});
