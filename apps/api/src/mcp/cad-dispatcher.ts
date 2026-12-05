import { existsSync, statSync } from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';
import { DomainError } from '../domain/errors.js';
import { isPathContained } from '../domain/paths.js';
import type { CadInstallation, CadKind } from '../domain/schemas.js';
import type { Store } from '../store.js';
import { FREECAD_OPS, NATIVE_EXTENSIONS } from './schemas.js';

export interface Candidate {
  deviceId: string;
  deviceName: string;
  cadId: string;
  cadName: string;
  version: string;
}

export interface SelectionRequiredResult {
  selection_required: true;
  candidates: Candidate[];
}

export interface EnqueueSelection {
  deviceId?: string;
  cadId?: string;
  documentId?: string;
}

export interface EnqueuedJobResult {
  jobId: string;
  documentId: string;
  status: 'queued';
}

/**
 * D6: resolve exactly one online device with an executable CAD; otherwise ask
 * instead of guessing. Optional `wantDeviceId`/`wantCadId` narrow the search
 * when the caller already knows which device/CAD to target.
 */
export function resolveCad(
  store: Store,
  owner: string,
  wantDeviceId?: string,
  wantCadId?: string,
): Candidate | SelectionRequiredResult {
  const candidates: Candidate[] = [];
  for (const device of store.devices(owner)) {
    if (device.revoked || !device.online) continue;
    if (wantDeviceId && device.id !== wantDeviceId) continue;
    for (const cad of device.cads as CadInstallation[]) {
      if (!cad.executable) continue;
      if (wantCadId && cad.id !== wantCadId) continue;
      candidates.push({
        deviceId: device.id,
        deviceName: device.name,
        cadId: cad.id,
        cadName: cad.name,
        version: cad.version,
      });
    }
  }
  if (candidates.length === 0)
    throw new DomainError(404, 'No online device with an executable CAD was found.');
  if (candidates.length > 1) return { selection_required: true, candidates };
  return candidates[0];
}

/**
 * The enqueue gate (design "MCP Tool Catalog" rules; spec job-lifecycle,
 * document-registry): device owned+online, CAD capability covers `op`
 * (fallback FreeCAD op list when `capabilities` is absent), document owned
 * and `cad_kind` matches, then delegates to `Store.enqueue` for the D17 lock
 * and the per-device job cap.
 */
export function enqueueOp(
  store: Store,
  owner: string,
  op: string,
  params: Record<string, unknown>,
  selection: EnqueueSelection,
  defaultDocumentName: string,
): EnqueuedJobResult | SelectionRequiredResult {
  const target = resolveCad(store, owner, selection.deviceId, selection.cadId);
  if ('selection_required' in target) return target;
  const device = store.devices(owner).find((d) => d.id === target.deviceId)!;
  const cad = device.cads.find((c) => c.id === target.cadId)!;
  const ops: readonly string[] = cad.capabilities?.ops ?? FREECAD_OPS;
  if (!ops.includes(op)) throw new DomainError(400, `The selected CAD does not support ${op}.`);

  const payload: Record<string, unknown> = { ...params };
  let documentId: string | null = selection.documentId ?? null;
  if (documentId) {
    const doc = store.getDocument(documentId, owner);
    if (doc.cadKind !== cad.name)
      throw new DomainError(400, 'Document belongs to a different CAD kind.');
    if (doc.nativePath) {
      if (payload.path && payload.path !== doc.nativePath) {
        throw new DomainError(400, 'Cannot modify path-bound document at a different path.');
      }
      const roots = store.listRoots(owner, target.deviceId);
      if (!roots.some((r) => isPathContained(doc.nativePath!, r.path))) {
        throw new DomainError(400, 'Document native_path is no longer in an allowed root.');
      }
      payload.native_path = doc.nativePath;
      payload.path = doc.nativePath;
    } else if (payload.path) {
      throw new DomainError(400, 'Cannot specify path for a sandbox document.');
    } else {
      delete payload.path;
      delete payload.native_path;
    }
  } else {
    documentId = store.createDocument(owner, device.id, cad.name, defaultDocumentName).id;
  }

  const job = store.enqueue(
    owner,
    { deviceId: device.id, cadId: cad.id, ...payload },
    op,
    documentId,
  );
  return { jobId: job.id, documentId, status: 'queued' as const };
}

/**
 * Opens an existing native CAD file on an online device inside an allowlisted
 * root, binds a document row, and enqueues an initial `read_scene` job.
 * Rolls back the document row if enqueuing fails so no orphan document remains.
 */
export function openExternalDesign(
  store: Store,
  owner: string,
  input: { deviceId?: string; cadId?: string; path: string; name?: string },
): EnqueuedJobResult | SelectionRequiredResult {
  const { deviceId, cadId, path, name } = input;
  const extension = extname(path).toLowerCase();
  const opens = (kind: string) => (NATIVE_EXTENSIONS[kind as CadKind] ?? []).includes(extension);

  let target = resolveCad(store, owner, deviceId, cadId);
  if ('selection_required' in target) {
    // Several CADs are online: keep only those that open this file type.
    const fitting = target.candidates.filter((c) => opens(c.cadName));
    if (fitting.length !== 1) {
      return { selection_required: true, candidates: fitting };
    }
    target = fitting[0];
  }
  if (!opens(target.cadName)) {
    throw new DomainError(
      400,
      `${target.cadName} cannot open ${extension || 'this file'}; expected ${(NATIVE_EXTENSIONS[target.cadName as CadKind] ?? []).join(', ')}.`,
    );
  }
  const roots = store.listRoots(owner, target.deviceId);
  if (!roots.some((r) => isPathContained(path, r.path))) {
    throw new DomainError(400, 'Path outside allowed roots.');
  }
  const device = store.devices(owner).find((d) => d.id === target.deviceId)!;
  const cad = device.cads.find((c) => c.id === target.cadId)!;
  // Check the capability before registering anything, so an unsupported
  // CAD never leaves an orphaned document behind.
  const ops: readonly string[] = cad.capabilities?.ops ?? FREECAD_OPS;
  if (!ops.includes('read_scene')) {
    throw new DomainError(400, `The selected CAD (${cad.name}) cannot open existing files.`);
  }
  const docName = name ?? basename(path) ?? 'ExternalDesign';
  const doc = store.createDocument(owner, device.id, cad.name, docName, path);
  let enqueued: EnqueuedJobResult | SelectionRequiredResult;
  try {
    enqueued = enqueueOp(
      store,
      owner,
      'read_scene',
      { native_path: path, path },
      { deviceId: device.id, cadId: cad.id, documentId: doc.id },
      docName,
    );
  } catch (error) {
    store.deleteDocument(doc.id, owner);
    throw error;
  }
  if ('selection_required' in enqueued) {
    store.deleteDocument(doc.id, owner);
    return enqueued;
  }
  return {
    jobId: enqueued.jobId,
    documentId: doc.id,
    status: 'queued' as const,
  };
}

export function resolveProjectDir(
  store: Store,
  owner: string,
  input: { deviceId?: string; projectId?: string; documentId?: string; project_dir?: string },
): string {
  const roots = input.deviceId ? store.listRoots(owner, input.deviceId) : store.listAllRoots(owner);
  if (roots.length === 0) {
    throw new DomainError(400, 'No allowed roots registered for owner.');
  }

  let candidateDir: string | undefined;

  if (input.project_dir) {
    candidateDir = resolve(input.project_dir);
  } else if (input.documentId) {
    const doc = store.getDocument(input.documentId, owner);
    if (!doc.nativePath) {
      throw new DomainError(400, 'Document has no native path.');
    }
    const absNative = resolve(doc.nativePath);
    if (existsSync(absNative) && statSync(absNative).isDirectory()) {
      candidateDir = absNative;
    } else {
      const parentDir = dirname(absNative);
      const parentBase = basename(parentDir);
      if (['cad', 'meshes', 'exports', 'renders', 'references'].includes(parentBase)) {
        candidateDir = dirname(parentDir);
      } else {
        candidateDir = parentDir;
      }
    }
  } else if (input.projectId) {
    for (const r of roots) {
      const p1 = resolve(r.path, 'projects', input.projectId);
      if (existsSync(p1) && statSync(p1).isDirectory()) {
        candidateDir = p1;
        break;
      }
      const p2 = resolve(r.path, input.projectId);
      if (existsSync(p2) && statSync(p2).isDirectory()) {
        candidateDir = p2;
        break;
      }
    }
    if (!candidateDir) {
      candidateDir = resolve(roots[0].path, 'projects', input.projectId);
    }
  }

  if (!candidateDir) {
    throw new DomainError(400, 'Unable to resolve project directory.');
  }

  if (!roots.some((r) => isPathContained(candidateDir!, r.path))) {
    throw new DomainError(400, 'Path outside allowed roots.');
  }

  if (!existsSync(candidateDir) || !statSync(candidateDir).isDirectory()) {
    throw new DomainError(404, 'Project directory not found.');
  }

  return candidateDir;
}
