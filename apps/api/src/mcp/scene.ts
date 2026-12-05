import { z } from 'zod';

// Server-side re-enforcement of the <= 12 kB `read_scene` cap (spec
// mcp-cad-operations): the agent already truncates before posting; this
// re-checks whatever ended up stored regardless of how it got there.
export const SCENE_CAP_BYTES = 12_000;

export const sceneEntrySchema = z
  .object({
    name: z.string().max(64),
    label: z.string().max(64),
    type: z.string().max(64),
    bbox: z.array(z.number()).length(6),
    volume: z.number(),
  })
  .strict();

export type SceneEntry = z.infer<typeof sceneEntrySchema>;

/** Keep only well-formed entries, in order, until the byte cap is reached. */
export function capScene(scene: unknown[]): { scene: SceneEntry[]; truncated: boolean } {
  const kept: SceneEntry[] = [];
  let bytes = 2; // "[]"
  for (const raw of scene) {
    const parsed = sceneEntrySchema.safeParse(raw);
    if (!parsed.success) continue; // malformed entry: drop, never render
    const entry = parsed.data;
    const size = Buffer.byteLength(JSON.stringify(entry), 'utf8') + 1; // + comma/brace slack
    if (bytes + size > SCENE_CAP_BYTES) break;
    bytes += size;
    kept.push(entry);
  }
  return { scene: kept, truncated: kept.length < scene.length };
}

/**
 * The agent posts `result` as a JSON string `{ message, scene? }` when a scene
 * exists, otherwise as plain text (executor.py). Parsed defensively: invalid
 * JSON, or JSON without a `scene` array, falls back to a plain message —
 * `result` is always rendered as data here, never interpreted.
 */
export function parseJobResult(raw: string): {
  message: string;
  scene?: SceneEntry[];
  truncated?: true;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { message: raw };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { message: raw };
  const { message, scene } = parsed as { message?: unknown; scene?: unknown };
  const text = typeof message === 'string' ? message : raw;
  if (!Array.isArray(scene)) return { message: text };
  const capped = capScene(scene);
  return capped.truncated
    ? { message: text, scene: capped.scene, truncated: true }
    : { message: text, scene: capped.scene };
}
