import type { Request, Response, NextFunction } from 'express';

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  // Known operational error
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: err.message,
      code: err.code,
    });
  }

  // Zod validation error
  if (err.name === 'ZodError') {
    return res.status(400).json({
      success: false,
      error: 'Validation error',
      details: JSON.parse(err.message),
    });
  }

  // Unexpected errors — don't leak internals
  console.error(`[errorHandler] Unhandled error on ${req.method} ${req.path}:`, err);
  res.status(500).json({
    success: false,
    error: process.env.NODE_ENV === 'development' ? `${err.name}: ${err.message}` : 'An unexpected error occurred',
  });
}
