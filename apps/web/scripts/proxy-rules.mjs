// Which requests the API-mode dev server (scripts/dev.mjs) forwards to the API.
// Reads always pass; these are the only writes. When the API gains a write endpoint,
// add it here and to tests/proxy-rules.test.mjs.
export const PROXIED = /^\/(api|auth)\//;
// Sign-out, creating an incident, commands or a run request on one incident,
// a decision on one run, promoting one alert, signing a handover, the team's response targets,
// a Teams/Slack test message, and changing one account or role
export const WRITES = /^\/(auth\/logout|api\/v1\/handovers|api\/v1\/settings\/(targets|shifts)|api\/v1\/chat\/test|api\/v1\/incidents(\/INC-\d{1,8}\/(commands|runs|evidence\/[\w-]{1,60}\/file))?|api\/v1\/runs\/RUN-\d{1,8}\/decision|api\/v1\/alerts\/\d{1,10}\/promote|api\/v1\/(users|roles|people)\/[\w-]{1,40})$/;
export const forwards = (method, url) => ['GET', 'HEAD'].includes(method) || (method === 'POST' && WRITES.test(url || ''));
// The request headers passed on to the API; nothing else (no forwarded-for, no authorization).
// x-file-name carries an evidence file's name (ADR-0011).
export const FORWARD_HEADERS = ['accept', 'cookie', 'origin', 'user-agent', 'content-type', 'content-length', 'x-file-name'];
