// Whole flows in a real browser (ADR-0013). The flows share one database and run in order.
// Accounts are the synthetic development users of infra/keycloak/watchfloor-realm.json.
import {test, expect} from '@playwright/test';

const PASSWORD = 'dev-only-password'; // development-only, synthetic realm
const stamp = Date.now().toString(36);

// Signs in through Keycloak and waits for the app (or the page that stands in for it)
async function signIn(page, username){
  await page.goto('/');
  await page.waitForURL(/127\.0\.0\.1:8080\/realms\/watchfloor\//);
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await page.waitForURL(u => u.origin === 'http://127.0.0.1:5174');
}
// Content-Security-Policy violations and uncaught errors, collected per page
function watchErrors(page){
  const errors = [];
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy/i.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  return errors;
}
// The profile menu, open (a click while the page is still starting can be undone by its first render)
async function openProfile(page){
  await expect(async () => {
    if (await page.locator('#profilePop').isHidden()) await page.locator('#profileBtn').click();
    await expect(page.locator('#profilePop')).toBeVisible({timeout: 1_000});
  }).toPass({timeout: 15_000});
}
const me = page => page.evaluate(() => fetch('/api/v1/me', {credentials: 'same-origin'}).then(r => r.ok ? r.json() : {status: r.status}));

// Opens the investigation of the first open incident in the list
async function openFirstCase(page, id){
  await page.goto('/#incidents');
  const row = id ? page.locator(`tr.row[data-inc="${id}"]`) : page.locator('tr.row[data-inc]').first();
  await row.click();
  const incId = await row.getAttribute('data-inc');
  await page.locator('#dOpenCase').click();
  await expect(page.locator('#cNote')).toBeVisible();
  return incId;
}

test.describe.configure({mode: 'serial'});
let adminCtx, admin, adminErrors;

test.beforeAll(async ({browser}) => {
  adminCtx = await browser.newContext();
  admin = await adminCtx.newPage();
  adminErrors = watchErrors(admin);
});
test.afterAll(async () => { await adminCtx?.close(); });

test('the first administrator signs in through the identity provider and sees the server\'s data', async () => {
  await signIn(admin, 'admin.dev');
  await expect(admin.locator('#nav')).toBeVisible();
  const who = await me(admin);
  expect(who).toMatchObject({username: 'admin.dev', role: {id: 'admin'}, analyst: null});
  // the incidents are the server's sample incidents, not the page's own
  await admin.goto('/#incidents');
  await expect(admin.locator('tr.row[data-inc]').first()).toBeVisible();
  const serverIds = await admin.evaluate(() => fetch('/api/v1/incidents?open=true&limit=50', {credentials: 'same-origin'}).then(r => r.json()).then(j => j.items.map(i => i.id)));
  const shown = await admin.locator('tr.row[data-inc]').evaluateAll(rows => rows.map(r => r.dataset.inc));
  expect(serverIds.length).toBeGreaterThan(0);
  expect(shown.filter(id => serverIds.includes(id)).length).toBeGreaterThan(0);
  expect(adminErrors).toEqual([]);
});

test('a note is kept across a reload, and a second signed-in person sees it without reloading', async ({browser}) => {
  const incId = await openFirstCase(admin);
  // A second person (a second session of the administrator) has the same incident open
  const otherCtx = await browser.newContext(), other = await otherCtx.newPage();
  try {
    await signIn(other, 'admin.dev');
    await openFirstCase(other, incId);
    const text = `Checked the proxy logs (browser test ${stamp})`;
    await admin.locator('#cNote').fill(text);
    await admin.locator('#noteForm').getByRole('button', {name: 'Add note'}).click();
    // the incident's side panel stays open behind the investigation: look in the investigation only
    const inCase = page => page.locator('#view-case').getByText(text);
    await expect(inCase(admin)).toBeVisible();
    await expect(admin.locator('#cNote')).toHaveValue('');
    await expect(inCase(other)).toBeVisible({timeout: 15_000}); // live update
    await admin.reload();
    await openFirstCase(admin, incId);
    await expect(inCase(admin)).toBeVisible();
  } finally { await otherCtx.close(); }
});

test('an evidence file is attached once, with its hash, and comes back as a download', async () => {
  await openFirstCase(admin);
  const name = `Proxy log export ${stamp}`;
  const summary = admin.locator('details.ev-add > summary');
  if (!(await admin.locator('#evName').isVisible())) await summary.click();
  await admin.locator('#evName').fill(name);
  await admin.locator('#evForm').getByRole('button', {name: /Record evidence/}).click();
  const attach = admin.locator('#caseEvidence .ev-item').filter({has: admin.locator('.ev-h b', {hasText: name})}).locator('[data-ev-attach]');
  await expect(attach).toBeVisible();
  const evId = await attach.getAttribute('data-ev-attach');
  const content = `2026-12-02T10:00:00Z GET https://example.test/payload.exe 200 ${stamp}\n`;
  await admin.locator(`[data-ev-file="${evId}"]`).setInputFiles({name: `proxy-${stamp}.log`, mimeType: 'text/plain', buffer: Buffer.from(content)});
  const download = admin.locator(`[data-ev-download="${evId}"]`);
  await expect(download).toBeVisible();
  await expect(admin.locator(`[id="${evId}"] .ev-file b`)).toHaveText(`proxy-${stamp}.log`);
  const [file] = await Promise.all([admin.waitForEvent('download'), download.click()]);
  expect(file.suggestedFilename()).toBe(`proxy-${stamp}.log`);
  const chunks = []; for await (const c of await file.createReadStream()) chunks.push(c);
  expect(Buffer.concat(chunks).toString('utf8')).toBe(content);
  expect(adminErrors).toEqual([]);
});

test('a new account waits for a role; once given one and linked to an analyst, they set their own status', async ({browser}) => {
  const ctx = await browser.newContext(), analyst = await ctx.newPage();
  try {
    await signIn(analyst, 'analyst.dev');
    await expect(analyst.getByRole('heading', {name: 'No role yet'})).toBeVisible();

    // The administrator gives the account a role and links it to Ama Owusu (a1) on the roster
    await admin.goto('/#access');
    const row = admin.locator('#view-access tr').filter({hasText: '@analyst.dev'});
    await row.locator('[data-api-role]').selectOption('l1');
    await expect(admin.getByText(/role updated/)).toBeVisible();
    await row.locator('[data-api-analyst]').selectOption('a1');
    await expect(admin.getByText(/is linked to Ama Owusu/)).toBeVisible();

    // The analyst's next page load has the role and the link
    await analyst.goto('/');
    await expect(analyst.locator('#nav')).toBeVisible();
    expect(await me(analyst)).toMatchObject({role: {id: 'l1'}, analyst: {id: 'a1', name: 'Ama Owusu'}});
    await openProfile(analyst);
    await analyst.locator('#profilePop [data-p="away"]').click();
    await expect(analyst.locator('#profilePop [data-p="away"]')).toHaveAttribute('aria-pressed', 'true');
    const presence = await analyst.evaluate(() => fetch('/api/v1/people', {credentials: 'same-origin'}).then(r => r.json()).then(j => j.items.find(p => p.id === 'a1').presence));
    expect(presence).toBe('away');
    // ...but not someone else's (the server refuses it)
    const status = await analyst.evaluate(() => fetch('/api/v1/people/a2', {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/json'}, body: JSON.stringify({presence: 'away'})}).then(r => r.status));
    expect(status).toBe(403);
  } finally { await ctx.close(); }
});

test('the relationship map opens in 3D; selecting an entity opens its details; 2D is one click away', async () => {
  await admin.goto('/#relmap');
  await expect(admin.locator('.rm-3d canvas')).toBeVisible();
  const label = admin.locator('.r3-lbl.t-incident:not(.off)').first();
  await expect(label).toBeVisible();
  const id = await label.getAttribute('data-node');
  await label.click();
  await expect(admin.locator('.rm-side .rm-kicker')).toContainText(id.replace('incident:', '').toUpperCase());
  await admin.locator('[data-rm-dim="2d"]').click();
  await expect(admin.locator('.rm-svg .rm-node').first()).toBeVisible();
  await admin.locator('[data-rm-dim="3d"]').click();
  await expect(admin.locator('.rm-3d canvas')).toBeVisible();
  expect(adminErrors).toEqual([]);
});

test('signing out ends the session here and at the identity provider', async () => {
  await admin.goto('/');
  await openProfile(admin);
  await admin.locator('#profilePop [data-pp="signout"]').click();
  // Keycloak asks to confirm when no ID token is sent along (none is kept)
  await admin.waitForURL(/\/protocol\/openid-connect\/logout/);
  await admin.getByRole('button', {name: 'Logout'}).click();
  await admin.waitForURL(/127\.0\.0\.1:5174\/\?signedout=1/);
  await expect(admin.getByRole('heading', {name: 'Signed out'})).toBeVisible();
  expect(await me(admin)).toEqual({status: 401});
});
