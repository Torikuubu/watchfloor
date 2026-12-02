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

## Still to do in phase 6 (part 2)

Infrastructure as code for the Azure resources (staging and production), the deployment
pipeline (needs access to an Azure subscription and an Entra ID app registration),
shipping the audit log off the database, a tested backup restore, monitoring and alerts,
and the security review. The image still carries build tools (the TypeScript runner and
the Prisma CLI, used for migrations); a slimmer image is a later improvement.

## Consequences

- The same image runs locally (with `DEPLOYMENT=local`) and in Azure.
- A misconfigured hosted deployment stops at start-up with the setting's name, not its value.
- Starting the audit found known advisories in fastify 5.4.0 and zod 3; both were upgraded
  (fastify 5.12.8, zod 4.6.7) before the pipeline was first pushed, so it starts clean.
