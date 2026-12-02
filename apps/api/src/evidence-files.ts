/* Evidence files (ADR-0011). The bytes go to Azure Blob Storage under a name made by the server
   (never the uploaded file name); the database keeps the chain-of-custody record: file name, size,
   SHA-256, who attached it and when. A file is attached once and never replaced. Downloads are
   always plain attachments (application/octet-stream), never shown in the browser, because
   evidence can be malware; every download is audited. */
import {createHash, randomUUID} from 'node:crypto';
import type {Readable} from 'node:stream';
import {Prisma, type PrismaClient} from '@prisma/client';
import {EVIDENCE_MAX_BYTES, OPEN_STATUSES} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Principal, RequestMeta} from './auth.ts';
import type {Publish} from './commands.ts';

export class EvidenceFileError extends Error {
  constructor(readonly code: 'bad_request' | 'not_found' | 'conflict', message: string) { super(message); }
}

/* ---------- Where the bytes are kept */
export interface BlobStore {
  put(name: string, data: Buffer): Promise<void>;
  get(name: string): Promise<Readable>;
  delete(name: string): Promise<void>;
}

// Azure Blob Storage. With an account URL the app signs in with its managed identity (Azure);
// with a connection string (Azurite locally: "UseDevelopmentStorage=true") it uses that.
export async function azureBlobStore(o: {accountUrl?: string; connectionString?: string; container: string; clientId?: string}): Promise<BlobStore> {
  const {BlobServiceClient} = await import('@azure/storage-blob');
  let service;
  if (o.connectionString) service = BlobServiceClient.fromConnectionString(o.connectionString);
  else {
    const {ManagedIdentityCredential, DefaultAzureCredential} = await import('@azure/identity');
    service = new BlobServiceClient(o.accountUrl!, o.clientId ? new ManagedIdentityCredential({clientId: o.clientId}) : new DefaultAzureCredential());
  }
  const container = service.getContainerClient(o.container);
  await container.createIfNotExists(); // private: no public access level is set
  return {
    async put(name, data) {
      await container.getBlockBlobClient(name).uploadData(data, {blobHTTPHeaders: {blobContentType: 'application/octet-stream'}, conditions: {ifNoneMatch: '*'}});
    },
    async get(name) {
      const r = await container.getBlobClient(name).download();
      return r.readableStreamBody as Readable;
    },
    async delete(name) { await container.getBlobClient(name).deleteIfExists(); },
  };
}

// For tests: the same contract, kept in memory
export function memoryBlobStore() {
  const blobs = new Map<string, Buffer>();
  const store: BlobStore & {blobs: Map<string, Buffer>} = {
    blobs,
    async put(name, data) { if (blobs.has(name)) throw new Error('blob exists'); blobs.set(name, Buffer.from(data)); },
    async get(name) {
      const b = blobs.get(name); if (!b) throw new Error('no such blob');
      const {Readable} = await import('node:stream'); return Readable.from([b]);
    },
    async delete(name) { blobs.delete(name); },
  };
  return store;
}

/* ---------- Attaching and downloading */
// "71 B", "12 KB", "3.4 MB"
export const sizeText = (n: number) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
// A file name as given, kept for people (never used as a path or blob name)
export const cleanFileName = (s: string) => s.replace(/[\u0000-\u001f\u007f/\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);

export interface EvidenceFiles {
  attach(incidentId: string, evidenceId: string, fileName: string, data: Buffer, actor: Principal, meta: RequestMeta): Promise<void>;
  open(incidentId: string, evidenceId: string, actor: Principal, meta: RequestMeta): Promise<{fileName: string; size: number; sha256: string; stream: Readable}>;
  // Removes the stored bytes of these incidents' files (the rows go with the incidents)
  removeForIncidents(incidentIds: string[]): Promise<number>;
}

export function evidenceFiles(db: PrismaClient, store: BlobStore, audit: AuditLog, publish: Publish, now: () => Date = () => new Date()): EvidenceFiles {
  return {
    async attach(incidentId, evidenceId, fileName, data, actor, meta) {
      const name = cleanFileName(fileName);
      if (!name) throw new EvidenceFileError('bad_request', 'Give the file a name.');
      if (!data.length) throw new EvidenceFileError('bad_request', 'The file is empty.');
      if (data.length > EVIDENCE_MAX_BYTES) throw new EvidenceFileError('bad_request', `Files can be up to ${EVIDENCE_MAX_BYTES / 1024 / 1024} MB.`);
      const ev = await db.evidence.findUnique({where: {id: evidenceId}, include: {incident: {select: {status: true}}, file: true}});
      if (!ev || ev.incidentId !== incidentId) throw new EvidenceFileError('not_found', 'That evidence record does not exist on this incident.');
      if (!(OPEN_STATUSES as readonly string[]).includes(ev.incident.status)) throw new EvidenceFileError('bad_request', `${incidentId} is closed. Reopen it first.`);
      if (ev.file) throw new EvidenceFileError('conflict', 'This evidence record already has a file. Files are never replaced; add a new evidence record.');
      const sha256 = createHash('sha256').update(data).digest('hex');
      const blobName = `${incidentId}/${evidenceId}/${randomUUID()}`;
      // Bytes first, record second: a record never points at a file that is not there
      await store.put(blobName, data);
      const at = now();
      try {
        await db.$transaction(async tx => {
          await tx.evidenceFile.create({data: {evidenceId, blobName, fileName: name, size: data.length, sha256, uploadedBy: actor.name, uploadedById: actor.userId, uploadedAt: at}});
          await tx.timelineEntry.create({data: {incidentId, t: at, text: `File attached to evidence "${ev.name}" (${sizeText(data.length)}, SHA-256 ${sha256.slice(0, 12)}…)`, by: actor.name}});
          await tx.incident.update({where: {id: incidentId}, data: {updatedAt: at, version: {increment: 1}}});
        });
      } catch (e) {
        await store.delete(blobName).catch(() => {});
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new EvidenceFileError('conflict', 'Someone attached a file to this evidence record a moment ago.');
        throw e;
      }
      // Size and hash only: the file name may say what the evidence is about
      await audit({actorId: actor.userId, actorName: actor.name, action: 'evidence.file.attach', target: evidenceId, ...meta, details: {incident: incidentId, size: data.length, sha256}});
      const v = await db.incident.findUnique({where: {id: incidentId}, select: {version: true}});
      if (v) publish({type: 'incident.changed', id: incidentId, version: v.version});
    },

    async open(incidentId, evidenceId, actor, meta) {
      const f = await db.evidenceFile.findUnique({where: {evidenceId}, include: {evidence: {select: {incidentId: true}}}});
      if (!f || f.evidence.incidentId !== incidentId) throw new EvidenceFileError('not_found', 'There is no file on that evidence record.');
      const stream = await store.get(f.blobName);
      await audit({actorId: actor.userId, actorName: actor.name, action: 'evidence.file.download', target: evidenceId, ...meta, details: {incident: incidentId, sha256: f.sha256}});
      return {fileName: f.fileName, size: f.size, sha256: f.sha256, stream};
    },

    async removeForIncidents(incidentIds) {
      if (!incidentIds.length) return 0;
      const files = await db.evidenceFile.findMany({where: {evidence: {incidentId: {in: incidentIds}}}, select: {blobName: true}});
      for (const f of files) await store.delete(f.blobName);
      return files.length;
    },
  };
}
