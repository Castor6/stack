export class ApiError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public retryAfter?: number,
  ) {
    super(message)
  }
}
export function missing(): never {
  throw new ApiError(404, '找不到相册或照片')
}
