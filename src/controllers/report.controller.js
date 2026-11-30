import * as reportService from '../services/report.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listReports = asyncHandler(async (req, res) => {
  const result = await reportService.listReportsAndExports(req.user, req.query);
  return ApiResponse.send(
    res,
    200,
    'Reports retrieved successfully',
    { catalog: result.catalog, exports: result.exports, summary: result.summary },
    result.meta
  );
});

export const generateReport = asyncHandler(async (req, res) => {
  const result = await reportService.generateReportExport(req.body, req.user);
  return ApiResponse.send(res, 201, 'Report generated successfully', {
    exportRecord: result.exportRecord,
  });
});

export const exportReport = asyncHandler(async (req, res) => {
  const { record, csvContent } = await reportService.downloadReportExport(
    req.params.id,
    req.user
  );

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${record.fileName}"`);
  return res.status(200).send(csvContent);
});
