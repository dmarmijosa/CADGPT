import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { DomainError } from './domain/errors.js';

export type AuthFn = (header: string | undefined, scope?: string) => Promise<string>;

/**
 * Wraps an async Express route handler to forward unhandled rejections to `next(err)`.
 */
export const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve()
      .then(() => fn(req, res))
      .catch(next);
  };

/**
 * Extracts the Bearer credential used by agent-facing routes
 * (`/api/agent/poll`, `/api/agent/unpair`, `/api/agent/results/:id`, `/api/agent/jobs/:id/mesh`).
 */
export function extractDeviceToken(req: Request): string {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw new DomainError(401, 'Device credential required.');
  return header.slice(7);
}

/**
 * Formats a Zod v4 validation error into a concise, client-readable string.
 */
export function formatZodError(error: z.ZodError): string {
  if (error.issues.length === 0) return 'Invalid request.';
  return error.issues
    .map((issue) =>
      issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
    )
    .join('; ');
}

/**
 * Centralized Express error handler mapping DomainError, ZodError, and unexpected errors
 * to consistent `{ error: string }` JSON responses.
 */
export function createErrorHandler(publicOrigin: string): ErrorRequestHandler {
  return (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof DomainError ? err.status : err instanceof z.ZodError ? 400 : 500;
    if (status === 401) {
      res.setHeader(
        'WWW-Authenticate',
        `Bearer resource_metadata="${publicOrigin}/.well-known/oauth-protected-resource/mcp"`,
      );
    }
    const message =
      err instanceof z.ZodError
        ? formatZodError(err)
        : status === 500
          ? err instanceof DomainError
            ? err.message
            : 'Internal server error.'
          : err instanceof Error
            ? err.message
            : 'Invalid request.';
    res.status(status).json({ error: message });
  };
}
