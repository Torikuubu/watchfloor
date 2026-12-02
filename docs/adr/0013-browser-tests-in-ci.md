# 0013. Browser tests in CI

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (asked for browser tests in CI)

## Context

The web tests (`apps/web/tests`) run the page's code in Node with a stand-in for the browser
and the API. The API tests run the routes with a fake sign-in, or against PostgreSQL and
Keycloak without a page. Nothing ran the built page in a real browser against the real API:
sign-in through the identity provider, the Content-Security-Policy, the dev proxy, cookies,
live updates and file uploads were each checked only in parts, and by hand in the browser.

## Decision

**Playwright drives Chromium through the whole stack, locally and in CI.**
- `@playwright/test` 1.65.1 is added to `apps/web` as a development dependency (nothing of it
  reaches the page or the image). Tests are in `apps/web/e2e`; `pnpm --filter @watchfloor/web
  test:e2e` runs them.
- They run against what `compose.yaml` starts (PostgreSQL, Keycloak, Azurite), with the API and
  the API-mode dev server started by Playwright on their own ports (API 8788, page 5174) and
  their own database, `watchfloor_e2e`, which is reset and seeded with the sample data before
  every run. The development database and servers are never touched; the reset refuses any
  database whose name does not end in `_e2e`.
- They sign in through Keycloak with the synthetic development users in
  `infra/keycloak/watchfloor-realm.json` (development-only passwords, never real accounts); the
  realm allows the test port's callback.
- They cover what only a real browser shows: sign-in and the first administrator, the page
  loading the server's data under its CSP, an incident change kept across a reload and seen by
  a second signed-in person (live updates), an evidence file uploaded and downloaded, an
  account waiting for a role, the account–analyst link (ADR-0012) and sign-out.
- CI gains a job, **Browser tests**, that starts the compose services, installs Chromium and
  runs them. On failure it keeps Playwright's report and traces as a build artifact for 7 days;
  they hold only synthetic data.
- They are not part of `pnpm check` (they need the containers); the job runs on every push and
  pull request like the integration tests.

## Consequences

- A change that breaks sign-in, the CSP, the proxy or a whole user flow fails CI, not a
  person's first try.
- The job adds a few minutes and a Chromium download per run.
- The tests depend on the page's visible text and roles; changing a label means changing a test.

## Alternatives considered

- **Cypress.** Runs inside the browser, which makes the identity provider's separate origin
  awkward; one browser family in the free version. Rejected.
- **Only more Node tests with a stand-in browser.** Cannot see the CSP, real cookies or the
  identity provider. Rejected.
- **Selenium/WebDriver.** More set-up and slower for the same coverage. Rejected.
