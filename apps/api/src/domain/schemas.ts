import { z } from 'zod';

// Complementary auth for the MCP endpoint (custom/programmatic clients, CI,
// end-to-end certification) alongside OIDC — never replaces it. A key is
// `cad_<prefix>_<secret>`: `prefix` is plaintext (12 hex chars) for O(1)
// lookup, `secret` is high-entropy and never stored — only `hash(fullKey)` is.
export const API_KEY_SCOPES = ['cad:read', 'cad:write'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

// Every CAD the agent can report. `Civil3D` runs on AutoCAD's Core Console
// (`/product C3D`); `SolidWorks` is driven through its COM API on Windows.
export const CAD_KINDS = ['FreeCAD', 'AutoCAD', 'Civil3D', 'Blender', 'SolidWorks'] as const;
export type CadKind = (typeof CAD_KINDS)[number];

// D11: additive capability object. Optional throughout so a phase-1/2a agent
// that never sends `capabilities` still validates (falls back to
// `FREECAD_OPS` in `mcp/cad-dispatcher.ts::enqueueOp`). Plain `z.object()` here
// (not `.strict()`) tolerates extra keys a newer agent may add later without
// breaking `heartbeat()`.
export const cadCapabilitiesSchema = z.object({
  execute: z.boolean().optional(),
  edition: z.string().nullable().optional(),
  console: z.string().nullable().optional(),
  ops: z.array(z.string()).optional(),
  mesh: z.boolean().optional(),
});

export type CadCapabilities = z.infer<typeof cadCapabilitiesSchema>;

export const cadSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.enum(CAD_KINDS),
  path: z.string().min(1).max(1024),
  version: z.string().max(120),
  executable: z.boolean(),
  capabilities: cadCapabilitiesSchema.optional(),
});

export type CadInstallation = z.infer<typeof cadSchema>;

export const boxSchema = z
  .object({
    deviceId: z.uuid(),
    cadId: z.string().min(1).max(64),
    length: z.number().finite().positive().max(10000),
    width: z.number().finite().positive().max(10000),
    height: z.number().finite().positive().max(10000),
    confirmed: z.literal(true),
  })
  .strict();

export type Box = z.infer<typeof boxSchema>;

// Generic job payload: every enqueue caller (REST `/api/jobs`, MCP tools)
// validates its own per-op Zod schema before calling `enqueue()`, so this type
// only pins the two fields `enqueue()` itself reads.
export type EnqueueInput = { deviceId: string; cadId: string } & Record<string, unknown>;
