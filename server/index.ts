// Local server mode: serves the single-file UI and a minimal JSON API backed by
// SQLite, on the loopback interface only. The validation and backup rules are the
// very same modules the browser build uses (src/domain).
import { realpathSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBackup, type RecordsByCollection } from '../src/domain/backup';
import { APP_ID, SCHEMA_VERSION, type Op } from '../src/domain/types';
import { validateOps } from '../src/domain/validate';
import { DatabaseOpenError, PlannerDb, StaleRevisionError } from './db';
import { DAILY, SnapshotStore, isSnapshotId, localDay } from './snapshots';

export { DatabaseOpenError } from './db';

export const DEFAULT_PORT = 4178;
export const MAX_BODY_BYTES = 60 * 1024 * 1024;

export interface PlannerServerOptions {
  /** Directory holding planner.sqlite and backups/. Created (0700) when missing. */
  dataDir: string;
  /** 0 picks a free port. */
  port: number;
  /** Loopback address to bind. Anything else is refused. */
  host?: string;
  /** The built single-file UI (dist/Planner.html). */
  htmlPath: string;
  log?: (line: string) => void;
  /**
   * Extra loopback ports accepted in Host/Origin checks — only for the Vite dev
   * server proxy (`npm run dev`). Never needed for everyday use.
   */
  devPorts?: number[];
}

export interface PlannerServer {
  url: string;
  port: number;
  dataDir: string;
  dbPath: string;
  backupsDir: string;
  close(): Promise<void>;
}

class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src data:; connect-src 'self'; media-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const BASE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function sendJson(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), ...extra });
  res.end(text);
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((done, fail) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      fail(new HttpError(413, 'The request is too large.'));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        over = true;
        chunks.length = 0;
        fail(new HttpError(413, 'The request is too large.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!over) done(Buffer.concat(chunks));
    });
    req.on('error', () => fail(new HttpError(400, 'The request was interrupted.')));
    req.on('aborted', () => fail(new HttpError(400, 'The request was interrupted.')));
  });
}

async function readJsonObject(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readBody(req);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new HttpError(400, 'The request body must be a JSON object.');
  return parsed as Record<string, unknown>;
}

function baseRevisionOf(body: Record<string, unknown>): number {
  const r = body.baseRevision;
  if (typeof r !== 'number' || !Number.isInteger(r) || r < 0) throw new HttpError(400, 'baseRevision must be a non-negative integer.');
  return r;
}

export async function createPlannerServer(options: PlannerServerOptions): Promise<PlannerServer> {
  const host = options.host ?? '127.0.0.1';
  if (host !== '127.0.0.1') throw new Error('The planner server only listens on 127.0.0.1.');
  const log = options.log ?? (() => {});
  const dataDir = resolve(options.dataDir);
  const htmlPath = resolve(options.htmlPath);

  // Opening throws DatabaseOpenError for a damaged or foreign file — nothing is created instead.
  const db = new PlannerDb(dataDir);
  let snapshots: SnapshotStore;
  try {
    snapshots = new SnapshotStore(dataDir);
  } catch (e) {
    db.close();
    throw e;
  }

  // ── automatic daily snapshot ────────────────────────────────────────────
  let dailyCheckedFor = '';
  const ensureDaily = (): void => {
    const today = localDay(new Date());
    if (dailyCheckedFor === today) return;
    try {
      if (db.recordCount() === 0) return; // nothing to protect yet; look again after the next write
      if (!snapshots.hasDailyFor(today)) snapshots.create(db.records(), DAILY);
      dailyCheckedFor = today;
    } catch (e) {
      log(`Automatic snapshot failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  ensureDaily();

  // ── static html ─────────────────────────────────────────────────────────
  let htmlCache: { mtimeMs: number; size: number; body: Buffer } | null = null;
  const loadHtml = (): Buffer | null => {
    try {
      const st = statSync(htmlPath);
      if (!st.isFile()) return null;
      if (!htmlCache || htmlCache.mtimeMs !== st.mtimeMs || htmlCache.size !== st.size) {
        htmlCache = { mtimeMs: st.mtimeMs, size: st.size, body: readFileSync(htmlPath) };
      }
      return htmlCache.body;
    } catch {
      htmlCache = null;
      return null;
    }
  };

  let port = options.port;
  const allowedPorts = (): number[] => [port, ...(options.devPorts ?? [])];
  const hostAllowed = (h: string | undefined): boolean =>
    typeof h === 'string' && allowedPorts().some((p) => h === `127.0.0.1:${p}` || h === `localhost:${p}`);
  const originAllowed = (o: string): boolean => allowedPorts().some((p) => o === `http://127.0.0.1:${p}` || o === `http://localhost:${p}`);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? '';
    if (method !== 'GET' && method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      throw new HttpError(405, 'Method not allowed.');
    }
    // DNS-rebinding protection: only our own loopback names are served.
    if (!hostAllowed(req.headers.host)) throw new HttpError(403, 'Unexpected Host header.');

    const path = (req.url ?? '/').split('?')[0];
    const isApi = path.startsWith('/api/');
    const origin = req.headers.origin;
    if (method === 'POST') {
      if (origin !== undefined && !originAllowed(origin)) throw new HttpError(403, 'Cross-origin requests are not allowed.');
      if (req.headers['x-planner'] !== '1') throw new HttpError(403, 'Missing X-Planner header.');
      const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (type !== 'application/json') throw new HttpError(415, 'Content-Type must be application/json.');
    } else if (isApi && origin !== undefined && !originAllowed(origin)) {
      throw new HttpError(403, 'Cross-origin requests are not allowed.');
    }

    if (method === 'GET') {
      if (path === '/' || path === '/Planner.html' || path === '/index.html') {
        const html = loadHtml();
        if (!html) {
          sendText(res, 503, 'The planner interface has not been built yet.\nRun "npm run build" in the project folder (or start with "npm run planner"), then reload.\n');
          return;
        }
        res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length, 'Content-Security-Policy': CSP });
        res.end(html);
        return;
      }
      if (path === '/api/health') return sendJson(res, 200, { app: APP_ID, ok: true, schemaVersion: SCHEMA_VERSION });
      if (path === '/api/state') return sendJson(res, 200, { revision: db.revision(), lastSavedAt: db.lastSavedAt(), records: db.records() });
      if (path === '/api/revision') return sendJson(res, 200, { revision: db.revision() });
      if (path === '/api/info') {
        return sendJson(res, 200, {
          mode: 'server',
          label: 'Local database (SQLite)',
          location: db.file,
          detail:
            'Your data lives in this SQLite file on this Mac. It survives restarts, rebuilds and browser changes. ' +
            'The portable Planner.html file keeps its own separate store in the browser — move data between the two with Backup → Restore.',
          bytes: db.bytes(),
          schemaVersion: SCHEMA_VERSION,
          backupsLocation: snapshots.dir,
          persisted: true,
        });
      }
      if (path === '/api/snapshots') return sendJson(res, 200, snapshots.list());
      if (path.startsWith('/api/snapshots/')) {
        let id: string;
        try {
          id = decodeURIComponent(path.slice('/api/snapshots/'.length));
        } catch {
          throw new HttpError(400, 'Invalid snapshot id.');
        }
        // Strict filename pattern: no slashes, dots or anything that could leave the backups folder.
        if (!isSnapshotId(id)) throw new HttpError(400, 'Invalid snapshot id.');
        const text = snapshots.read(id);
        if (text === null) throw new HttpError(404, 'Snapshot not found.');
        return sendJson(res, 200, { text });
      }
      throw new HttpError(404, 'Not found.');
    }

    // POST
    if (path === '/api/commit') {
      const body = await readJsonObject(req);
      const baseRevision = baseRevisionOf(body);
      const invalid = validateOps(body.ops);
      if (invalid) throw new HttpError(400, `Rejected: ${invalid}.`);
      // First write of a new calendar day: keep yesterday's final state before changing it.
      ensureDaily();
      const savedAt = new Date().toISOString();
      const revision = db.commit(baseRevision, body.ops as Op[], savedAt);
      ensureDaily(); // covers the very first data in a new database
      return sendJson(res, 200, { revision, savedAt });
    }
    if (path === '/api/replace') {
      const body = await readJsonObject(req);
      const baseRevision = baseRevisionOf(body);
      const check = checkBackup({ app: APP_ID, kind: 'backup', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), mode: 'server', data: body.data });
      if (!check.ok) throw new HttpError(400, check.error);
      const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason : 'replace';
      const savedAt = new Date().toISOString();
      const data: RecordsByCollection = check.backup.data;
      // The safety snapshot is written after the revision check and before the first
      // row is touched; if it cannot be written the transaction rolls back.
      const revision = db.replaceAll(baseRevision, data, savedAt, () => {
        if (db.recordCount() > 0) snapshots.create(db.records(), `before ${reason}`);
      });
      return sendJson(res, 200, { revision, savedAt });
    }
    if (path === '/api/snapshots') {
      const body = await readJsonObject(req);
      if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 200)) throw new HttpError(400, 'Invalid reason.');
      return sendJson(res, 200, snapshots.create(db.records(), body.reason ?? 'manual'));
    }
    throw new HttpError(404, 'Not found.');
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      // Unread request bodies are dropped with the connection instead of being buffered.
      const close = { Connection: 'close' };
      if (e instanceof StaleRevisionError) sendJson(res, 409, { error: e.message, revision: e.current }, close);
      else if (e instanceof HttpError) sendJson(res, e.status, { error: e.message, ...e.extra }, close);
      else {
        log(`Request failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        sendJson(res, 500, { error: 'The planner server could not complete the request. Nothing was saved.' }, close);
      }
    });
  });
  server.on('clientError', (_err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });

  try {
    await new Promise<void>((done, fail) => {
      server.once('error', (e: NodeJS.ErrnoException) => {
        fail(e.code === 'EADDRINUSE' ? new Error(`Port ${options.port} on 127.0.0.1 is already in use. Is the planner already running?`) : e);
      });
      server.listen(options.port, host, () => done());
    });
  } catch (e) {
    db.close();
    throw e;
  }
  port = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}`;
  log(`My Daily Planner is running at ${url}  ·  database: ${db.file}  ·  backups: ${snapshots.dir}`);

  let closing: Promise<void> | null = null;
  return {
    url,
    port,
    dataDir,
    dbPath: db.file,
    backupsDir: snapshots.dir,
    close() {
      closing ??= new Promise<void>((done) => {
        server.close(() => {
          db.close();
          done();
        });
        server.closeAllConnections();
      });
      return closing;
    },
  };
}

/** Documented, stable data location outside the repository and build output. */
export function defaultDataDir(): string {
  return process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support', 'Not Another Planner')
    : join(homedir(), '.not-another-planner');
}

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const portText = process.env.PLANNER_PORT ?? String(DEFAULT_PORT);
  const port = Number(portText);
  if (!/^\d{1,5}$/.test(portText) || port < 1 || port > 65535) throw new Error(`PLANNER_PORT must be a port number, got "${portText}".`);
  const devPorts = (process.env.PLANNER_DEV_PORTS ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n < 65536);
  const server = await createPlannerServer({
    port,
    dataDir: process.env.PLANNER_DATA_DIR || defaultDataDir(),
    htmlPath: process.env.PLANNER_HTML || resolve(here, '..', 'dist', 'Planner.html'),
    devPorts,
    log: (line) => console.log(line),
  });
  let stopping = false;
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    const force = setTimeout(() => process.exit(0), 3000);
    force.unref();
    void server.close().then(() => {
      console.log('Planner stopped. Your data is saved.');
      process.exit(0);
    });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);
}

function isMainModule(): boolean {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch((e: unknown) => {
    console.error(e instanceof DatabaseOpenError || e instanceof Error ? `\n${e.message}\n` : e);
    process.exit(1);
  });
}
