/**
 * Standardized JSON success response wrapper.
 */
export class ApiResponse {
  constructor(message = 'Success', data = null, meta = undefined) {
    this.success = true;
    this.message = message;
    this.data = data;
    if (meta !== undefined) {
      this.meta = meta;
    }
  }

  static send(res, statusCode = 200, message = 'Success', data = null, meta = undefined) {
    return res.status(statusCode).json(new ApiResponse(message, data, meta));
  }
}

export default ApiResponse;
