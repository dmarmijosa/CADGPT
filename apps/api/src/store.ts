import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { DomainError } from './domain/errors.js';
import { isPathContained, isValidPathShape } from './domain/paths.js';
import {
  API_KEY_SCOPES,
  CAD_KINDS,
  boxSchema,
  cadCapabilitiesSchema,
  cadSchema,
  type ApiKeyScope,
  type Box,
  type CadInstallation,
  type CadKind,
  type EnqueueInput,
} from './domain/schemas.js';
import { initializeDatabase, migrateDatabase } from './store/schema.js';

export {
  DomainError,
  isValidPathShape,
  isPathContained,
  API_KEY_SCOPES,
  CAD_KINDS,
  cadCapabilitiesSchema,
  cadSchema,
  boxSchema,
  type ApiKeyScope,
  type CadKind,
  type CadInstallation,
  type Box,
  type EnqueueInput,
};

interface PairingRow {
  secret_hash: string;
  code: string;
  name: string;
  cads: string;
  expires: number;
  polls: number;
  owner: string | null;
  consumed: number;
}

export interface DeviceRow {
  id: string;
  owner: string;
  name: string;
  token_hash: string;
  cads: string;
  last_seen: number;
  revoked: number;
}

export interface DeviceSummary {
  id: string;
  name: string;
  cads: CadInstallation[];
  lastSeen: number;
  revoked: boolean;
  online: boolean;
}

interface ApiKeyRow {
  id: string;
  owner: string;
  name: string;
  prefix: string;
  key_hash: string;
  scopes: string;
  created: number;
  last_used: number | null;
  revoked: number;
}

interface ApiKeyListRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string;
  created: number;
  lastUsed: number | null;
  revoked: number;
}

export interface AllowedRootRecord {
  id: string;
  owner: string;
  deviceId: string;
  path: string;
  created: number;
}

interface DocumentRow {
  id: string;
  owner: string;
  device_id: string;
  cad_kind: CadKind;
  name: string;
  native_path: string | null;
  created: number;
  updated: number;
  latest_job_id: string | null;
}

export interface DocumentRecord {
  id: string;
  owner: string;
  deviceId: string;
  cadKind: CadKind;
  name: string;
  nativePath: string | null;
  created: number;
  updated: number;
  latestJobId: string | null;
}

export interface DocumentSummary {
  id: string;
  deviceId: string;
  cadKind: CadKind;
  name: string;
  nativePath: string | null;
  created: number;
  updated: number;
  latestJobId: string | null;
}

interface JobRow {
  id: string;
  device_id: string;
  owner: string;
  payload: string;
  status: string;
  expires: number;
  created: number;
  result: string | null;
  type: string | null;
  document_id: string | null;
}

export interface JobSummary {
  id: string;
  deviceId: string;
  status: string;
  created: number;
  result: string | null;
  type: string;
  documentId: string | null;
}

interface CountRow {
  n: number;
}

interface TotalRow {
  total: number;
}

interface PathRow {
  path: string;
}

interface DocumentIdRow {
  documentId: string | null;
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');

function isSqliteUniqueError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown; message?: unknown };
  return candidate.code === 'ERR_SQLITE_ERROR' && String(candidate.message).includes('UNIQUE');
}

export class Store {
  db: DatabaseSync;

  constructor(
    path: string,
    private now = () => Date.now(),
  ) {
    this.db = new DatabaseSync(path);
    initializeDatabase(this.db);
  }

  migrate(): void {
    migrateDatabase(this.db);
  }

  begin(name: string, cads: unknown) {
    this.db.prepare('DELETE FROM pairings WHERE expires < ?').run(this.now() - 60000);
    const token = secret();
    const code = randomBytes(6).toString('hex').toUpperCase();
    this.db
      .prepare('INSERT INTO pairings(secret_hash,code,name,cads,expires) VALUES(?,?,?,?,?)')
      .run(hash(token), code, name, JSON.stringify(cads), this.now() + 600000);
    return { deviceSecret: token, userCode: code, expiresIn: 600, interval: 5 };
  }

  approve(owner: string, code: string) {
    const changed = this.db
      .prepare(
        'UPDATE pairings SET owner=? WHERE code=? AND owner IS NULL AND expires>? AND consumed=0',
      )
      .run(owner, code.toUpperCase(), this.now()).changes;
    if (!changed) throw new DomainError(409, 'Code expired, already used, or unavailable.');
    return { approved: true };
  }

  poll(token: string) {
    const tokenHash = hash(token);
    const row = this.db
      .prepare('SELECT * FROM pairings WHERE secret_hash=?')
      .get(tokenHash) as unknown as PairingRow | undefined;
    if (!row || row.expires <= this.now() || row.consumed || row.polls >= 125)
      throw new DomainError(410, 'Pairing expired or consumed. Start pairing again.');
    this.db.prepare('UPDATE pairings SET polls=polls+1 WHERE secret_hash=?').run(tokenHash);
    if (!row.owner) return { pending: true };
    const id = randomUUID();
    const credential = secret();
    this.transaction(() => {
      this.db.prepare('UPDATE pairings SET consumed=1 WHERE secret_hash=?').run(tokenHash);
      this.db
        .prepare('INSERT INTO devices VALUES(?,?,?,?,?,?,0)')
        .run(id, row.owner, row.name, hash(credential), row.cads, 0);
    });
    return { pending: false, deviceId: id, credential };
  }

  device(token: string): DeviceRow {
    const row = this.db
      .prepare('SELECT * FROM devices WHERE token_hash=? AND revoked=0')
      .get(hash(token)) as unknown as DeviceRow | undefined;
    if (!row) throw new DomainError(401, 'Device credential invalid or revoked.');
    return row;
  }

  private assertActiveOwnedDevice(owner: string, deviceId: string): void {
    const row = this.db
      .prepare('SELECT id FROM devices WHERE owner=? AND id=? AND revoked=0')
      .get(owner, deviceId) as unknown as { id: string } | undefined;
    if (!row) throw new DomainError(404, 'Device not found.');
  }

  devices(owner: string): DeviceSummary[] {
    const rows = this.db
      .prepare('SELECT id,name,cads,last_seen,revoked FROM devices WHERE owner=?')
      .all(owner) as unknown as Array<{
      id: string;
      name: string;
      cads: string;
      last_seen: number;
      revoked: number;
    }>;
    return rows.map((d) => ({
      id: d.id,
      name: d.name,
      cads: JSON.parse(d.cads) as CadInstallation[],
      lastSeen: d.last_seen,
      revoked: !!d.revoked,
      online: !d.revoked && this.now() - d.last_seen < 30000,
    }));
  }

  revoke(owner: string, id: string) {
    if (
      !this.db.prepare('UPDATE devices SET revoked=1 WHERE owner=? AND id=?').run(owner, id).changes
    )
      throw new DomainError(404, 'Device not found.');
    this.db
      .prepare("UPDATE jobs SET status='cancelled' WHERE device_id=? AND status='queued'")
      .run(id);
    return { revoked: true };
  }

  unpair(token: string) {
    const d = this.device(token);
    this.db.prepare('UPDATE devices SET revoked=1 WHERE id=?').run(d.id);
    this.db
      .prepare("UPDATE jobs SET status='cancelled' WHERE device_id=? AND status='queued'")
      .run(d.id);
    return { unpaired: true, deviceId: d.id };
  }

  // Mints a new API key for `owner`. `scopes` defaults to full access when
  // empty; anything outside API_KEY_SCOPES is rejected. The full key is
  // returned exactly once here — only its hash is ever persisted.
  createApiKey(owner: string, name: string, scopes: string[] = []) {
    const chosen = scopes.length ? [...new Set(scopes)] : [...API_KEY_SCOPES];
    for (const s of chosen)
      if (!(API_KEY_SCOPES as readonly string[]).includes(s))
        throw new DomainError(400, `Unknown scope: ${s}.`);
    const id = randomUUID();
    const prefix = randomBytes(6).toString('hex');
    const key = `cad_${prefix}_${secret()}`;
    const created = this.now();
    this.db
      .prepare(
        'INSERT INTO api_keys(id,owner,name,prefix,key_hash,scopes,created,last_used,revoked) VALUES(?,?,?,?,?,?,?,NULL,0)',
      )
      .run(id, owner, name, prefix, hash(key), chosen.join(' '), created);
    return { id, name, scopes: chosen as ApiKeyScope[], prefix, key, created };
  }

  // Redacted listing: never the hash, never the full key. Owner-scoped.
  listApiKeys(owner: string) {
    const rows = this.db
      .prepare(
        // `rowid DESC` breaks ties within the same millisecond by insertion order.
        'SELECT id,name,prefix,scopes,created,last_used AS lastUsed,revoked FROM api_keys WHERE owner=? ORDER BY created DESC, rowid DESC',
      )
      .all(owner) as unknown as ApiKeyListRow[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      prefix: r.prefix,
      scopes: String(r.scopes).split(' ') as ApiKeyScope[],
      created: r.created,
      lastUsed: r.lastUsed ?? null,
      revoked: !!r.revoked,
    }));
  }

  // Owner-scoped: a foreign owner's id updates zero rows, so it reads
  // identically to "not found" and never leaks whether the id exists.
  revokeApiKey(owner: string, id: string) {
    if (
      !this.db.prepare('UPDATE api_keys SET revoked=1 WHERE id=? AND owner=?').run(id, owner)
        .changes
    )
      throw new DomainError(404, 'API key not found.');
    return { revoked: true };
  }

  // Allowed roots triad (mirroring api_keys).
  // Device-ownership is checked: only the owner of the device can add/list roots.
  addRoot(owner: string, deviceId: string, path: string): AllowedRootRecord {
    this.assertActiveOwnedDevice(owner, deviceId);
    if (!isValidPathShape(path)) throw new DomainError(400, 'Invalid path shape.');
    const id = randomUUID();
    const created = this.now();
    try {
      this.db
        .prepare('INSERT INTO allowed_roots(id,owner,device_id,path,created) VALUES(?,?,?,?,?)')
        .run(id, owner, deviceId, path, created);
    } catch (e: unknown) {
      if (isSqliteUniqueError(e)) {
        throw new DomainError(409, 'Root already added for this device.');
      }
      throw e;
    }
    return { id, owner, deviceId, path, created };
  }

  listRoots(owner: string, deviceId: string): AllowedRootRecord[] {
    this.assertActiveOwnedDevice(owner, deviceId);
    return this.db
      .prepare(
        'SELECT id,owner,device_id AS deviceId,path,created FROM allowed_roots WHERE owner=? AND device_id=? ORDER BY created DESC, rowid DESC',
      )
      .all(owner, deviceId) as unknown as AllowedRootRecord[];
  }

  listAllRoots(owner: string): AllowedRootRecord[] {
    return this.db
      .prepare(
        'SELECT id,owner,device_id AS deviceId,path,created FROM allowed_roots WHERE owner=? ORDER BY created DESC, rowid DESC',
      )
      .all(owner) as unknown as AllowedRootRecord[];
  }

  // Owner-scoped: a foreign owner's id deletes zero rows, so it reads
  // identically to "not found" and never leaks whether the id exists.
  removeRoot(owner: string, id: string) {
    if (!this.db.prepare('DELETE FROM allowed_roots WHERE id=? AND owner=?').run(id, owner).changes)
      throw new DomainError(404, 'Root not found.');
    return { removed: true };
  }

  // Resolves a presented `cad_<prefix>_<secret>` key to its owner. A key maps
  // to exactly one owner — the caller never chooses it. `prefix` narrows the
  // lookup to one row; the full presented string is then hashed and compared
  // to `key_hash` with a timing-safe equality check (never a plain `===`).
  verifyApiKey(presented: string, requiredScope: string): string {
    const parsed = /^cad_([0-9a-f]{12})_/.exec(presented);
    if (!parsed) throw new DomainError(401, 'API key is invalid or revoked.');
    const row = this.db
      .prepare('SELECT * FROM api_keys WHERE prefix=?')
      .get(parsed[1]) as unknown as ApiKeyRow | undefined;
    if (!row || row.revoked) throw new DomainError(401, 'API key is invalid or revoked.');
    const presentedHash = Buffer.from(hash(presented), 'hex');
    const storedHash = Buffer.from(row.key_hash, 'hex');
    const valid =
      presentedHash.length === storedHash.length && timingSafeEqual(presentedHash, storedHash);
    if (!valid) throw new DomainError(401, 'API key is invalid or revoked.');
    if (!String(row.scopes).split(' ').includes(requiredScope))
      throw new DomainError(403, 'Required scope missing.');
    this.db.prepare('UPDATE api_keys SET last_used=? WHERE id=?').run(this.now(), row.id);
    return row.owner;
  }

  // Callers validate their own per-op Zod schema before calling `enqueue()`;
  // this method only re-checks device ownership/online state, D17, and the cap.
  enqueue(
    owner: string,
    input: EnqueueInput,
    type = 'create_box',
    documentId: string | null = null,
  ) {
    // Stamp the agent's required `confirmed` flag here, at the single point
    // every job funnels through.
    const p = { ...input, confirmed: true as const };
    const device = this.devices(owner).find((d) => d.id === p.deviceId && !d.revoked);
    if (!device) throw new DomainError(404, 'Device not found.');
    if (!device.online) throw new DomainError(409, 'Device is offline. No job was queued.');
    const cad = device.cads.find((c) => c.id === p.cadId && c.executable);
    if (!cad) throw new DomainError(400, 'Select a detected, executable CAD installation.');
    // D17: at most one queued|running job per document — reopen/mutate/save cannot overlap safely.
    if (documentId) {
      const doc = this.getDocument(documentId, owner);
      if (doc.cadKind !== cad.name)
        throw new DomainError(400, 'Document belongs to a different CAD kind.');
      const locked = this.db
        .prepare(
          "SELECT count(*) AS n FROM jobs WHERE document_id=? AND status IN ('queued','running')",
        )
        .get(documentId) as unknown as CountRow;
      if (locked.n > 0) throw new DomainError(409, 'Document already has an active job.');
    }
    const active = this.db
      .prepare(
        "SELECT count(*) AS n FROM jobs WHERE device_id=? AND status IN ('queued','running')",
      )
      .get(p.deviceId) as unknown as CountRow;
    if (active.n >= 5) throw new DomainError(429, 'Device job limit reached.');
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO jobs(id,device_id,owner,payload,status,expires,created,result,type,document_id) VALUES(?,?,?,?,?,?,?,NULL,?,?)',
      )
      .run(
        id,
        p.deviceId,
        owner,
        JSON.stringify(p),
        'queued',
        this.now() + 60000,
        this.now(),
        type,
        documentId,
      );
    return { id };
  }

  createDocument(
    owner: string,
    deviceId: string,
    cadKind: CadKind,
    name: string,
    nativePath?: string | null,
  ) {
    const id = randomUUID();
    const created = this.now();
    this.db
      .prepare(
        'INSERT INTO documents(id,owner,device_id,cad_kind,name,native_path,created,updated,latest_job_id) VALUES(?,?,?,?,?,?,?,?,NULL)',
      )
      .run(id, owner, deviceId, cadKind, name, nativePath ?? null, created, created);
    return { id };
  }

  /** Removes a document row that no job ever ran against (rollback helper). */
  deleteDocument(id: string, owner: string): void {
    this.db.prepare('DELETE FROM documents WHERE id=? AND owner=?').run(id, owner);
  }

  getDocument(id: string, owner: string): DocumentRecord {
    const row = this.db
      .prepare('SELECT * FROM documents WHERE id=? AND owner=?')
      .get(id, owner) as unknown as DocumentRow | undefined;
    if (!row) throw new DomainError(404, 'Document not found.');
    return {
      id: row.id,
      owner: row.owner,
      deviceId: row.device_id,
      cadKind: row.cad_kind,
      name: row.name,
      nativePath: row.native_path,
      created: row.created,
      updated: row.updated,
      latestJobId: row.latest_job_id,
    };
  }

  listDocuments(owner: string): DocumentSummary[] {
    return this.db
      .prepare(
        'SELECT id,device_id AS deviceId,cad_kind AS cadKind,name,native_path AS nativePath,created,updated,latest_job_id AS latestJobId FROM documents WHERE owner=? ORDER BY updated DESC',
      )
      .all(owner) as unknown as DocumentSummary[];
  }

  // `type`/`documentId` mirror `heartbeat()`'s phase-1 mapping: a legacy row
  // with no `type` reports the only op that existed before slice 1.
  jobs(owner: string): JobSummary[] {
    this.expire();
    return this.db
      .prepare(
        "SELECT id,device_id AS deviceId,status,created,result,COALESCE(type,'create_box') AS type,document_id AS documentId FROM jobs WHERE owner=? ORDER BY created DESC LIMIT 100",
      )
      .all(owner) as unknown as JobSummary[];
  }

  private expire(): void {
    this.db
      .prepare("UPDATE jobs SET status='expired' WHERE status='queued' AND expires<=?")
      .run(this.now());
    // Never requeue a claimed job: a lost result has an unknown outcome.
    this.db
      .prepare("UPDATE jobs SET status='unknown' WHERE status='running' AND expires+180000<=?")
      .run(this.now());
  }

  heartbeat(token: string, cads: unknown) {
    const d = this.device(token);
    this.db
      .prepare('UPDATE devices SET last_seen=?,cads=? WHERE id=?')
      .run(this.now(), JSON.stringify(cads), d.id);
    this.expire();
    const row = this.db
      .prepare(
        "UPDATE jobs SET status='running' WHERE id=(SELECT id FROM jobs WHERE device_id=? AND status='queued' AND expires>? ORDER BY created LIMIT 1) RETURNING *",
      )
      .get(d.id, this.now()) as unknown as JobRow | undefined;
    const allowedRoots = (
      this.db
        .prepare(
          'SELECT path FROM allowed_roots WHERE device_id=? ORDER BY created DESC, rowid DESC',
        )
        .all(d.id) as unknown as PathRow[]
    ).map((r) => r.path);
    // Phase 1 rows predate `type`/`document_id`: map type=null to the only op that existed then.
    return {
      job: row
        ? {
            id: row.id,
            expires: row.expires,
            type: row.type ?? 'create_box',
            documentId: row.document_id ?? null,
            ...(JSON.parse(row.payload) as Record<string, unknown>),
          }
        : null,
      allowedRoots,
    };
  }

  // Sum of `meshes.size` for a device — the running total against the 500 MiB
  // per-device quota (mesh-preview-upload "Size Cap and Per-Device Quota").
  meshBytesForDevice(deviceId: string): number {
    const row = this.db
      .prepare('SELECT COALESCE(SUM(size),0) AS total FROM meshes WHERE device_id=?')
      .get(deviceId) as unknown as TotalRow;
    return row.total;
  }

  // Device + job ownership/state check for the mesh upload route: the device
  // credential must own a `running` job that already has a document.
  jobForMeshUpload(token: string, jobId: string) {
    const d = this.device(token);
    const row = this.db
      .prepare(
        "SELECT document_id AS documentId FROM jobs WHERE id=? AND device_id=? AND status='running'",
      )
      .get(jobId, d.id) as unknown as DocumentIdRow | undefined;
    if (!row || !row.documentId)
      throw new DomainError(404, 'Job not found, not running on this device, or has no document.');
    return { deviceId: d.id, documentId: row.documentId };
  }

  // Job-bound file naming (mesh-preview-upload "Job-Bound File Naming"): the
  // row key is the job id, never a client-supplied name.
  recordMesh(input: {
    jobId: string;
    documentId: string;
    deviceId: string;
    size: number;
    sha256: string;
  }): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO meshes(job_id,document_id,device_id,size,sha256,created) VALUES(?,?,?,?,?,?)',
      )
      .run(input.jobId, input.documentId, input.deviceId, input.size, input.sha256, this.now());
  }

  // Newest first, used both for retention (keep the newest 5) and for
  // `hasMesh`/detail listings.
  meshesForDocument(documentId: string) {
    return this.db
      .prepare(
        // `rowid DESC` breaks ties within the same millisecond by insertion order.
        'SELECT job_id AS jobId, size FROM meshes WHERE document_id=? ORDER BY created DESC, rowid DESC',
      )
      .all(documentId) as unknown as { jobId: string; size: number }[];
  }

  latestMeshForDocument(documentId: string) {
    return this.db
      .prepare(
        'SELECT job_id AS jobId FROM meshes WHERE document_id=? ORDER BY created DESC, rowid DESC LIMIT 1',
      )
      .get(documentId) as unknown as { jobId: string } | undefined;
  }

  deleteMesh(jobId: string): void {
    this.db.prepare('DELETE FROM meshes WHERE job_id=?').run(jobId);
  }

  complete(token: string, id: string, result: string, ok: boolean, nativePath?: string) {
    const d = this.device(token);
    if (nativePath !== undefined && nativePath !== null) {
      const roots = (
        this.db
          .prepare('SELECT path FROM allowed_roots WHERE device_id=?')
          .all(d.id) as unknown as PathRow[]
      ).map((r) => r.path);
      if (!roots.some((r) => isPathContained(nativePath, r))) {
        throw new DomainError(400, 'Out-of-allowlist nativePath rejected.');
      }
    }
    this.transaction(() => {
      const job = this.db
        .prepare(
          "SELECT document_id AS documentId FROM jobs WHERE id=? AND device_id=? AND status='running'",
        )
        .get(id, d.id) as unknown as DocumentIdRow | undefined;
      if (!job) throw new DomainError(409, 'Job is not running on this device.');
      this.db
        .prepare(
          "UPDATE jobs SET status=?,result=? WHERE id=? AND device_id=? AND status='running'",
        )
        .run(ok ? 'succeeded' : 'failed', result, id, d.id);
      if (ok && job.documentId)
        this.db
          .prepare(
            'UPDATE documents SET updated=?,latest_job_id=?,native_path=COALESCE(?,native_path) WHERE id=?',
          )
          .run(this.now(), id, nativePath ?? null, job.documentId);
    });
    return { accepted: true };
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  deleteAccount(owner: string, dataDir: string): void {
    const meshRows = this.db
      .prepare(
        'SELECT job_id AS jobId FROM meshes WHERE document_id IN (SELECT id FROM documents WHERE owner = ?)',
      )
      .all(owner) as unknown as { jobId: string }[];
    const meshesDir = resolve(dataDir, 'meshes');
    for (const { jobId } of meshRows) {
      for (const suffix of ['.stl', '.part', '.stl.part']) {
        try {
          unlinkSync(resolve(meshesDir, `${jobId}${suffix}`));
        } catch (e: unknown) {
          if ((e as { code?: string })?.code !== 'ENOENT') throw e;
        }
      }
    }
    this.transaction(() => {
      this.db
        .prepare(
          'DELETE FROM meshes WHERE document_id IN (SELECT id FROM documents WHERE owner = ?)',
        )
        .run(owner);
      this.db.prepare('DELETE FROM documents WHERE owner = ?').run(owner);
      this.db.prepare('DELETE FROM jobs WHERE owner = ?').run(owner);
      this.db.prepare('DELETE FROM allowed_roots WHERE owner = ?').run(owner);
      this.db.prepare('DELETE FROM devices WHERE owner = ?').run(owner);
      this.db.prepare('DELETE FROM api_keys WHERE owner = ?').run(owner);
      this.db.prepare('DELETE FROM pairings WHERE owner = ?').run(owner);
    });
  }
}
