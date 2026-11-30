/**
 * Converts a display string into a URL-safe kebab-case slug.
 */
export const slugify = (value = '') =>
  String(value)
    .toLowerCase()
    .replace(/&/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * Rounds currency amounts cleanly to 2 decimal places (INR paise precision).
 */
export const roundCurrency = (amount) => Math.round((Number(amount) || 0) * 100) / 100;
