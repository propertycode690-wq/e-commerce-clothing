export const ROLES = Object.freeze({
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  STAFF: 'Staff',
  CUSTOMER: 'Customer',
});

export const INTERNAL_ROLES = Object.freeze([ROLES.ADMIN, ROLES.MANAGER, ROLES.STAFF]);
export const CATALOG_EDITOR_ROLES = Object.freeze([ROLES.ADMIN, ROLES.MANAGER]);

export const PRODUCT_STATUSES = Object.freeze(['Published', 'Draft', 'Archived']);

export const ORDER_STATUSES = Object.freeze([
  'Pending',
  'Confirmed',
  'Processing',
  'Shipped',
  'Delivered',
  'Cancelled',
  'Returned',
]);

export const PAYMENT_STATUSES = Object.freeze([
  'Pending',
  'Pending (COD)',
  'Pending Verification',
  'Paid',
  'Failed',
  'Refunded',
  'Refund Processed',
]);

export const RETURN_STATUSES = Object.freeze([
  'Requested',
  'Approved',
  'In Transit',
  'Completed',
  'Rejected',
]);

export const CUSTOMER_SEGMENTS = Object.freeze([
  'VIP',
  'New',
  'Returning',
  'At Risk',
  'Inactive',
]);

export const DEFAULT_CURRENCY = 'INR';
