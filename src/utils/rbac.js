import { ROLES } from './constants.js';

/**
 * Canonical function definitions matching frontend UsersRoles.jsx ALL_FUNCTIONS_LIST.
 * Preserves function keys, route paths, categories, and default role assignments.
 */
export const RBAC_FUNCTIONS = Object.freeze([
  {
    id: 'dashboard',
    label: 'Dashboard / Store Hub',
    desc: 'Live store overview, revenue, KPIs & customer order hub',
    path: '/dashboard',
    category: 'Main Hub',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER, ROLES.STAFF, ROLES.CUSTOMER],
  },
  {
    id: 'products',
    label: 'Products (Browse & Catalog)',
    desc: 'Manage stock sizes & prices or browse shopping collection',
    path: '/products',
    category: 'Store Catalog',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER, ROLES.STAFF, ROLES.CUSTOMER],
  },
  {
    id: 'categories',
    label: 'Categories',
    desc: 'Ethnic, Western, Kids & Formals taxonomy',
    path: '/categories',
    category: 'Store Catalog',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'collections',
    label: 'Collections',
    desc: 'Seasonal & Festive outfit lookbooks',
    path: '/collections',
    category: 'Store Catalog',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'brands',
    label: 'Brands',
    desc: 'Designer brands & partner labels',
    path: '/brands',
    category: 'Store Catalog',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'orders',
    label: 'All Orders (My Orders & Dispatch)',
    desc: 'Order packing, courier tracking & customer order history',
    path: '/orders',
    category: 'Orders & Shipping',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER, ROLES.STAFF, ROLES.CUSTOMER],
  },
  {
    id: 'returns',
    label: 'Returns & Exchange',
    desc: '7-Day size exchange & doorstep RMA requests',
    path: '/returns',
    category: 'Orders & Shipping',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER, ROLES.STAFF, ROLES.CUSTOMER],
  },
  {
    id: 'cancellations',
    label: 'Cancellations',
    desc: 'Refund approvals & auto restock triggers',
    path: '/cancellations',
    category: 'Orders & Shipping',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER, ROLES.STAFF],
  },
  {
    id: 'customers',
    label: 'All Customers',
    desc: 'Buyer profiles, order history & LTV directory',
    path: '/customers',
    category: 'Customer CRM',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER, ROLES.STAFF],
  },
  {
    id: 'customer_segments',
    label: 'Customer Segments',
    desc: 'VIP spenders & high-value buyer cohorts',
    path: '/customer-segments',
    category: 'Customer CRM',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'reviews',
    label: 'Reviews Moderation',
    desc: 'Buyer photo reviews & star rating approval',
    path: '/reviews',
    category: 'Customer CRM',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'campaigns',
    label: 'Marketing Campaigns',
    desc: 'WhatsApp & Email promotional sales blasts',
    path: '/campaigns',
    category: 'Marketing',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'coupons',
    label: 'Coupons & Discounts',
    desc: 'Discount promo codes (e.g. FESTIVE20)',
    path: '/coupons',
    category: 'Marketing',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'flash_sale',
    label: 'Flash Sale Engine',
    desc: 'Timed countdown markdowns & ticker deals',
    path: '/flash-sale',
    category: 'Marketing',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'affiliates',
    label: 'Affiliate Program',
    desc: 'Influencer referral commissions & payouts',
    path: '/affiliates',
    category: 'Marketing',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'analytics_sales',
    label: 'Sales Analytics',
    desc: 'Daily & monthly revenue growth graphs',
    path: '/analytics/sales',
    category: 'Analytics',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'analytics_products',
    label: 'Product Analytics',
    desc: 'Top selling outfits, velocity & conversions',
    path: '/analytics/products',
    category: 'Analytics',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'analytics_customers',
    label: 'Customer Analytics',
    desc: 'Repeat order rate, AOV & cohort retention',
    path: '/analytics/customers',
    category: 'Analytics',
    defaultRoles: [ROLES.ADMIN, ROLES.MANAGER],
  },
  {
    id: 'reports',
    label: 'GST & Financial Reports',
    desc: 'Official GSTR-1, tax PDF & audit downloads',
    path: '/reports',
    category: 'Analytics',
    defaultRoles: [ROLES.ADMIN],
  },
  {
    id: 'store_settings',
    label: 'Store Settings',
    desc: 'Brand name, logo, contact & GSTIN info',
    path: '/settings/store',
    category: 'System Settings',
    defaultRoles: [ROLES.ADMIN],
  },
  {
    id: 'payment_settings',
    label: 'Payment Gateways',
    desc: 'Razorpay, UPI QR, Cards & COD limits',
    path: '/settings/payment',
    category: 'System Settings',
    defaultRoles: [ROLES.ADMIN],
  },
  {
    id: 'shipping_settings',
    label: 'Shipping Logistics',
    desc: 'Courier rates, pincodes & free threshold',
    path: '/settings/shipping',
    category: 'System Settings',
    defaultRoles: [ROLES.ADMIN],
  },
  {
    id: 'users_roles',
    label: 'Users & Access Roles',
    desc: 'Team RBAC security & checkbox permissions',
    path: '/settings/users-roles',
    category: 'System Settings',
    defaultRoles: [ROLES.ADMIN],
  },
]);

export const ALL_ROLES = Object.freeze([
  ROLES.ADMIN,
  ROLES.MANAGER,
  ROLES.STAFF,
  ROLES.CUSTOMER,
]);

export const MANDATORY_ADMIN_PATHS = Object.freeze([
  '/dashboard',
  '/settings/users-roles',
]);

export const RBAC_BY_PATH = Object.freeze(
  Object.fromEntries(RBAC_FUNCTIONS.map((fn) => [fn.path, fn]))
);

export const RBAC_BY_KEY = Object.freeze(
  Object.fromEntries(RBAC_FUNCTIONS.map((fn) => [fn.id, fn]))
);

export const buildDefaultPermissionsMap = () => {
  const map = {};
  for (const fn of RBAC_FUNCTIONS) {
    map[fn.path] = [...fn.defaultRoles];
  }
  return map;
};
