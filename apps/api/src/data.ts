/* What the routes need from storage. The Prisma implementation is in db.ts;
   tests use an in-memory one, so route behaviour is tested without a database. */
import type {AlertList, AlertListQuery, DataSource, IncidentDetail, IncidentList, IncidentListQuery, Workspace} from '@watchfloor/contracts';

export interface DataStore {
  ping(): Promise<boolean>;
  listIncidents(q: IncidentListQuery): Promise<IncidentList>;
  getIncident(id: string): Promise<IncidentDetail | null>;
  listAlerts(q: AlertListQuery): Promise<AlertList>;
  dataSources(): Promise<DataSource[]>;
  workspace(viewerId?: string | null): Promise<Workspace>;
}

/* Cursors are opaque to clients: base64url of "<sort key>|<id>". Anything that does not
   decode to that shape is rejected as a bad request rather than ignored. */
export class BadCursor extends Error {}
export const encodeCursor = (key: string, id: string | number) => Buffer.from(`${key}|${id}`, 'utf8').toString('base64url');
export function decodeCursor(c: string): {key: string; id: string} {
  const s = Buffer.from(c, 'base64url').toString('utf8');
  const at = s.lastIndexOf('|');
  if (at <= 0 || at === s.length - 1 || s.length > 120) throw new BadCursor('Invalid cursor');
  return {key: s.slice(0, at), id: s.slice(at + 1)};
}
