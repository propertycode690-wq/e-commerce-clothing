/**
 * Parses pagination query parameters safely with bounded limits.
 */
export const parsePagination = (query = {}, defaults = { page: 1, limit: 12, maxLimit: 100 }) => {
  const rawPage = Number.parseInt(query.page, 10);
  const rawLimit = Number.parseInt(query.limit, 10);

  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : defaults.page;
  const maxLimit = defaults.maxLimit || 100;
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, maxLimit) : defaults.limit;
  const skip = (page - 1) * limit;

  return { page, limit, skip };
};

/**
 * Builds standardized pagination metadata for API responses.
 */
export const buildPaginationMeta = ({ page, limit, total }) => {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
};
