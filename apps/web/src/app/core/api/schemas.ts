import { z } from 'zod';

/**
 * Client-side Zod validation schemas for dashboard inputs and query parameters.
 */

export const deviceQuerySchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/);

export const pairingCodeSchema = z
  .string()
  .trim()
  .length(12, 'Pairing code must be exactly 12 characters.')
  .regex(/^[a-zA-Z0-9-]+$/, 'Pairing code contains invalid characters.');

export const apiKeyScopeSchema = z.enum(['cad:read', 'cad:write']);

export const createApiKeySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Key name is required.')
    .max(60, 'Key name must be 60 characters or fewer.'),
  scopes: z.array(apiKeyScopeSchema).min(1),
});

const ABSOLUTE_PATH_PATTERN = /^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/;
const TRAVERSAL_SEGMENT_PATTERN = /(^|[\\/])\.\.($|[\\/])/;

export const allowedRootPathSchema = z
  .string()
  .trim()
  .min(1, 'Folder path is required.')
  .max(512, 'Folder path is too long.')
  .refine(
    (value) => ABSOLUTE_PATH_PATTERN.test(value),
    'Must be an absolute POSIX, Windows, or UNC path.',
  )
  .refine(
    (value) => !TRAVERSAL_SEGMENT_PATTERN.test(value),
    'Path must not contain parent-directory traversal (..).',
  );

export const createBoxPayloadSchema = z.object({
  deviceId: z.string().trim().min(1, 'Select a linked device.'),
  cadId: z.string().trim().min(1, 'Select a CAD installation.'),
  length: z.number().finite().min(0.01).max(10_000),
  width: z.number().finite().min(0.01).max(10_000),
  height: z.number().finite().min(0.01).max(10_000),
  confirmed: z.literal(true),
});
