/* The Fastify application: routes, sign-in, permissions, validation, errors and headers.
   Every data route declares the permission it needs (ADR-0002): no session is 401,
   a session without the permission is 403. Every response is validated against
   @watchfloor/contracts before it is sent, so a storage bug cannot leak fields. */
import Fastify, {type FastifyInstance, type FastifyReply, type FastifyRequest} from 'fastify';
import cookie from '@fastify/cookie';
import {z} from 'zod';
import {AlertId, AlertList, AlertListQuery, COMMAND_PERMISSION, CommandRequest, ConflictBody, CreateIncident, DataSourceList, ErrorBody, Health, IncidentDetail, IncidentId,
  IncidentList, IncidentListQuery, Me, RoleChange, RoleList, RoleRecord, RUN_STATES, AutomationRun, RunDecision, RunId, RunList, RunRequest,
  SignOutResult, UserChange, UserList, UserRecord, Workspace, Handover, HandoverList, SignHandover, TeamSettings, TeamTargets, TeamShifts, ChatOverview, DailyStatList, RetentionReport, Person, PersonChange, EVIDENCE_MAX_BYTES, type Permission} from '@watchfloor/contracts';
import {CommandError, type Commands} from './commands.ts';
import {AdminError, type Admin} from './users.ts';
import {RunError, type Runs} from './runs.ts';
import {HandoverError, type Handovers} from './handovers.ts';
import type {Settings} from './settings.ts';
import type {Chat} from './chat.ts';
import type {NightlyStats} from './stats.ts';
import type {DataRetention} from './retention.ts';
import type {WebPage} from './web.ts';
import {PeopleError, type People} from './people.ts';
import {EvidenceFileError, type EvidenceFiles} from './evidence-files.ts';
import {DEFAULT_LIMITS, rateLimiter, type Limit, type Limits} from './ratelimit.ts';
import type {EventBus} from './events.ts';
import {BadCursor, type DataStore} from './data.ts';
import {safeReturnTo, type Auth, type Principal, type RequestMeta} from './auth.ts';

type Code = ErrorBody['error']['code'];
const STATUS: Record<Code, number> = {bad_request: 400, unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409, rate_limited: 429, internal: 500};
const fail = (reply: FastifyReply, code: Code, message: string) => reply.code(STATUS[code]).send({error: {code, message}} satisfies ErrorBody);
// Field name and the rule that failed, never the value that was sent
const issues = (e: z.ZodError) => e.issues.map(i => {
  const field = i.path.filter(p => typeof p === 'string').join('.') || 'query';
  if (i.code === 'invalid_value') return `${field}: must be one of ${i.values.map(String).join(', ')}`;
  if (i.code === 'unrecognized_keys') return `unknown parameter${i.keys.length > 1 ? 's' : ''}: ${i.keys.length}`;
  return `${field}: ${i.message.replace(/,? received .*$/i, '')}`;
}).join('; ');

// Cookie names. __Host- means: Secure, path /, no Domain, so no other host or path can set it.
export const SESSION_COOKIE = '__Host-wf_session';
export const STATE_COOKIE = '__Host-wf_signin';

export interface AppOptions {
  store: DataStore;
  auth: Auth;
  version: string;
  appOrigin: string;      // where the web app runs (sign-in returns there; Origin check)
  commands?: Commands;    // incident writes (phase 4); without it the API is read-only
  events?: EventBus;      // live updates
  admin?: Admin;          // users and roles
  runs?: Runs;            // automation runs and approvals (ADR-0004)
  handovers?: Handovers;  // shift handovers (ADR-0006)
  settings?: Settings;    // team settings: response targets (ADR-0007)
  chat?: Chat;            // Teams/Slack delivery (ADR-0007)
  stats?: NightlyStats;   // nightly statistics (ADR-0007)
  retention?: DataRetention; // the clean-up report (ADR-0007)
  web?: WebPage;          // the built page, served at / (ADR-0008)
  hosted?: boolean;       // behind the platform's TLS ingress (ADR-0008): trust one proxy hop, send HSTS
  rateLimits?: Limits | false; // ADR-0009; false only in tests that are not about limits
  people?: People;        // seating and presence (ADR-0010)
  evidenceFiles?: EvidenceFiles; // evidence files in Blob Storage (ADR-0011)
  logLevel?: string;
}

// Request addresses as logged: no query string on sign-in paths (one-time codes, state, return addresses)
export const logUrl = (url: string) => url.startsWith('/auth/') ? url.split('?')[0]! : url;

declare module 'fastify' { interface FastifyRequest { principal: Principal | null } }

export function buildApp({store, auth, version, appOrigin, commands, events, admin, runs, handovers, settings, chat, stats, retention, web, hosted = false, rateLimits = DEFAULT_LIMITS, people, evidenceFiles, logLevel = 'info'}: AppOptions): FastifyInstance {
  const app = Fastify({
    logger: {level: logLevel, redact: {paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'], censor: '[redacted]'},
      // The sign-in callback's address carries a one-time code and state: log only the path there
      serializers: {req: req => ({method: req.method, url: logUrl(req.url), remoteAddress: req.ip})}},
    bodyLimit: 64 * 1024,
    // Hosted: the client address is the one the platform's ingress adds (one hop), not anything the client sends
    trustProxy: hosted ? (_address: string, hop: number) => hop < 1 : false,
  });
  app.register(cookie);
  app.decorateRequest('principal', null);

  // Security headers on every response (ADR-0008). The page sets its own CSP; everything else gets the strictest.
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    if (hosted) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (!reply.hasHeader('Content-Security-Policy')) reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    return payload;
  });

  // The page itself (ADR-0008). It holds no data: it signs in and loads everything from the API.
  if (web) for (const url of ['/', '/index.html']) app.get(url, async (_req, reply) =>
    reply.header('Content-Security-Policy', web.csp).type('text/html; charset=utf-8').send(web.html));

  app.setNotFoundHandler((_req, reply) => fail(reply, 'not_found', 'No such endpoint.'));
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof BadCursor) return fail(reply, 'bad_request', 'The cursor is not valid. Start again without it.');
    const status = (err as {statusCode?: number}).statusCode;
    if (status === 400) return fail(reply, 'bad_request', 'The request could not be read.');
    // Too big for the route (bodyLimit), or a body type the route does not take
    if (status === 413) return reply.code(413).send({error: {code: 'bad_request', message: `Too large: requests can be up to ${req.url.includes('/evidence/') ? `${EVIDENCE_MAX_BYTES / 1024 / 1024} MB for a file` : '64 KB'}.`}} satisfies ErrorBody);
    if (status === 415) return reply.code(415).send({error: {code: 'bad_request', message: 'That content type is not accepted here.'}} satisfies ErrorBody);
    req.log.error({err}, 'request failed');
    return fail(reply, 'internal', 'Something went wrong. It has been logged.');
  });

  const meta = (req: FastifyRequest): RequestMeta => ({ip: req.ip, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200)});
  const cookieOpts = {path: '/', httpOnly: true, secure: true} as const;

  /* Rate limits (ADR-0009). By address first, before the session is even looked up; then by
     account. 429 with Retry-After; the health check is never limited. */
  const limiter = rateLimits ? rateLimiter() : null;
  const tooMany = (req: FastifyRequest, reply: FastifyReply, key: string, limit: Limit, what: string) => {
    const v = limiter!.hit(key, limit);
    if (v.ok) return false;
    req.log.warn({limit: what}, 'rate limit reached');
    reply.header('Retry-After', String(v.retryAfterSeconds));
    fail(reply, 'rate_limited', `Too many requests. Try again in ${v.retryAfterSeconds} second${v.retryAfterSeconds === 1 ? '' : 's'}.`);
    return true;
  };
  const path = (req: FastifyRequest) => req.url.split('?')[0]!;
  if (limiter && rateLimits) app.addHook('onRequest', async (req, reply) => {
    const p = path(req);
    if (p === '/api/v1/health') return;
    const signIn = p.startsWith('/auth/');
    if (tooMany(req, reply, `${signIn ? 'signin' : 'addr'}:${req.ip}`, signIn ? rateLimits.signIn : rateLimits.perAddress, signIn ? 'sign-in' : 'address')) return reply;
  });

  // Resolve the session (if any) once per request
  app.addHook('onRequest', async req => { req.principal = await auth.principal(req.cookies[SESSION_COOKIE]); });
  if (limiter && rateLimits) app.addHook('onRequest', async (req, reply) => {
    if (!req.principal || path(req) === '/api/v1/health') return;
    const write = req.method !== 'GET' && req.method !== 'HEAD';
    if (tooMany(req, reply, `${write ? 'w' : 'r'}:${req.principal.userId}`, write ? rateLimits.writes : rateLimits.reads, write ? 'changes' : 'reads')) return reply;
  });

  // Route guards. `signedIn` alone: any session. A permission: that permission too.
  const signedIn = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.principal) return fail(reply, 'unauthorized', 'Sign in first.');
  };
  const can = (perm: Permission) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.principal) return fail(reply, 'unauthorized', 'Sign in first.');
    if (!req.principal.permissions.has(perm)) return fail(reply, 'forbidden', `Your role does not include "${perm}".`);
  };
  // Requests that change state must come from the web app's own origin (on top of SameSite=Strict)
  const sameOrigin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.headers.origin !== appOrigin) return fail(reply, 'forbidden', 'This request must come from the Watchfloor app.');
  };

  // Parse with a contract; on failure answer 400 with the reasons (field names and rules, never echoed values)
  function parse<T extends z.ZodTypeAny>(schema: T, data: unknown, reply: FastifyReply): z.infer<T> | undefined {
    const r = schema.safeParse(data);
    if (!r.success) { fail(reply, 'bad_request', issues(r.error)); return undefined; }
    return r.data;
  }

  /* ---------- Sign-in (ADR-0002). Not under /api: these are browser navigations. */
  app.get<{Querystring: {returnTo?: string}}>('/auth/login', async (req, reply) => {
    const {url, stateKey} = await auth.beginSignIn(safeReturnTo(req.query.returnTo));
    // Lax, because the provider sends the browser back to us with a top-level navigation
    reply.setCookie(STATE_COOKIE, stateKey, {...cookieOpts, sameSite: 'lax', maxAge: 600});
    return reply.redirect(url, 302);
  });

  app.get('/auth/callback', async (req, reply) => {
    const query = req.raw.url?.split('?')[1] ?? '';
    const r = await auth.completeSignIn(query, req.cookies[STATE_COOKIE], meta(req));
    reply.clearCookie(STATE_COOKIE, cookieOpts);
    if (!r.ok) return reply.redirect(`${appOrigin}/?signin=${r.reason}`, 302);
    reply.setCookie(SESSION_COOKIE, r.sessionId, {...cookieOpts, sameSite: 'strict'});
    return reply.redirect(`${appOrigin}${r.returnTo}`, 302);
  });

  // Ends the Watchfloor session, then tells the page where to go: the provider's end-session
  // address (so the identity provider forgets the sign-in too), which comes back to the app.
  app.post('/auth/logout', {preHandler: sameOrigin}, async (req, reply) => {
    await auth.signOut(req.cookies[SESSION_COOKIE], meta(req));
    reply.clearCookie(SESSION_COOKIE, cookieOpts);
    const back = `${appOrigin}/?signedout=1`;
    return SignOutResult.parse({redirect: auth.providerSignOutUrl(back) ?? back});
  });

  /* ---------- API */
  app.get('/api/v1/health', async (_req, reply) => {
    let up = false;
    try { up = await store.ping(); } catch { up = false; }
    const body = Health.parse({status: up ? 'ok' : 'degraded', database: up ? 'up' : 'down', version});
    return reply.code(up ? 200 : 503).send(body);
  });

  app.get('/api/v1/me', {preHandler: signedIn}, async req => {
    const p = req.principal!;
    return Me.parse({id: p.userId, username: p.username, name: p.name, role: p.role, permissions: [...p.permissions].sort(), analyst: p.analyst});
  });

  // Everything the web app needs to start, in one bounded response
  app.get('/api/v1/workspace', {preHandler: can('incidents.view')}, async req => Workspace.parse({...await store.workspace(req.principal!.userId), features: {evidenceFiles: !!evidenceFiles}}));

  app.get('/api/v1/data-sources', {preHandler: signedIn}, async () => DataSourceList.parse({items: await store.dataSources()}));

  app.get('/api/v1/incidents', {preHandler: can('incidents.view')}, async (req, reply) => {
    const q = parse(IncidentListQuery, req.query, reply); if (!q) return reply;
    return IncidentList.parse(await store.listIncidents(q));
  });

  app.get<{Params: {id: string}}>('/api/v1/incidents/:id', {preHandler: can('incidents.view')}, async (req, reply) => {
    const id = parse(IncidentId, req.params.id, reply); if (!id) return reply;
    const inc = await store.getIncident(id);
    if (!inc) return fail(reply, 'not_found', `${id} does not exist.`);
    return IncidentDetail.parse(inc);
  });

  app.get('/api/v1/alerts', {preHandler: can('incidents.view')}, async (req, reply) => {
    const q = parse(AlertListQuery, req.query, reply); if (!q) return reply;
    return AlertList.parse(await store.listAlerts(q));
  });

  /* ---------- Changing incidents (ADR-0003). Same origin only; the permission depends on the command. */
  if (commands) {
    const commandError = (reply: FastifyReply, e: unknown) => {
      if (!(e instanceof CommandError)) throw e;
      if (e.code === 'conflict' && e.current) return reply.code(409).send(ConflictBody.parse({error: {code: 'conflict', message: e.message}, current: e.current}));
      return fail(reply, e.code, e.message);
    };

    app.post<{Params: {id: string}}>('/api/v1/incidents/:id/commands', {preHandler: [sameOrigin, signedIn]}, async (req, reply) => {
      const id = parse(IncidentId, req.params.id, reply); if (!id) return reply;
      const body = parse(CommandRequest, req.body, reply); if (!body) return reply;
      const need = COMMAND_PERMISSION[body.command.type];
      if (!req.principal!.permissions.has(need)) return fail(reply, 'forbidden', `Your role does not include "${need}".`);
      try { return IncidentDetail.parse(await commands.run(id, body, req.principal!, meta(req))); } catch (e) { return commandError(reply, e); }
    });

    app.post('/api/v1/incidents', {preHandler: [sameOrigin, can('incidents.create')]}, async (req, reply) => {
      const body = parse(CreateIncident, req.body, reply); if (!body) return reply;
      try { return reply.code(201).send(IncidentDetail.parse(await commands.create(body, req.principal!, meta(req)))); } catch (e) { return commandError(reply, e); }
    });

    // Promote an alert to a new incident (ADR-0005). No body.
    app.post<{Params: {id: string}}>('/api/v1/alerts/:id/promote', {preHandler: [sameOrigin, can('incidents.create')]}, async (req, reply) => {
      if (!/^\d{1,10}$/.test(req.params.id)) return fail(reply, 'bad_request', 'An alert ID is a number.');
      const id = parse(AlertId, req.params.id, reply); if (id === undefined) return reply;
      try { return reply.code(201).send(IncidentDetail.parse(await commands.promote(id, req.principal!, meta(req)))); } catch (e) { return commandError(reply, e); }
    });
  }

  /* ---------- Users and roles (admin.users). Writes are same-origin only. */
  if (admin) {
    const adminError = (reply: FastifyReply, e: unknown) => {
      if (!(e instanceof AdminError)) throw e;
      return fail(reply, e.code, e.message);
    };
    const AccountId = z.string().regex(/^[\w-]{1,40}$/, 'not a valid account ID');
    const RoleId = z.string().regex(/^[\w-]{1,40}$/, 'not a valid role ID');

    app.get('/api/v1/users', {preHandler: can('admin.users')}, async () => UserList.parse({items: await admin.users()}));
    app.get('/api/v1/roles', {preHandler: can('admin.users')}, async () => RoleList.parse({items: await admin.roles()}));

    app.post<{Params: {id: string}}>('/api/v1/users/:id', {preHandler: [sameOrigin, can('admin.users')]}, async (req, reply) => {
      const id = parse(AccountId, req.params.id, reply); if (!id) return reply;
      const change = parse(UserChange, req.body, reply); if (!change) return reply;
      try { return UserRecord.parse(await admin.changeUser(id, change, req.principal!, meta(req))); } catch (e) { return adminError(reply, e); }
    });

    app.post<{Params: {id: string}}>('/api/v1/roles/:id', {preHandler: [sameOrigin, can('admin.users')]}, async (req, reply) => {
      const id = parse(RoleId, req.params.id, reply); if (!id) return reply;
      const change = parse(RoleChange, req.body, reply); if (!change) return reply;
      try { return RoleRecord.parse(await admin.changeRole(id, change, req.principal!, meta(req))); } catch (e) { return adminError(reply, e); }
    });
  }

  /* ---------- Automation runs and two-person approval (ADR-0004). Writes are same-origin only. */
  if (runs) {
    const runError = (reply: FastifyReply, e: unknown) => {
      if (!(e instanceof RunError)) throw e;
      return fail(reply, e.code, e.message);
    };
    const RunsQuery = z.object({state: z.enum(RUN_STATES).optional()}).strict();

    app.get('/api/v1/runs', {preHandler: can('incidents.view')}, async (req, reply) => {
      const q = parse(RunsQuery, req.query, reply); if (!q) return reply;
      return RunList.parse({items: await runs.list(req.principal!.userId, q)});
    });

    app.post<{Params: {id: string}}>('/api/v1/incidents/:id/runs', {preHandler: [sameOrigin, can('incidents.update')]}, async (req, reply) => {
      const id = parse(IncidentId, req.params.id, reply); if (!id) return reply;
      const body = parse(RunRequest, req.body, reply); if (!body) return reply;
      try { return reply.code(201).send(AutomationRun.parse(await runs.request(id, body.action, req.principal!, meta(req)))); } catch (e) { return runError(reply, e); }
    });

    app.post<{Params: {id: string}}>('/api/v1/runs/:id/decision', {preHandler: [sameOrigin, can('automation.approve')]}, async (req, reply) => {
      const id = parse(RunId, req.params.id, reply); if (!id) return reply;
      const body = parse(RunDecision, req.body, reply); if (!body) return reply;
      try { return AutomationRun.parse(await runs.decide(id, body.approve, req.principal!, meta(req))); } catch (e) { return runError(reply, e); }
    });
  }

  /* ---------- Shift handovers (ADR-0006). Signing is same-origin only; signed handovers never change. */
  if (handovers) {
    app.get('/api/v1/handovers', {preHandler: can('incidents.view')}, async () => HandoverList.parse({items: await handovers.list()}));

    app.post('/api/v1/handovers', {preHandler: [sameOrigin, can('handover.write')]}, async (req, reply) => {
      const body = parse(SignHandover, req.body, reply); if (!body) return reply;
      try { return reply.code(201).send(Handover.parse(await handovers.sign(body, req.principal!, meta(req)))); }
      catch (e) { if (e instanceof HandoverError) return fail(reply, e.code, e.message); throw e; }
    });
  }

  /* ---------- Team settings (ADR-0007): everyone signed in reads them; settings.sla changes the targets */
  if (settings) {
    app.get('/api/v1/settings', {preHandler: signedIn}, async () => TeamSettings.parse(await settings.get()));
    app.post('/api/v1/settings/targets', {preHandler: [sameOrigin, can('settings.sla')]}, async (req, reply) => {
      const body = parse(TeamTargets, req.body, reply); if (!body) return reply;
      return TeamSettings.parse(await settings.setTargets(body, req.principal!, meta(req)));
    });
    app.post('/api/v1/settings/shifts', {preHandler: [sameOrigin, can('settings.sla')]}, async (req, reply) => {
      const body = parse(TeamShifts, req.body, reply); if (!body) return reply;
      return TeamSettings.parse(await settings.setShifts(body, req.principal!, meta(req)));
    });
  }

  /* ---------- Seating and presence (ADR-0010). floor.manage, or (ADR-0012) an analyst setting their own
     presence through the account linked to them; same origin. */
  // floor.manage, or the analyst linked to the signed-in account acting on themselves
  const floorOrSelf = async (req: FastifyRequest<{Params: {id: string}}>, reply: FastifyReply) => {
    const p = req.principal;
    if (!p) return fail(reply, 'unauthorized', 'Sign in first.');
    if (!p.permissions.has('floor.manage') && p.analyst?.id !== req.params.id) return fail(reply, 'forbidden', 'You can only change your own presence.');
  };
  if (people) app.get('/api/v1/people', {preHandler: can('incidents.view')}, async () => ({items: z.array(Person).parse(await people.list())}));
  if (people) app.post<{Params: {id: string}}>('/api/v1/people/:id', {preHandler: [sameOrigin, floorOrSelf]}, async (req, reply) => {
    if (!/^[\w-]{1,40}$/.test(req.params.id)) return fail(reply, 'bad_request', 'Not a valid person ID.');
    const body = parse(PersonChange, req.body, reply); if (!body) return reply;
    // Seating is the shift lead's: only presence is one's own
    if (body.desk !== undefined && !req.principal!.permissions.has('floor.manage')) return fail(reply, 'forbidden', 'Only a shift lead can change desks.');
    try { return {items: z.array(Person).parse(await people.change(req.params.id, body, req.principal!, meta(req)))}; }
    catch (e) { if (e instanceof PeopleError) return fail(reply, e.code, e.message); throw e; }
  });

  /* ---------- Evidence files (ADR-0011). Upload: the raw bytes, the file name in X-File-Name (URI-encoded).
     Download: always an attachment of type application/octet-stream, never shown in the browser. */
  if (evidenceFiles) app.register(async scope => {
    // Only this route takes a body bigger than 64 KB, and only as raw bytes
    scope.addContentTypeParser('application/octet-stream', {parseAs: 'buffer', bodyLimit: EVIDENCE_MAX_BYTES}, (_req, body, done) => done(null, body));
    const ids = (req: FastifyRequest<{Params: {id: string; evidenceId: string}}>, reply: FastifyReply) => {
      const id = parse(IncidentId, req.params.id, reply); if (!id) return null;
      if (!/^[\w-]{1,60}$/.test(req.params.evidenceId)) { fail(reply, 'bad_request', 'Not a valid evidence ID.'); return null; }
      return {id, evidenceId: req.params.evidenceId};
    };
    const evidenceError = (reply: FastifyReply, e: unknown) => { if (e instanceof EvidenceFileError) return fail(reply, e.code, e.message); throw e; };
    const url = '/api/v1/incidents/:id/evidence/:evidenceId/file';

    scope.post<{Params: {id: string; evidenceId: string}}>(url, {preHandler: [sameOrigin, can('incidents.update')], bodyLimit: EVIDENCE_MAX_BYTES}, async (req, reply) => {
      const at = ids(req, reply); if (!at) return reply;
      if (!Buffer.isBuffer(req.body)) return fail(reply, 'bad_request', 'Send the file as application/octet-stream.');
      let name = '';
      try { name = decodeURIComponent(String(req.headers['x-file-name'] ?? '')); } catch { return fail(reply, 'bad_request', 'The file name could not be read.'); }
      try { await evidenceFiles.attach(at.id, at.evidenceId, name, req.body, req.principal!, meta(req)); }
      catch (e) { return evidenceError(reply, e); }
      return reply.code(201).send(IncidentDetail.parse(await store.getIncident(at.id)));
    });

    scope.get<{Params: {id: string; evidenceId: string}}>(url, {preHandler: can('incidents.view')}, async (req, reply) => {
      const at = ids(req, reply); if (!at) return reply;
      let f;
      try { f = await evidenceFiles.open(at.id, at.evidenceId, req.principal!, meta(req)); } catch (e) { return evidenceError(reply, e); }
      // The plain-ASCII name for old browsers: no quotes or backslashes that could end the header value
      const ascii = f.fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
      return reply.header('Content-Type', 'application/octet-stream')
        .header('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`)
        .header('Content-Length', String(f.size)).header('X-Evidence-SHA256', f.sha256)
        .header('Content-Security-Policy', "default-src 'none'; sandbox").send(f.stream);
    });
  });

  /* ---------- Nightly statistics and the clean-up report (ADR-0007, part 2) */
  if (stats) app.get('/api/v1/stats/daily', {preHandler: can('analytics.view')}, async () => DailyStatList.parse(await stats.list()));
  if (retention) app.get('/api/v1/retention', {preHandler: can('admin.users')}, async () => RetentionReport.parse(await retention.report()));

  /* ---------- Teams/Slack delivery (ADR-0007): channels without their addresses, the delivery log, a test message */
  if (chat) {
    app.get('/api/v1/chat', {preHandler: can('settings.integrations')}, async () => ChatOverview.parse(await chat.overview()));
    app.post('/api/v1/chat/test', {preHandler: [sameOrigin, can('settings.integrations')]}, async (req, reply) => {
      await chat.notify('test', 'Test message from Watchfloor', `Sent by ${req.principal!.name} to check that this channel works.`);
      return reply.code(202).send(ChatOverview.parse(await chat.overview()));
    });
  }

  /* ---------- Live updates: server-sent events with IDs and versions only */
  if (events) {
    app.get('/api/v1/events', {preHandler: can('incidents.view')}, (req, reply) => {
      const sid = req.cookies[SESSION_COOKIE];
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive',
        'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no'});
      const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
      send({type: 'hello', at: new Date().toISOString()});
      const unsubscribe = events.subscribe(send);
      // Re-check the session every 30 seconds without counting it as activity; end the stream when it is gone
      const timer = setInterval(async () => {
        try {
          if (!(await auth.principal(sid, {touch: false}))) { stop(); res.end(); return; }
          res.write(': still here\n\n');
        } catch { stop(); res.end(); }
      }, 30_000);
      const stop = () => { clearInterval(timer); unsubscribe(); };
      req.raw.on('close', stop);
    });
  }

  return app;
}

// Which permission each data route needs; tests check every route against every role
export const ROUTE_PERMISSIONS: Record<string, Permission | 'signedIn' | 'public'> = {
  'GET /api/v1/health': 'public',
  'GET /api/v1/me': 'signedIn',
  'GET /api/v1/data-sources': 'signedIn',
  'GET /api/v1/workspace': 'incidents.view',
  'GET /api/v1/incidents': 'incidents.view',
  'GET /api/v1/incidents/INC-4121': 'incidents.view',
  'GET /api/v1/alerts': 'incidents.view',
};
