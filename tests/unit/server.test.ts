// Server mode end to end: a real server on a random loopback port, a fresh
// temporary data directory per test and real HTTP requests.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPlannerServer, type PlannerServer } from '../../server/index';
import { checkBackupText } from '../../src/domain/backup';
import { APP_ID, COLLECTIONS, SCHEMA_VERSION } from '../../src/domain/types';

const HTML = '<!doctype html><title>planner test</title><p>hello planner</p>';
const ISO = '2026-03-01T10:00:00.000Z';

let dir: string;
let htmlPath: string;
let server: PlannerServer | null = null;

const task = (id: string, title = `Task ${id}`) => ({
  id, title, notes: '', date: null, time: null, durationMin: null, rrule: null, order: 1, source: '', createdAt: ISO, updatedAt: ISO,
});
const completion = (taskId: string) => ({ id: `${taskId}@once`, taskId, occ: 'once', day: '2026-03-01', doneAt: ISO });
const up = (c: string, v: { id: string }) => ({ c, id: v.id, v });
const emptyData = (): Record<string, unknown[]> => Object.fromEntries(COLLECTIONS.map((c) => [c, []]));

async function start(): Promise<PlannerServer> {
  server = await createPlannerServer({ dataDir: dir, port: 0, htmlPath });
  return server;
}
async function stop(): Promise<void> {
  await server?.close();
  server = null;
}

const JSON_HEADERS = { 'Content-Type': 'application/json', 'X-Planner': '1' };
const get = (path: string, headers: Record<string, string> = {}) => fetch(server!.url + path, { headers });
const post = (path: string, body: unknown, headers: Record<string, string> = JSON_HEADERS) =>
  fetch(server!.url + path, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
const state = async () => (await (await get('/api/state')).json()) as { revision: number; lastSavedAt: string | null; records: Record<string, any[]> };
const commit = (baseRevision: number, ops: unknown) => post('/api/commit', { baseRevision, ops });

/** Raw request: exact path and headers on the wire (fetch would normalise both). */
function raw(opts: { path: string; method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; body: string }> {
  return new Promise((done, fail) => {
    const req = request(
      { host: '127.0.0.1', port: server!.port, path: opts.path, method: opts.method ?? 'GET', headers: opts.headers },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (body += c));
        res.on('end', () => done({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', fail);
    req.end(opts.body);
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'planner-server-test-'));
  htmlPath = join(dir, 'Planner.html');
  writeFileSync(htmlPath, HTML);
});

afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('basics', () => {
  it('answers health, serves an empty state and the html with a strict CSP', async () => {
    await start();
    expect(server!.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const health = await get('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect(health.headers.get('access-control-allow-origin')).toBeNull();
    expect(await health.json()).toEqual({ app: APP_ID, ok: true, schemaVersion: SCHEMA_VERSION });

    const s = await state();
    expect(s.revision).toBe(0);
    expect(s.lastSavedAt).toBeNull();
    expect(Object.values(s.records).flat()).toEqual([]);
    expect(await (await get('/api/revision')).json()).toEqual({ revision: 0 });

    for (const path of ['/', '/Planner.html', '/index.html']) {
      const page = await get(path);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(page.headers.get('cache-control')).toBe('no-store');
      expect(page.headers.get('x-content-type-options')).toBe('nosniff');
      expect(page.headers.get('referrer-policy')).toBe('no-referrer');
      const csp = page.headers.get('content-security-policy') ?? '';
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("connect-src 'self'");
      expect(csp).not.toMatch(/https?:|\*/);
      expect(await page.text()).toBe(HTML);
    }
  });

  it('answers 404 for unknown routes and never serves other files', async () => {
    await start();
    for (const path of ['/nope', '/api/nope', '/planner.sqlite', '/backups/', '/api', '/package.json']) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(await res.json()).toHaveProperty('error');
    }
    expect((await raw({ path: '/../planner.sqlite', headers: { Host: `127.0.0.1:${server!.port}` } })).status).toBe(404);
    expect((await post('/api/nope', {})).status).toBe(404);
  });

  it('answers 503 with a build hint when the html is missing, and picks it up once built', async () => {
    rmSync(htmlPath);
    await start();
    const res = await get('/');
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('npm run build');
    writeFileSync(htmlPath, HTML);
    expect((await get('/')).status).toBe(200);
  });

  it('reports where the data lives', async () => {
    await start();
    const info = (await (await get('/api/info')).json()) as Record<string, any>;
    expect(info.mode).toBe('server');
    expect(info.label).toBe('Local database (SQLite)');
    expect(info.location).toBe(server!.dbPath);
    expect(info.location.endsWith('planner.sqlite')).toBe(true);
    expect(info.backupsLocation).toBe(server!.backupsDir);
    expect(info.bytes).toBeGreaterThan(0);
    expect(info.schemaVersion).toBe(SCHEMA_VERSION);
    expect(info.persisted).toBe(true);
    expect(info.detail).toMatch(/SQLite/);
    expect(statSync(dir).isDirectory()).toBe(true);
    expect(statSync(join(dir, 'backups')).mode & 0o077).toBe(0);
  });
});

describe('commit', () => {
  it('persists, increments the revision and survives a restart', async () => {
    await start();
    const r1 = await commit(0, [up('tasks', task('a')), up('tasks', task('b'))]);
    expect(r1.status).toBe(200);
    const b1 = (await r1.json()) as { revision: number; savedAt: string };
    expect(b1.revision).toBe(1);
    expect(Number.isNaN(Date.parse(b1.savedAt))).toBe(false);

    const r2 = await commit(1, [up('tasks', task('a', 'Renamed')), { c: 'tasks', id: 'b', v: null }, up('completions', completion('a'))]);
    expect(((await r2.json()) as { revision: number }).revision).toBe(2);

    const before = await state();
    expect(before.revision).toBe(2);
    expect(before.lastSavedAt).toBe(((await (await get('/api/state')).json()) as { lastSavedAt: string }).lastSavedAt);
    expect(before.lastSavedAt).not.toBeNull();
    expect(before.records.tasks).toEqual([task('a', 'Renamed')]);
    expect(before.records.completions).toEqual([completion('a')]);

    // restart on the same data directory
    await stop();
    await start();
    expect(await state()).toEqual(before);
    expect(await (await get('/api/revision')).json()).toEqual({ revision: 2 });
    const r3 = await commit(2, [up('tasks', task('c'))]);
    expect(((await r3.json()) as { revision: number }).revision).toBe(3);
  });

  it('rejects a stale baseRevision with 409 and changes nothing', async () => {
    await start();
    await commit(0, [up('tasks', task('a'))]);
    const res = await commit(0, [up('tasks', task('late'))]);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { revision: number; error: string };
    expect(body.revision).toBe(1);
    expect(body.error).toBeTruthy();
    const s = await state();
    expect(s.revision).toBe(1);
    expect(s.records.tasks.map((t) => t.id)).toEqual(['a']);
    expect((await commit(7, [up('tasks', task('future'))])).status).toBe(409);
  });

  it('is atomic: one invalid op among valid ones applies nothing', async () => {
    await start();
    await commit(0, [up('tasks', task('a'))]);
    const res = await commit(1, [up('tasks', task('b')), { c: 'tasks', id: 'bad', v: { ...task('bad'), title: '' } }, up('tasks', task('c'))]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/invalid tasks record/);
    const s = await state();
    expect(s.revision).toBe(1);
    expect(s.records.tasks.map((t) => t.id)).toEqual(['a']);
  });

  it('rejects invalid payloads with 400', async () => {
    await start();
    const bad: [string, unknown][] = [
      ['ops not an array', { baseRevision: 0, ops: { c: 'tasks' } }],
      ['empty ops', { baseRevision: 0, ops: [] }],
      ['unknown collection', { baseRevision: 0, ops: [{ c: 'secrets', id: 'x', v: { id: 'x' } }] }],
      ['invalid record', { baseRevision: 0, ops: [{ c: 'tasks', id: 'x', v: { id: 'x', title: 'no other fields' } }] }],
      ['extra field', { baseRevision: 0, ops: [up('tasks', { ...task('x'), html: '<script>' } as any)] }],
      ['id mismatch', { baseRevision: 0, ops: [{ c: 'tasks', id: 'x', v: task('y') }] }],
      ['composite id mismatch', { baseRevision: 0, ops: [{ c: 'completions', id: 'zzz', v: { ...completion('a'), id: 'zzz' } }] }],
      ['missing baseRevision', { ops: [up('tasks', task('x'))] }],
      ['non-integer baseRevision', { baseRevision: '0', ops: [up('tasks', task('x'))] }],
      ['array body', [1, 2, 3]],
      ['malformed json', '{"baseRevision": 0, "ops": ['],
    ];
    for (const [name, body] of bad) {
      const res = await post('/api/commit', body);
      expect(res.status, name).toBe(400);
      expect(((await res.json()) as { error: string }).error, name).toBeTruthy();
    }
    expect((await state()).revision).toBe(0);
  });
});

describe('request guards', () => {
  it('refuses unexpected Host headers', async () => {
    await start();
    const port = server!.port;
    for (const host of ['evil.example', `evil.example:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`, `[::1]:${port}`, `127.0.0.1:${port}.evil.example`]) {
      for (const path of ['/', '/api/health', '/api/state']) {
        const res = await raw({ path, headers: { Host: host } });
        expect(res.status, `${host} ${path}`).toBe(403);
        expect(res.body).not.toContain('hello planner');
      }
    }
    expect((await raw({ path: '/api/health', headers: { Host: `localhost:${port}` } })).status).toBe(200);
    expect((await raw({ path: '/api/health', headers: { Host: `127.0.0.1:${port}` } })).status).toBe(200);
  });

  it('refuses cross-origin requests and sends no CORS headers', async () => {
    await start();
    const ops = [up('tasks', task('a'))];
    for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${server!.port + 1}`, `https://127.0.0.1:${server!.port}`]) {
      const res = await post('/api/commit', { baseRevision: 0, ops }, { ...JSON_HEADERS, Origin: origin });
      expect(res.status, origin).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect((await get('/api/state', { Origin: origin })).status, origin).toBe(403);
    }
    expect((await state()).revision).toBe(0);
    // the app's own origin is fine
    for (const origin of [server!.url, `http://localhost:${server!.port}`]) {
      expect((await get('/api/state', { Origin: origin })).status).toBe(200);
    }
    const ok = await post('/api/commit', { baseRevision: 0, ops }, { ...JSON_HEADERS, Origin: server!.url });
    expect(ok.status).toBe(200);
  });

  it('requires the X-Planner header and a JSON content type on writes', async () => {
    await start();
    const body = { baseRevision: 0, ops: [up('tasks', task('a'))] };
    expect((await post('/api/commit', body, { 'Content-Type': 'application/json' })).status).toBe(403);
    expect((await post('/api/commit', body, { 'Content-Type': 'application/json', 'X-Planner': '2' })).status).toBe(403);
    expect((await post('/api/commit', body, { 'Content-Type': 'text/plain', 'X-Planner': '1' })).status).toBe(415);
    expect((await post('/api/commit', body, { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Planner': '1' })).status).toBe(415);
    expect((await post('/api/snapshots', { reason: 'x' }, { 'Content-Type': 'text/plain', 'X-Planner': '1' })).status).toBe(415);
    expect((await state()).revision).toBe(0);
    expect(readdirSync(join(dir, 'backups'))).toEqual([]);
    expect((await post('/api/commit', body, { 'Content-Type': 'application/json; charset=utf-8', 'X-Planner': '1' })).status).toBe(200);
  });

  it('allows only GET and POST', async () => {
    await start();
    for (const method of ['PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      for (const path of ['/api/state', '/api/commit', '/']) {
        const res = await fetch(server!.url + path, { method, headers: JSON_HEADERS });
        expect(res.status, `${method} ${path}`).toBe(405);
        expect(res.headers.get('access-control-allow-origin')).toBeNull();
        expect(res.headers.get('access-control-allow-methods')).toBeNull();
      }
    }
  });

  it('refuses oversized bodies', async () => {
    await start();
    const res = await raw({
      path: '/api/commit',
      method: 'POST',
      headers: { Host: `127.0.0.1:${server!.port}`, 'Content-Type': 'application/json', 'X-Planner': '1', 'Content-Length': String(61 * 1024 * 1024) },
    });
    expect(res.status).toBe(413);
  });
});

describe('replace', () => {
  it('replaces everything atomically after writing a before-restore snapshot of the old data', async () => {
    await start();
    await commit(0, [up('tasks', task('old1')), up('tasks', task('old2')), up('completions', completion('old1'))]);
    const data = { ...emptyData(), tasks: [task('new1')], completions: [completion('new1')] };
    const res = await post('/api/replace', { baseRevision: 1, data, reason: 'restore' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { revision: number }).revision).toBe(2);

    const s = await state();
    expect(s.revision).toBe(2);
    expect(s.records.tasks).toEqual([task('new1')]);
    expect(s.records.completions).toEqual([completion('new1')]);

    const files = readdirSync(join(dir, 'backups')).filter((f) => f.endsWith('-before-restore.json'));
    expect(files).toHaveLength(1);
    const check = checkBackupText(readFileSync(join(dir, 'backups', files[0]), 'utf8'));
    expect(check.ok).toBe(true);
    if (check.ok) {
      expect(check.backup.mode).toBe('server');
      expect(check.backup.data.tasks.map((t: any) => t.id).sort()).toEqual(['old1', 'old2']);
      expect(check.backup.data.completions).toEqual([completion('old1')]);
    }
    const listed = (await (await get('/api/snapshots')).json()) as { id: string; reason: string }[];
    expect(listed.find((x) => x.id === files[0])?.reason).toBe('before restore');

    // a reset (empty data) is a valid replacement and is snapshotted too
    const reset = await post('/api/replace', { baseRevision: 2, data: emptyData(), reason: 'reset' });
    expect(reset.status).toBe(200);
    expect(Object.values((await state()).records).flat()).toEqual([]);
    expect(readdirSync(join(dir, 'backups')).filter((f) => f.endsWith('-before-reset.json'))).toHaveLength(1);
  });

  it('rejects invalid data with 400 and keeps the existing data', async () => {
    await start();
    await commit(0, [up('tasks', task('keep'))]);
    const before = await state();
    const snapshotsBefore = readdirSync(join(dir, 'backups'));
    const bad: [string, unknown][] = [
      ['dangling completion', { ...emptyData(), completions: [completion('ghost')] }],
      ['invalid record', { ...emptyData(), tasks: [{ id: 'x' }] }],
      ['duplicate ids', { ...emptyData(), tasks: [task('d'), task('d')] }],
      ['unknown section', { ...emptyData(), secrets: [] }],
      ['damaged section', { ...emptyData(), tasks: 'nope' }],
      ['no data', undefined],
      ['array data', []],
    ];
    for (const [name, data] of bad) {
      const res = await post('/api/replace', { baseRevision: 1, data, reason: 'restore' });
      expect(res.status, name).toBe(400);
      expect(((await res.json()) as { error: string }).error, name).toBeTruthy();
    }
    const dangling = await post('/api/replace', { baseRevision: 1, data: bad[0][1], reason: 'restore' });
    expect(((await dangling.json()) as { error: string }).error).toMatch(/missing task/);
    expect(await state()).toEqual(before);
    expect(readdirSync(join(dir, 'backups'))).toEqual(snapshotsBefore);
  });

  it('rejects a stale replace with 409 without touching data or writing a snapshot', async () => {
    await start();
    await commit(0, [up('tasks', task('keep'))]);
    const snapshotsBefore = readdirSync(join(dir, 'backups'));
    const res = await post('/api/replace', { baseRevision: 0, data: { ...emptyData(), tasks: [task('new')] }, reason: 'restore' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { revision: number }).revision).toBe(1);
    const s = await state();
    expect(s.revision).toBe(1);
    expect(s.records.tasks.map((t) => t.id)).toEqual(['keep']);
    expect(readdirSync(join(dir, 'backups'))).toEqual(snapshotsBefore);
  });
});

describe('snapshots', () => {
  it('creates, lists newest first and returns restorable backup text', async () => {
    await start();
    await commit(0, [up('tasks', task('a'))]);
    const first = (await (await post('/api/snapshots', { reason: 'Manual backup!' })).json()) as { id: string; reason: string; bytes: number; createdAt: string };
    const second = (await (await post('/api/snapshots', { reason: 'second' })).json()) as { id: string };
    expect(first.id).toMatch(/^planner-snapshot-\d{8}-\d{6}-manual-backup\.json$/);
    expect(first.reason).toBe('manual backup');
    expect(first.bytes).toBe(statSync(join(dir, 'backups', first.id)).size);
    expect(Number.isNaN(Date.parse(first.createdAt))).toBe(false);

    const list = (await (await get('/api/snapshots')).json()) as { id: string; createdAt: string; bytes: number }[];
    // the first commit of the day also left an automatic "daily" snapshot, which is the oldest
    expect(list.map((s) => s.id)).toEqual([second.id, first.id, expect.stringMatching(/-daily\.json$/)]);
    expect(Date.parse(list[0].createdAt)).toBeGreaterThan(Date.parse(list[1].createdAt));
    expect(Date.parse(list[1].createdAt)).toBeGreaterThan(Date.parse(list[2].createdAt));

    const res = await get(`/api/snapshots/${encodeURIComponent(first.id)}`);
    expect(res.status).toBe(200);
    const { text } = (await res.json()) as { text: string };
    const check = checkBackupText(text);
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.backup.data.tasks).toEqual([task('a')]);

    // and it restores through /api/replace
    if (check.ok) {
      await commit(1, [{ c: 'tasks', id: 'a', v: null }]);
      expect((await post('/api/replace', { baseRevision: 2, data: check.backup.data, reason: 'restore' })).status).toBe(200);
      expect((await state()).records.tasks).toEqual([task('a')]);
    }
  });

  it('never resolves ids outside the backups directory', async () => {
    await start();
    await commit(0, [up('tasks', task('secret-title'))]);
    writeFileSync(join(dir, 'backups', 'notes.json'), '{"private":"do-not-leak"}');
    writeFileSync(join(dir, 'outside.json'), '{"private":"do-not-leak"}');
    const Host = `127.0.0.1:${server!.port}`;
    const ids = [
      '..%2F..%2Fetc%2Fpasswd',
      '..%2Fplanner.sqlite',
      '..%2Foutside.json',
      'x/../../planner.sqlite',
      '../planner.sqlite',
      'notes.json',
      'planner.sqlite',
      '%2Fetc%2Fpasswd',
      'planner-snapshot-20260101-000000-a%2F..%2F..%2Foutside.json',
      'planner-snapshot-20260101-000000-..json',
      'planner-snapshot-20260101-000000-a.json%00',
      '%E0%A4%A',
      '.',
      '..',
    ];
    for (const id of ids) {
      const res = await raw({ path: `/api/snapshots/${id}`, headers: { Host } });
      expect([400, 404], id).toContain(res.status);
      expect(res.body, id).not.toMatch(/do-not-leak|secret-title|root:|SQLite format/);
    }
    // a well-formed id that does not exist
    const missing = await get('/api/snapshots/planner-snapshot-20260101-000000-manual.json');
    expect(missing.status).toBe(404);
  });

  it('takes a daily snapshot on startup only when there is data, once per day', async () => {
    await start();
    expect(readdirSync(join(dir, 'backups'))).toEqual([]); // empty database: nothing to snapshot
    await commit(0, [up('tasks', task('a'))]);
    const daily = () => readdirSync(join(dir, 'backups')).filter((f) => f.endsWith('-daily.json'));
    expect(daily()).toHaveLength(1); // first commit of the day
    await commit(1, [up('tasks', task('b'))]);
    await stop();
    await start();
    expect(daily()).toHaveLength(1);
    // remove it: the next start has data and no daily snapshot from today
    rmSync(join(dir, 'backups', daily()[0]));
    await stop();
    await start();
    expect(daily()).toHaveLength(1);
    const check = checkBackupText(readFileSync(join(dir, 'backups', daily()[0]), 'utf8'));
    expect(check.ok && check.backup.data.tasks.length).toBe(2);
  });

  it('prunes old snapshots: newest 14 daily and newest 10 others stay', async () => {
    await start();
    const backups = join(dir, 'backups');
    const pad = (n: number) => String(n).padStart(2, '0');
    for (let d = 1; d <= 20; d++) writeFileSync(join(backups, `planner-snapshot-202501${pad(d)}-030000-daily.json`), '{}');
    for (let d = 1; d <= 15; d++) writeFileSync(join(backups, `planner-snapshot-202502${pad(d)}-120000-manual.json`), '{}');
    writeFileSync(join(backups, 'unrelated.txt'), 'keep me');
    const created = (await (await post('/api/snapshots', { reason: 'manual' })).json()) as { id: string };

    const files = readdirSync(backups);
    const daily = files.filter((f) => f.endsWith('-daily.json')).sort();
    const others = files.filter((f) => /^planner-snapshot-.*\.json$/.test(f) && !f.endsWith('-daily.json')).sort();
    expect(daily).toHaveLength(14);
    expect(daily[0]).toBe('planner-snapshot-20250107-030000-daily.json');
    expect(others).toHaveLength(10);
    expect(others).toContain(created.id);
    expect(others[0]).toBe('planner-snapshot-20250207-120000-manual.json');
    expect(files).toContain('unrelated.txt');
    expect(((await (await get('/api/snapshots')).json()) as unknown[]).length).toBe(24);
  });
});

describe('database safety', () => {
  it('refuses a corrupt file loudly and leaves it untouched', async () => {
    const file = join(dir, 'planner.sqlite');
    const garbage = Buffer.from('this is definitely not a sqlite database\n'.repeat(200));
    writeFileSync(file, garbage);
    await expect(start()).rejects.toThrow(/planner\.sqlite.*(not a readable SQLite database|could not be opened)/s);
    expect(readFileSync(file).equals(garbage)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(['Planner.html', 'planner.sqlite']);
  });

  it('refuses a SQLite file that is not a planner database', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const file = join(dir, 'planner.sqlite');
    const other = new DatabaseSync(file);
    other.exec("CREATE TABLE recipes(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO recipes(name) VALUES ('soup')");
    other.close();
    const before = readFileSync(file);
    await expect(start()).rejects.toThrow(/not a planner database/);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(existsSync(join(dir, 'backups'))).toBe(false);
  });

  it('refuses a database written by a newer planner', async () => {
    await start();
    await commit(0, [up('tasks', task('a'))]);
    await stop();
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(dir, 'planner.sqlite'));
    db.exec("INSERT INTO schema_migrations(version, applied_at) VALUES (999, 'x')");
    db.close();
    await expect(start()).rejects.toThrow(/newer planner/);
  });

  it('does not start a second server on a port that is in use', async () => {
    const first = await start();
    const otherDir = mkdtempSync(join(tmpdir(), 'planner-server-test-'));
    try {
      await expect(createPlannerServer({ dataDir: otherDir, port: first.port, htmlPath })).rejects.toThrow(/already in use/);
    } finally {
      rmSync(otherDir, { recursive: true, force: true });
    }
  });
});
