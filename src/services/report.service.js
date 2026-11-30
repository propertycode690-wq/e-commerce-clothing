import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { ROLES } from '../utils/constants.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordAuditLog } from './audit.service.js';

const REPORT_CATALOG = [
  {
    id: 'sales_summary',
    title: 'GMV & Sales Revenue Summary',
    description: 'Order-level revenue, discounts, taxes, and payment methods.',
    type: 'Financial Report',
  },
  {
    id: 'gst_tax',
    title: 'GST & Indirect Tax Ledger',
    description: 'Order tax totals and taxable subtotals for GST filings.',
    type: 'Tax & Compliance',
  },
  {
    id: 'inventory_valuation',
    title: 'Warehouse Stock Valuation & Audit',
    description: 'Product SKUs, stock quantities, cost prices, and retail MRPs.',
    type: 'Inventory Audit',
  },
  {
    id: 'customer_ltv',
    title: 'Customer Lifetime Value & Segment Ledger',
    description: 'Customer segments, order counts, AOV, and cumulative LTV.',
    type: 'Customer CRM',
  },
  {
    id: 'shipping_logistics',
    title: 'Shipping & Courier Logistics Report',
    description: 'Order courier partners, AWB tracking numbers, and delivery states.',
    type: 'Logistics SLA',
  },
  {
    id: 'returns_refunds',
    title: 'Returns & Refunds Reconciliation',
    description: 'RMA requests, statuses, refund references, and payout status.',
    type: 'RMA Reconciliation',
  },
];

const escapeCsv = (val) => {
  const raw = val === null || val === undefined ? '' : String(val);
  // Neutralize spreadsheet formula prefixes (=, +, -, @, tab, CR)
  const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
};

const toCsv = (headers, rows) => {
  const lines = [headers.map(escapeCsv).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsv).join(','));
  }
  return lines.join('\n');
};

const buildReportCsv = async (reportType, dateRange = 'all_time') => {
  let createdAtFilter;
  const now = new Date();
  if (dateRange === 'last_30_days') {
    createdAtFilter = { gte: new Date(now.getTime() - 30 * 86400000) };
  } else if (dateRange === 'current_month') {
    createdAtFilter = { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) };
  }

  switch (reportType) {
    case 'sales_summary':
    case 'gst_tax': {
      const orders = await prisma.order.findMany({
        where: createdAtFilter ? { createdAt: createdAtFilter } : {},
        include: { customerProfile: { select: { name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
      });
      const headers = ['Order Number', 'Customer', 'Subtotal', 'Discount', 'Shipping', 'Tax', 'Total', 'Payment Status', 'Order Status', 'Date'];
      const rows = orders.map((o) => [
        o.orderNumber,
        o.customerProfile?.name || '',
        o.subtotal,
        o.discountAmount,
        o.shippingFee,
        o.taxAmount,
        o.totalAmount,
        o.paymentStatus,
        o.orderStatus,
        o.createdAt.toISOString(),
      ]);
      return toCsv(headers, rows);
    }

    case 'inventory_valuation': {
      const products = await prisma.product.findMany({
        include: { category: { select: { name: true } } },
        orderBy: { name: 'asc' },
      });
      const headers = ['SKU', 'Product Name', 'Category', 'Stock', 'Price', 'Cost Price', 'Status'];
      const rows = products.map((p) => [
        p.sku,
        p.name,
        p.category?.name || '',
        p.stock,
        p.price,
        p.costPrice ?? '',
        p.status,
      ]);
      return toCsv(headers, rows);
    }

    case 'customer_ltv': {
      const customers = await prisma.customerProfile.findMany({
        orderBy: { totalSpent: 'desc' },
      });
      const headers = ['Name', 'Email', 'City', 'Segment', 'Total Orders', 'Total Spent', 'AOV'];
      const rows = customers.map((c) => [
        c.name,
        c.email,
        c.city || '',
        c.segment,
        c.totalOrders,
        c.totalSpent,
        c.averageOrderValue,
      ]);
      return toCsv(headers, rows);
    }

    case 'shipping_logistics': {
      const shipments = await prisma.shipment.findMany({
        include: { order: { select: { orderNumber: true } } },
        orderBy: { createdAt: 'desc' },
      });
      const headers = ['Order Number', 'Courier', 'AWB Number', 'Status', 'Shipped At', 'Delivered At'];
      const rows = shipments.map((s) => [
        s.order?.orderNumber || '',
        s.courierName,
        s.awbNumber || '',
        s.status,
        s.shippedAt ? s.shippedAt.toISOString() : '',
        s.deliveredAt ? s.deliveredAt.toISOString() : '',
      ]);
      return toCsv(headers, rows);
    }

    case 'returns_refunds': {
      const returns = await prisma.returnRequest.findMany({
        include: { order: { select: { orderNumber: true } } },
        orderBy: { requestedAt: 'desc' },
      });
      const headers = ['Return Number', 'Order Number', 'Type', 'Item', 'Amount', 'Status', 'Requested At'];
      const rows = returns.map((r) => [
        r.returnNumber,
        r.order?.orderNumber || '',
        r.requestType,
        r.itemSummary,
        r.amount,
        r.status,
        r.requestedAt.toISOString(),
      ]);
      return toCsv(headers, rows);
    }

    default:
      throw new ApiError(422, `Unsupported reportType: ${reportType}`, {
        code: 'INVALID_REPORT_TYPE',
      });
  }
};

export const listReportsAndExports = async (user, query = {}) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 20, maxLimit: 100 });
  const where = user.role === ROLES.ADMIN ? {} : { generatedByUserId: user.id };

  const [total, exports, orderAgg, products] = await Promise.all([
    prisma.reportExport.count({ where }),
    prisma.reportExport.findMany({
      where,
      include: { generatedBy: { select: { id: true, name: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.order.aggregate({
      where: {
        orderStatus: { notIn: ['Cancelled', 'Returned'] },
        paymentStatus: { not: 'Failed' },
      },
      _sum: { totalAmount: true, taxAmount: true },
    }),
    prisma.product.findMany({
      where: { status: { not: 'Archived' } },
      select: { stock: true, costPrice: true, price: true },
    }),
  ]);

  let warehouseValuation = 0;
  let stockUnitsOnHand = 0;
  for (const p of products) {
    stockUnitsOnHand += p.stock;
    const unitCost = p.costPrice !== null ? Number(p.costPrice) : Number(p.price);
    warehouseValuation += unitCost * p.stock;
  }

  return {
    catalog: REPORT_CATALOG,
    exports: exports.map((exp) => ({
      id: exp.id,
      reportType: exp.reportType,
      format: exp.format,
      dateRange: exp.dateRange,
      fileName: exp.fileName,
      filename: exp.fileName,
      fileSize: exp.fileSize,
      status: exp.status,
      generatedByName: exp.generatedBy?.name || 'System',
      createdAt: exp.createdAt,
    })),
    summary: {
      totalExportedVolume: Math.round(Number(orderAgg._sum.totalAmount || 0) * 100) / 100,
      gstCollected: Math.round(Number(orderAgg._sum.taxAmount || 0) * 100) / 100,
      warehouseValuation: Math.round(warehouseValuation * 100) / 100,
      stockUnitsOnHand,
    },
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

export const generateReportExport = async (
  { reportType, format = 'csv', dateRange = 'all_time' },
  actorUser
) => {
  const csvContent = await buildReportCsv(reportType, dateRange);
  const byteSize = Buffer.byteLength(csvContent, 'utf8');
  const fileSize =
    byteSize >= 1024 ? `${(byteSize / 1024).toFixed(1)} KB` : `${byteSize} B`;
  const fileName = `LaPrimora_${reportType}_${Date.now()}.${format === 'excel' ? 'csv' : format}`;

  const created = await prisma.reportExport.create({
    data: {
      reportType,
      format,
      dateRange,
      fileName,
      fileSize,
      status: 'Ready',
      generatedByUserId: actorUser.id,
    },
    include: { generatedBy: { select: { id: true, name: true, role: true } } },
  });

  await recordAuditLog({
    actorUserId: actorUser.id,
    action: 'REPORT_GENERATED',
    entityType: 'ReportExport',
    entityId: created.id,
    summary: `Generated ${reportType} report (${fileName})`,
  });

  return { exportRecord: created, csvContent };
};

export const downloadReportExport = async (exportId, actorUser) => {
  const record = await prisma.reportExport.findUnique({
    where: { id: exportId },
  });

  if (!record) {
    throw new ApiError(404, 'Report export not found', { code: 'REPORT_NOT_FOUND' });
  }

  if (actorUser.role !== ROLES.ADMIN && record.generatedByUserId !== actorUser.id) {
    throw new ApiError(403, 'You do not have permission to access this report', {
      code: 'FORBIDDEN',
    });
  }

  const csvContent = await buildReportCsv(record.reportType, record.dateRange);
  return { record, csvContent };
};
