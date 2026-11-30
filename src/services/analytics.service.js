import { prisma } from '../config/database.js';
import { roundCurrency } from '../utils/formatters.js';
import { SEGMENT_RULES, syncStaleCustomerSegments } from './customer.service.js';

const RECOGNIZED_ORDER_WHERE = {
  orderStatus: { notIn: ['Cancelled', 'Returned'] },
  paymentStatus: { not: 'Failed' },
};

const buildDateFilter = (startDate, endDate, timeframe) => {
  if (startDate || endDate) {
    const range = {};
    if (startDate) range.gte = new Date(startDate);
    if (endDate) range.lte = new Date(endDate);
    return range;
  }

  const now = new Date();
  if (timeframe === '7d') {
    return { gte: new Date(now.getTime() - 7 * 86400000) };
  }
  if (timeframe === '30d') {
    return { gte: new Date(now.getTime() - 30 * 86400000) };
  }
  if (timeframe === '90d') {
    return { gte: new Date(now.getTime() - 90 * 86400000) };
  }
  if (timeframe === 'ytd') {
    return { gte: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)) };
  }
  return undefined;
};

const getBucketKey = (date, granularity) => {
  const d = new Date(date);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');

  if (granularity === 'daily') return `${year}-${month}-${day}`;
  if (granularity === 'yearly') return `${year}`;
  if (granularity === 'weekly') {
    const firstJan = new Date(Date.UTC(year, 0, 1));
    const days = Math.floor((d - firstJan) / 86400000);
    const week = String(Math.ceil((days + firstJan.getUTCDay() + 1) / 7)).padStart(2, '0');
    return `${year}-W${week}`;
  }
  return `${year}-${month}`;
};

const buildDailyBuckets = (orders, daysCount) => {
  const now = new Date();
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const bucketMap = new Map();

  for (let i = daysCount - 1; i >= 0; i -= 1) {
    const d = new Date(now.getTime() - i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    const label =
      daysCount <= 7 ? dayNames[d.getUTCDay()] : `${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
    bucketMap.set(iso, { date: iso, day: label, revenue: 0, orders: 0 });
  }

  for (const ord of orders) {
    const iso = new Date(ord.createdAt).toISOString().slice(0, 10);
    const b = bucketMap.get(iso);
    if (b) {
      b.revenue = roundCurrency(b.revenue + Number(ord.totalAmount));
      b.orders += 1;
    }
  }

  const list = Array.from(bucketMap.values());
  const maxRev = Math.max(0, ...list.map((d) => d.revenue));
  return list.map((d) => ({
    ...d,
    heightPercent: maxRev > 0 ? Math.max(8, Math.round((d.revenue / maxRev) * 100)) : 0,
    isPeak: maxRev > 0 && d.revenue === maxRev,
  }));
};

export const getDashboardAnalytics = async () => {
  const now = Date.now();
  const last7Start = new Date(now - 7 * 86400000);
  const prev7Start = new Date(now - 14 * 86400000);
  const last30Start = new Date(now - 30 * 86400000);

  const [
    orderAgg,
    statusGroups,
    totalCustomers,
    vipCount,
    categoriesCount,
    products,
    recentOrders,
    revenueOrders,
    soldItemsAgg,
    paymentGroups,
    reviewAgg,
    returnCount,
    last7Agg,
    prev7Agg,
  ] = await Promise.all([
    prisma.order.aggregate({
      where: RECOGNIZED_ORDER_WHERE,
      _sum: { totalAmount: true },
      _count: { id: true },
      _avg: { totalAmount: true },
    }),
    prisma.order.groupBy({
      by: ['orderStatus'],
      _count: { id: true },
    }),
    prisma.customerProfile.count(),
    prisma.customerProfile.count({ where: { segment: 'VIP' } }),
    prisma.category.count({ where: { isActive: true } }),
    prisma.product.findMany({
      where: { status: { not: 'Archived' } },
      include: {
        category: { select: { name: true } },
        images: { orderBy: { sortOrder: 'asc' }, take: 1 },
      },
      orderBy: [{ salesCount: 'desc' }, { revenueTotal: 'desc' }],
    }),
    prisma.order.findMany({
      take: 8,
      orderBy: { createdAt: 'desc' },
      include: {
        customerProfile: { select: { name: true, email: true } },
        items: true,
      },
    }),
    prisma.order.findMany({
      where: RECOGNIZED_ORDER_WHERE,
      select: { totalAmount: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.orderItem.aggregate({
      where: { order: RECOGNIZED_ORDER_WHERE },
      _sum: { quantity: true },
    }),
    prisma.order.groupBy({
      by: ['paymentMethod'],
      where: RECOGNIZED_ORDER_WHERE,
      _count: { id: true },
      _sum: { totalAmount: true },
    }),
    prisma.review.aggregate({
      where: { status: 'Approved' },
      _avg: { rating: true },
      _count: { id: true },
    }),
    prisma.returnRequest.count({ where: { status: { not: 'Rejected' } } }),
    prisma.order.aggregate({
      where: { ...RECOGNIZED_ORDER_WHERE, createdAt: { gte: last7Start } },
      _sum: { totalAmount: true },
    }),
    prisma.order.aggregate({
      where: {
        ...RECOGNIZED_ORDER_WHERE,
        createdAt: { gte: prev7Start, lt: last7Start },
      },
      _sum: { totalAmount: true },
    }),
  ]);

  const statusCounts = {
    Pending: 0,
    Confirmed: 0,
    Processing: 0,
    Shipped: 0,
    Delivered: 0,
    Cancelled: 0,
    Returned: 0,
  };
  let totalOrdersAll = 0;
  for (const row of statusGroups) {
    statusCounts[row.orderStatus] = row._count.id;
    totalOrdersAll += row._count.id;
  }

  let lowStockCount = 0;
  let outOfStockCount = 0;
  let activeProductsCount = 0;
  const categoryRevenueMap = new Map();

  for (const p of products) {
    if (p.status === 'Published') activeProductsCount += 1;
    if (p.stock === 0) outOfStockCount += 1;
    else if (p.stock <= p.lowStockThreshold) lowStockCount += 1;

    const catName = p.category?.name || 'Uncategorized';
    categoryRevenueMap.set(
      catName,
      roundCurrency((categoryRevenueMap.get(catName) || 0) + Number(p.revenueTotal || 0))
    );
  }

  const trendMap = new Map();
  for (const ord of revenueOrders) {
    const key = getBucketKey(ord.createdAt, 'monthly');
    const prev = trendMap.get(key) || { period: key, revenue: 0, orders: 0 };
    prev.revenue = roundCurrency(prev.revenue + Number(ord.totalAmount));
    prev.orders += 1;
    trendMap.set(key, prev);
  }

  const totalRevenue = roundCurrency(Number(orderAgg._sum.totalAmount || 0));
  const recognizedOrdersCount = orderAgg._count.id || 0;
  const averageOrderValue = roundCurrency(Number(orderAgg._avg.totalAmount || 0));
  const processingCount = statusCounts.Confirmed + statusCounts.Processing;

  const last7Rev = Number(last7Agg._sum.totalAmount || 0);
  const prev7Rev = Number(prev7Agg._sum.totalAmount || 0);
  const revenueGrowthPercent =
    prev7Rev > 0 ? roundCurrency(((last7Rev - prev7Rev) / prev7Rev) * 100) : null;
  const revenueGrowth =
    revenueGrowthPercent !== null
      ? `${revenueGrowthPercent >= 0 ? '+' : ''}${revenueGrowthPercent}%`
      : null;

  const deliveredRate =
    recognizedOrdersCount > 0
      ? roundCurrency((statusCounts.Delivered / recognizedOrdersCount) * 100)
      : null;
  const approvedReviewsCount = reviewAgg._count.id || 0;
  const averageRating =
    approvedReviewsCount > 0 && reviewAgg._avg.rating
      ? roundCurrency(Number(reviewAgg._avg.rating))
      : null;
  const returnRate =
    totalOrdersAll > 0 ? roundCurrency((returnCount / totalOrdersAll) * 100) : null;

  let storeHealthScore = null;
  if (totalOrdersAll > 0) {
    const cancelRate = (statusCounts.Cancelled / totalOrdersAll) * 100;
    const retPenalty = returnRate ?? 0;
    const ratingBonus = averageRating ? (averageRating - 4) * 5 : 0;
    storeHealthScore = Math.max(
      0,
      Math.min(100, Math.round(100 - cancelRate * 0.5 - retPenalty * 0.8 + ratingBonus))
    );
  }

  const ordersLast30 = revenueOrders.filter((o) => new Date(o.createdAt) >= last30Start);
  const dailySeries7d = buildDailyBuckets(ordersLast30, 7);
  const dailySeries30d = buildDailyBuckets(ordersLast30, 30);

  const paymentBreakdown = paymentGroups.map((g) => {
    const rev = roundCurrency(Number(g._sum.totalAmount || 0));
    return {
      paymentMethod: g.paymentMethod,
      count: g._count.id,
      revenue: rev,
      sharePercent: totalRevenue > 0 ? Math.round((rev / totalRevenue) * 100) : 0,
    };
  });

  // Rule-based operational signals derived strictly from DB counts (not AI-invented claims)
  const signals = [];
  if (lowStockCount > 0 || outOfStockCount > 0) {
    signals.push({
      type: 'stock',
      badge: 'Inventory Alert',
      title: `${lowStockCount + outOfStockCount} catalog SKU(s) need replenishment`,
      detail: `${lowStockCount} low-stock and ${outOfStockCount} out-of-stock active items detected in inventory.`,
    });
  }
  if (statusCounts.Pending > 0 || processingCount > 0) {
    signals.push({
      type: 'order',
      badge: 'Fulfillment Queue',
      title: `${statusCounts.Pending + processingCount} active order(s) awaiting dispatch`,
      detail: `${statusCounts.Pending} pending verification and ${processingCount} confirmed/processing orders in queue.`,
    });
  }
  if (products[0] && products[0].salesCount > 0) {
    signals.push({
      type: 'revenue',
      badge: 'Top Seller',
      title: `"${products[0].name}" leads catalog velocity`,
      detail: `${products[0].salesCount} unit(s) sold generating ${roundCurrency(Number(products[0].revenueTotal))} INR.`,
    });
  }

  return {
    accountingRule: 'Excludes Cancelled, Returned, and Failed orders from recognized revenue',
    overview: {
      totalRevenue,
      revenueGrowth,
      revenueGrowthPercent,
      totalOrders: totalOrdersAll,
      recognizedOrders: recognizedOrdersCount,
      totalCustomers,
      productsSold: soldItemsAgg._sum.quantity || 0,
      averageOrderValue,
      pendingOrders: statusCounts.Pending,
      processingOrders: processingCount,
      processingCount,
      deliveredOrders: statusCounts.Delivered,
      cancelledOrders: statusCounts.Cancelled,
      lowStockCount,
      outOfStockCount,
      totalActiveProducts: activeProductsCount,
      vipCount,
      categoriesCount,
      storeHealthScore,
    },
    health: {
      storeHealthScore,
      deliveredRate,
      averageRating,
      approvedReviewsCount,
      returnRate,
      totalReturns: returnCount,
    },
    signals,
    aiConfigured: false,
    salesChart: Array.from(trendMap.values()),
    dailySeries7d,
    dailySeries30d,
    paymentBreakdown,
    categoryShare: Array.from(categoryRevenueMap.entries()).map(([name, value]) => ({
      name,
      value,
    })),
    topSellingProducts: products.slice(0, 6).map((p) => ({
      id: p.id,
      name: p.name,
      sku: p.sku,
      category: p.category?.name || '',
      price: Number(p.price),
      stock: p.stock,
      salesCount: p.salesCount,
      revenueTotal: Number(p.revenueTotal),
      image: p.images?.[0]?.url || null,
    })),
    recentOrders: recentOrders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      customerName: o.customerProfile?.name || 'Customer',
      totalAmount: Number(o.totalAmount),
      orderStatus: o.orderStatus,
      paymentStatus: o.paymentStatus,
      createdAt: o.createdAt,
    })),
  };
};

export const getSalesAnalytics = async (query = {}) => {
  const timeframe = query.timeframe || 'all';
  const granularity = ['daily', 'weekly', 'monthly', 'yearly'].includes(query.granularity)
    ? query.granularity
    : timeframe === '7d' || timeframe === '30d'
    ? 'daily'
    : 'monthly';
  const createdAt = buildDateFilter(query.startDate, query.endDate, timeframe);

  const whereAll = createdAt ? { createdAt } : {};
  const whereActive = {
    ...whereAll,
    ...RECOGNIZED_ORDER_WHERE,
  };

  const [ordersActive, statusGroups, paymentGroups] = await Promise.all([
    prisma.order.findMany({
      where: whereActive,
      include: {
        items: {
          include: {
            product: {
              select: {
                category: { select: { name: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.order.groupBy({
      by: ['orderStatus'],
      where: whereAll,
      _count: { id: true },
      _sum: { totalAmount: true },
    }),
    prisma.order.groupBy({
      by: ['paymentMethod'],
      where: whereActive,
      _count: { id: true },
      _sum: { totalAmount: true },
    }),
  ]);

  const seriesMap = new Map();
  const categoryMap = new Map();
  let totalRevenue = 0;
  let totalCogs = 0;
  let totalShipping = 0;
  let totalUnitsSold = 0;

  for (const ord of ordersActive) {
    const amt = Number(ord.totalAmount);
    const ship = Number(ord.shippingFee || 0);
    let orderCost = 0;

    for (const item of ord.items) {
      const qty = Number(item.quantity || 0);
      orderCost += Number(item.costPrice || 0) * qty;
      totalUnitsSold += qty;

      const catName = item.product?.category?.name || 'Uncategorized';
      const catEntry = categoryMap.get(catName) || { name: catName, revenue: 0, count: 0 };
      catEntry.revenue = roundCurrency(catEntry.revenue + Number(item.lineTotal || 0));
      catEntry.count += qty;
      categoryMap.set(catName, catEntry);
    }

    const ordProfit = roundCurrency(amt - orderCost - ship);
    totalRevenue = roundCurrency(totalRevenue + amt);
    totalCogs = roundCurrency(totalCogs + orderCost);
    totalShipping = roundCurrency(totalShipping + ship);

    const key = getBucketKey(ord.createdAt, granularity);
    const bucket = seriesMap.get(key) || { period: key, day: key, revenue: 0, profit: 0, cogs: 0, orderCount: 0, orders: 0 };
    bucket.revenue = roundCurrency(bucket.revenue + amt);
    bucket.cogs = roundCurrency(bucket.cogs + orderCost);
    bucket.profit = roundCurrency(bucket.profit + ordProfit);
    bucket.orderCount += 1;
    bucket.orders += 1;
    seriesMap.set(key, bucket);
  }

  const netProfit = roundCurrency(totalRevenue - totalCogs - totalShipping);
  const profitMargin = totalRevenue > 0 ? roundCurrency((netProfit / totalRevenue) * 100) : 0;
  const totalCatRev = Array.from(categoryMap.values()).reduce((s, c) => s + c.revenue, 0);

  return {
    accountingRule: 'Excludes Cancelled, Returned, and Failed orders from recognized revenue',
    timeframe,
    granularity,
    totalRevenue,
    totalCogs,
    totalShipping,
    netProfit,
    profitMargin,
    orderCount: ordersActive.length,
    totalUnitsSold,
    averageOrderValue:
      ordersActive.length > 0 ? roundCurrency(totalRevenue / ordersActive.length) : 0,
    series: Array.from(seriesMap.values()),
    paymentMethodBreakdown: paymentGroups.map((g) => {
      const revenue = roundCurrency(Number(g._sum.totalAmount || 0));
      return {
        paymentMethod: g.paymentMethod,
        count: g._count.id,
        revenue,
        sharePercent: totalRevenue > 0 ? roundCurrency((revenue / totalRevenue) * 100) : 0,
      };
    }),
    categoryBreakdown: Array.from(categoryMap.values()).map((c) => ({
      ...c,
      sharePercent: totalCatRev > 0 ? roundCurrency((c.revenue / totalCatRev) * 100) : 0,
    })),
    orderStatusBreakdown: statusGroups.map((g) => ({
      status: g.orderStatus,
      count: g._count.id,
      amount: roundCurrency(Number(g._sum.totalAmount || 0)),
    })),
  };
};

export const getProductAnalytics = async () => {
  const products = await prisma.product.findMany({
    where: { status: { not: 'Archived' } },
    include: {
      category: { select: { name: true } },
      images: { orderBy: { sortOrder: 'asc' }, take: 1 },
    },
    orderBy: [{ salesCount: 'desc' }, { createdAt: 'desc' }],
  });

  const enriched = products.map((p) => {
    const price = Number(p.price);
    const cost = p.costPrice !== null ? Number(p.costPrice) : null;
    const marginPercent =
      cost !== null && price > 0 ? roundCurrency(((price - cost) / price) * 100) : null;

    return {
      id: p.id,
      _id: p.id,
      name: p.name,
      sku: p.sku,
      category: p.category?.name || '',
      price,
      costPrice: cost,
      marginPercent,
      stock: p.stock,
      lowStockThreshold: p.lowStockThreshold,
      salesCount: p.salesCount,
      revenue: Number(p.revenueTotal),
      image: p.images?.[0]?.url || null,
    };
  });

  const categoryPerformanceMap = new Map();
  let totalCategoryRevenue = 0;
  for (const p of enriched) {
    const cat = p.category || 'Uncategorized';
    const curr = categoryPerformanceMap.get(cat) || {
      category: cat,
      name: cat,
      productsCount: 0,
      unitsSold: 0,
      revenue: 0,
    };
    curr.productsCount += 1;
    curr.unitsSold += p.salesCount;
    curr.revenue = roundCurrency(curr.revenue + p.revenue);
    totalCategoryRevenue = roundCurrency(totalCategoryRevenue + p.revenue);
    categoryPerformanceMap.set(cat, curr);
  }

  const categoryPerformance = Array.from(categoryPerformanceMap.values()).map((c) => ({
    ...c,
    sharePercent: totalCategoryRevenue > 0 ? roundCurrency((c.revenue / totalCategoryRevenue) * 100) : 0,
  }));

  return {
    bestSellers: enriched.slice(0, 10),
    slowMovers: [...enriched].sort((a, b) => a.salesCount - b.salesCount).slice(0, 10),
    highMarginItems: enriched
      .filter((p) => p.marginPercent !== null)
      .sort((a, b) => b.marginPercent - a.marginPercent),
    categoryPerformance,
    stockSummary: {
      total: enriched.length,
      inStock: enriched.filter((p) => p.stock > p.lowStockThreshold).length,
      lowStock: enriched.filter((p) => p.stock > 0 && p.stock <= p.lowStockThreshold).length,
      outOfStock: enriched.filter((p) => p.stock === 0).length,
    },
  };
};

export const getCustomerAnalytics = async (query = {}) => {
  await syncStaleCustomerSegments();

  const where = {};
  if (query.segment && query.segment !== 'All' && query.segment !== 'all') {
    where.segment = query.segment === 'At Risk' ? 'At_Risk' : query.segment;
  }

  const [customers, segmentGroups] = await Promise.all([
    prisma.customerProfile.findMany({
      where,
      include: {
        user: { select: { avatarUrl: true } },
      },
      orderBy: [{ totalSpent: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.customerProfile.groupBy({
      by: ['segment'],
      _count: { id: true },
      _sum: { totalSpent: true, totalOrders: true },
      _avg: { averageOrderValue: true },
    }),
  ]);

  const totalCustomers = customers.length;
  const returningOrVipCount = customers.filter((c) => c.totalOrders >= 2).length;
  const newCustomersCount = customers.filter((c) => c.segment === 'New').length;
  const vipCustomersCount = customers.filter((c) => c.segment === 'VIP').length;
  const atRiskCustomersCount = customers.filter((c) => c.segment === 'At_Risk').length;
  const inactiveCustomersCount = customers.filter((c) => c.segment === 'Inactive').length;

  const totalLtv = roundCurrency(
    customers.reduce((sum, c) => sum + Number(c.totalSpent), 0)
  );
  const averageLtv = totalCustomers > 0 ? roundCurrency(totalLtv / totalCustomers) : 0;
  const repeatPurchaseRate =
    totalCustomers > 0 ? roundCurrency((returningOrVipCount / totalCustomers) * 100) : null;

  const cityMap = new Map();
  for (const c of customers) {
    const cityName = c.city?.trim() || 'Unspecified';
    const curr = cityMap.get(cityName) || { city: cityName, buyers: 0, revenue: 0 };
    curr.buyers += 1;
    curr.revenue = roundCurrency(curr.revenue + Number(c.totalSpent));
    cityMap.set(cityName, curr);
  }
  const topCities = Array.from(cityMap.values())
    .sort((a, b) => b.revenue - a.revenue || b.buyers - a.buyers)
    .slice(0, 6)
    .map((c) => ({
      ...c,
      sharePercent: totalLtv > 0 ? roundCurrency((c.revenue / totalLtv) * 100) : 0,
    }));

  const topCustomers = customers.slice(0, 10).map((c) => ({
    id: c.id,
    name: c.name,
    email: c.email,
    city: c.city || '—',
    ordersCount: c.totalOrders,
    totalSpend: Number(c.totalSpent),
    lastPurchaseAt: c.lastPurchaseAt,
    segment: c.segment === 'At_Risk' ? 'At Risk' : c.segment,
    avatar: c.user?.avatarUrl || null,
  }));

  const allSegmentTotal = segmentGroups.reduce((s, g) => s + g._count.id, 0);

  return {
    totalCustomers,
    newCustomers: newCustomersCount,
    returningCustomers: returningOrVipCount,
    vipCustomers: vipCustomersCount,
    atRiskCustomers: atRiskCustomersCount,
    inactiveCustomers: inactiveCustomersCount,
    totalLifetimeValue: totalLtv,
    averageLtv,
    repeatPurchaseRate,
    retentionRate: totalCustomers > 0 ? repeatPurchaseRate : null,
    segmentRules: SEGMENT_RULES,
    segments: segmentGroups.map((g) => {
      const label = g.segment === 'At_Risk' ? 'At Risk' : g.segment;
      return {
        segment: label,
        rule: SEGMENT_RULES[label] || '',
        count: g._count.id,
        sharePercent: allSegmentTotal > 0 ? roundCurrency((g._count.id / allSegmentTotal) * 100) : 0,
        totalSpent: roundCurrency(Number(g._sum.totalSpent || 0)),
        averageOrderValue: roundCurrency(Number(g._avg.averageOrderValue || 0)),
        totalOrders: g._sum.totalOrders || 0,
      };
    }),
    topCities,
    topCustomers,
  };
};
