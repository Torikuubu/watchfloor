/* Evidence files (ADR-0011) against real PostgreSQL, with the bytes in memory, and one round
   trip through the Azure Storage emulator (Azurite) to prove the Blob Storage adapter.
   Sign-in is faked (fake-auth.ts): the cookie names a role. */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {GenericContainer, type StartedTestContainer} from 'testcontainers';
import {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {EVIDENCE_MAX_BYTES} from '@watchfloor/contracts';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import {auditLog, verifyAuditChain} from '../src/audit.ts';
import type {ChangeEvent} from '../src/commands.ts';
import {PrismaStore} from '../src/db.ts';
import {azureBlobStore, cleanFileName, evidenceFiles, memoryBlobStore} from '../src/evidence-files.ts';
import {dataRetention} from '../src/retention.ts';
import {seed} from '../prisma/seed.ts';
import {fakeAuth} from './fake-auth.ts';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:5173';
let pg: StartedPostgreSqlContainer, db: PrismaClient, app: FastifyInstance;
const blobs = memoryBlobStore(), events: ChangeEvent[] = [];
let incId = '', evId = '';

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16.9-alpine').start();
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    {cwd: API_DIR, env: {...process.env, DATABASE_URL: pg.getConnectionUri()}, stdio: 'pipe', shell: process.platform === 'win32'});
  db = new PrismaClient({datasources: {db: {url: pg.getConnectionUri()}}});
  await seed(db);
  app = buildApp({store: new PrismaStore(db), auth: fakeAuth(), evidenceFiles: evidenceFiles(db, blobs, auditLog(db), e => { events.push(e); }),
    version: 'it', appOrigin: ORIGIN, logLevel: 'silent'});
  const inc = await db.incident.findFirstOrThrow({where: {status: {in: ['triage', 'in_progress']}}});
  incId = inc.id;
  evId = (await db.evidence.create({data: {id: `${incId}-ev-test`, incidentId: incId, name: 'Proxy log export', kind: 'Log export', by: 'Test', t: new Date()}})).id;
}, 300_000);
afterAll(async () => { await app?.close(); await db?.$disconnect(); await pg?.stop(); });

const upload = (ev: string, data: Buffer, name = 'proxy log (export).txt', role = 'l2', inc = incId) =>
  app.inject({method: 'POST', url: `/api/v1/incidents/${inc}/evidence/${ev}/file`, cookies: {[SESSION_COOKIE]: role},
    headers: {origin: ORIGIN, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name)}, payload: data});
const download = (ev: string, role = 'viewer') => app.inject({url: `/api/v1/incidents/${incId}/evidence/${ev}/file`, cookies: {[SESSION_COOKIE]: role}});
const sample = Buffer.from('2026-12-02T10:00:00Z GET https://example.test/payload.exe 200\n');

describe('attaching a file', () => {
  it('stores the bytes under a server-made name and the record with size, SHA-256 and who', async () => {
    const r = await upload(evId, sample);
    expect(r.statusCode).toBe(201);
    const ev = r.json().evidence.find((e: {id: string}) => e.id === evId);
    expect(ev.file).toMatchObject({name: 'proxy log (export).txt', size: sample.length, sha256: createHash('sha256').update(sample).digest('hex'), uploadedBy: 'SOC analyst (L2)'});
    const row = await db.evidenceFile.findUniqueOrThrow({where: {evidenceId: evId}});
    expect(row.blobName.startsWith(`${incId}/${evId}/`)).toBe(true);
    expect(row.blobName).not.toContain('proxy');
    expect(blobs.blobs.get(row.blobName)).toEqual(sample);
    expect(r.json().timeline.at(-1).text).toMatch(new RegExp(`^File attached to evidence "Proxy log export" \\(${sample.length} B, SHA-256 [a-f0-9]{12}…\\)$`));
    expect(events).toContainEqual({type: 'incident.changed', id: incId, version: r.json().version});
  });
  it('a file is never replaced', async () => {
    const r = await upload(evId, Buffer.from('other'));
    expect(r.statusCode).toBe(409);
    expect(r.json().error.message).toMatch(/never replaced/);
  });
  it('refuses empty files, files over the limit, no name, unknown records and closed incidents', async () => {
    const ev2 = (await db.evidence.create({data: {id: `${incId}-ev-2`, incidentId: incId, name: 'Screenshot', kind: 'Screenshot', by: 'Test', t: new Date()}})).id;
    expect((await upload(ev2, Buffer.alloc(0))).statusCode).toBe(400);
    expect((await upload(ev2, Buffer.alloc(EVIDENCE_MAX_BYTES + 1))).statusCode).toBe(413);
    expect((await upload(ev2, sample, '   ')).statusCode).toBe(400);
    expect((await upload('nope', sample)).statusCode).toBe(404);
    expect((await upload('bad id!', sample)).statusCode).toBe(400);
    const closed = await db.incident.findFirstOrThrow({where: {status: 'resolved'}});
    const evc = (await db.evidence.create({data: {id: `${closed.id}-ev-c`, incidentId: closed.id, name: 'x', kind: 'Other', by: 'Test', t: new Date()}})).id;
    expect((await upload(evc, sample, 'a.txt', 'l2', closed.id)).json().error.message).toMatch(/closed/);
  });
  it('needs incidents.update, the same origin, and is audited without the file name', async () => {
    const ev3 = (await db.evidence.create({data: {id: `${incId}-ev-3`, incidentId: incId, name: 'Mail', kind: 'Email', by: 'Test', t: new Date()}})).id;
    expect((await upload(ev3, sample, 'a.eml', 'viewer')).statusCode).toBe(403);
    expect((await app.inject({method: 'POST', url: `/api/v1/incidents/${incId}/evidence/${ev3}/file`, cookies: {[SESSION_COOKIE]: 'l2'},
      headers: {origin: 'https://evil.test', 'content-type': 'application/octet-stream', 'x-file-name': 'a'}, payload: sample})).statusCode).toBe(403);
    const a = await db.auditEvent.findFirstOrThrow({where: {action: 'evidence.file.attach'}});
    expect(a.details).toMatchObject({incident: incId, size: sample.length});
    expect(JSON.stringify(a.details)).not.toMatch(/proxy|export/);
  });
  it('file names are cleaned for display, never trusted as paths', () => {
    expect(cleanFileName('..\\..\\etc/passwd\u0000  x')).toBe('....etcpasswd x');
  });
});

describe('downloading', () => {
  it('is always a plain attachment, never shown in the browser, with the hash; audited', async () => {
    const r = await download(evId);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/octet-stream');
    expect(r.headers['content-disposition']).toBe(`attachment; filename="proxy log (export).txt"; filename*=UTF-8''proxy%20log%20%28export%29.txt`);
    expect(r.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-evidence-sha256']).toBe(createHash('sha256').update(sample).digest('hex'));
    expect(r.rawPayload).toEqual(sample);
    expect(await db.auditEvent.count({where: {action: 'evidence.file.download', target: evId}})).toBe(1);
  });
  it('a name that would break the header is made safe', async () => {
    const ev4 = (await db.evidence.create({data: {id: `${incId}-ev-4`, incidentId: incId, name: 'x', kind: 'Other', by: 'Test', t: new Date()}})).id;
    await upload(ev4, sample, 'évidence "1".txt');
    expect((await download(ev4)).headers['content-disposition']).toBe(`attachment; filename="_vidence _1_.txt"; filename*=UTF-8''%C3%A9vidence%20%221%22.txt`);
  });
  it('needs incidents.view; a record without a file is 404', async () => {
    expect((await download(evId, 'norole')).statusCode).toBe(403);
    expect((await download(`${incId}-ev-3`)).statusCode).toBe(404);
  });
});

describe('clean-up', () => {
  it('deleting old closed incidents deletes their files too', async () => {
    const t = new Date(Date.now() - 500 * 24 * 3600_000);
    await db.incident.create({data: {id: 'INC-8900001', title: 'old', severity: 'low', priority: 'P4', status: 'resolved', host: 'h', ip: '', tactic: '', description: '',
      source: 'sample', createdAt: t, updatedAt: t, resolvedAt: t, users: [], systems: [], completedSteps: []}});
    await db.evidence.create({data: {id: 'old-ev', incidentId: 'INC-8900001', name: 'old', kind: 'Other', by: 'Test', t}});
    await blobs.put('INC-8900001/old-ev/x', Buffer.from('old'));
    await db.evidenceFile.create({data: {evidenceId: 'old-ev', blobName: 'INC-8900001/old-ev/x', fileName: 'old.txt', size: 3, sha256: 'a'.repeat(64), uploadedBy: 'T', uploadedAt: t}});
    const files = evidenceFiles(db, blobs, auditLog(db), () => {});
    await dataRetention(db, auditLog(db), {closedIncidents: 365}, files.removeForIncidents).run();
    expect(blobs.blobs.has('INC-8900001/old-ev/x')).toBe(false);
    expect(await db.evidenceFile.count({where: {evidenceId: 'old-ev'}})).toBe(0);
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
  });
});

describe('Azure Blob Storage (the Azurite emulator)', () => {
  let azurite: StartedTestContainer | null = null;
  afterAll(async () => { await azurite?.stop(); });
  it('stores, reads back and deletes a blob; a name cannot be written twice', async () => {
    azurite = await new GenericContainer('mcr.microsoft.com/azure-storage/azurite:3.37.0')
      .withCommand(['azurite-blob', '--blobHost', '0.0.0.0', '--blobPort', '10000', '--skipApiVersionCheck', '--inMemoryPersistence'])
      .withExposedPorts(10000).start();
    const port = azurite.getMappedPort(10000), host = azurite.getHost();
    // The emulator's well-known development account (public, documented by Microsoft)
    const store = await azureBlobStore({container: 'evidence-test', connectionString:
      `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=${['Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq', 'K1SZFPTOtr', 'KBHBeksoGMGw=='].join('/')};BlobEndpoint=http://${host}:${port}/devstoreaccount1;`});
    await store.put('INC-1/ev/1', sample);
    const chunks: Buffer[] = [];
    for await (const c of await store.get('INC-1/ev/1')) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks)).toEqual(sample);
    await expect(store.put('INC-1/ev/1', Buffer.from('again'))).rejects.toThrow();
    await store.delete('INC-1/ev/1');
    await expect(store.get('INC-1/ev/1')).rejects.toThrow();
  }, 180_000);
});
