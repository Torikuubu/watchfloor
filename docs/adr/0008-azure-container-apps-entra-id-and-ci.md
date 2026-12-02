# 0008. Hosting on Azure Container Apps, sign-in with Entra ID, CI on GitHub Actions

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (chose Azure Container Apps, Microsoft Entra ID and GitHub
  Actions when starting phase 6)

## Context

Phase 6 puts Watchfloor online for real people. Until now the API refused to listen
anywhere but this computer, the page was served by a development server, nothing ran
the checks automatically, and the browser page had no Content-Security-Policy.

## Decision

**Hosting: Azure Container Apps**, with one staging and one production environment.
- One container image (`Dockerfile`) serves the page, the API and the background jobs, so
  page, API and sign-in share one origin (the session cookie is `__Host-` and same-site,
  and writes must come from that origin). It runs as an unprivileged user on port 8080.
  Database migrations run as a separate one-off step with the same image
  (`prisma migrate deploy`), never at start-up.
- Azure Database for PostgreSQL (Flexible Server) with automated backups; Azure Key Vault
  for every secret (`DATABASE_URL`, `OIDC_CLIENT_SECRET`, `CHAT_WEBHOOKS`), given to the
  container app through its managed identity; logs to Log Analytics. TLS ends at the
  Container Apps ingress.
- **`DEPLOYMENT=hosted`** lets the API listen on every address, and then requires https
  for `APP_ORIGIN` and the identity provider, and the sign-in callback on `APP_ORIGIN`.
  It trusts exactly one proxy hop (the ingress) for the client address and sends HSTS.
  `DEPLOYMENT=local` (the default) keeps the API on this computer, as before.

**Sign-in: Microsoft Entra ID** through the existing OpenID Connect code, which needs no
change: the issuer is `https://login.microsoftonline.com/<tenant-id>/v2.0`, people are
matched by issuer and subject, and the username is `preferred_username`. Roles stay in
Watchfloor's database, assigned by administrators; the first administrator is the
`BOOTSTRAP_ADMIN_USERNAME` (a user principal name) and only while no active administrator
exists. Keycloak stays for local development and the integration tests.

**Content-Security-Policy without `'unsafe-inline'` for scripts.** The built page is one
file with one inline script and one inline stylesheet; both are allowed by their SHA-256
hash, computed from the page when it is served. The two CDN scripts keep their Subresource
Integrity hashes. The only inline allowance is `style-src-attr 'unsafe-inline'` for the
page's `style=""` attributes, which cannot run code. Everything else is `'none'` or
`'self'`, framing is refused, and every API answer carries `default-src 'none'`. The
API-mode dev server sends the same policy, so development runs under it too.

**CI: GitHub Actions** on every push to `main` and every pull request, with actions pinned
to commit SHAs: the checks and unit tests, the integration tests (PostgreSQL and Keycloak
in containers), a dependency audit that fails on high or critical findings, a secret scan
of the whole history (gitleaks), and an image build that must refuse an insecure hosted
configuration.

## Part 2 (added 2026-12-02): built, not yet deployed

- **Azure resources as code** (`infra/azure/main.bicep`, one parameter file per environment):
  Log Analytics, a user-assigned managed identity (pulls images, reads secrets), Key Vault
  (RBAC, purge protection), a container registry, PostgreSQL Flexible Server (automatic backups:
  7 days in staging; 35 days, geo-redundant and zone-redundant in production), the Container Apps
  environment, the app (one replica, health probes) and a migration job. Secrets reach the app
  only as Key Vault references. Deployed in two steps, so the secrets and the first image exist
  before the app. CI compiles the templates on every push.
- **Deployment pipeline** (`.github/workflows/deploy.yml`), switched off until the repository
  variable `AZURE_CLIENT_ID` is set: staging after CI passes on `main`; production by hand,
  copying the image tested in staging; signs in to Azure with a federated credential (no stored
  password); each rollout migrates first and checks health and the CSP afterwards.
- **The audit log leaves the database**: every event is written, after it is stored, as one JSON
  line to the app's output, which Container Apps keeps in Log Analytics (2 years in production),
  out of reach of database administrators. `audit:compare` finds any event changed or deleted in
  the database, even if the chain was rebuilt (tested).
- **Restore check**: `db:verify` confirms every migration is applied and the audit chain
  verifies after a restore; CI restores a dump into an empty database and compares (tested). The
  restore of an Azure backup itself is a manual step in `infra/azure/README.md`.

**Monitoring** (added the same day): an availability test of the health check from three
locations (with the TLS certificate), and alerts on many server errors, failing background jobs,
failing Teams/Slack deliveries and floods refused by the rate limits, emailed to `alertEmails`.
The job runner logs every failure as one JSON line so the alerts can count them.

Still open: private networking for the
database, more than one replica (live updates are in-process), and the security review.

**Slimmer image** (added the same day): the server is bundled into one file at build time
(esbuild), so the app image holds only that file, the Prisma client with its query engine and
the page; npm and corepack are removed from it. It went from about 690 MB to about 410 MB, most
of which is the Node.js base image. Migrations run from a second image (Dockerfile target
`migrate`) with the Prisma CLI and the operator scripts; the pipeline builds, pushes and promotes
both, and the migration job uses it.

## Consequences

- The same image runs locally (with `DEPLOYMENT=local`) and in Azure.
- A misconfigured hosted deployment stops at start-up with the setting's name, not its value.
- Starting the audit found known advisories in fastify 5.4.0 and zod 3; both were upgraded
  (fastify 5.12.8, zod 4.6.7) before the pipeline was first pushed, so it starts clean.
