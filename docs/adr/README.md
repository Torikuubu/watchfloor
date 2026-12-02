# Architecture decision records

One file per decision: `NNNN-short-title.md`, numbered in order, never renumbered.

Each record has: **Status** (Proposed, Accepted, Superseded by NNNN), **Date**,
**Context**, **Decision**, **Consequences**, and **Alternatives considered**.

A record is not edited after it is accepted, except to change its status. To
change a decision, write a new record that supersedes it.

| # | Title | Status |
| --- | --- | --- |
| [0001](0001-full-stack-technology.md) | Full-stack technology: TypeScript, Fastify, PostgreSQL, Prisma, esbuild | Accepted |
| [0002](0002-sign-in-sessions-and-roles.md) | Sign-in (OIDC, Keycloak locally), server sessions, roles in the database, audit | Accepted |
| [0003](0003-incident-commands-locking-live-updates.md) | Incident commands, optimistic locking and live updates (server-sent events) | Accepted |
| [0004](0004-automation-runs-and-approvals-on-the-server.md) | Automation runs and two-person approval on the server | Accepted |
| [0005](0005-alert-promotion-on-the-server.md) | Alert promotion on the server | Accepted |
| [0006](0006-shift-handovers-on-the-server.md) | Shift handovers on the server | Accepted |
| [0007](0007-background-jobs-deadlines-and-chat-delivery.md) | Background jobs, team response targets and Teams/Slack delivery | Accepted |
| [0008](0008-azure-container-apps-entra-id-and-ci.md) | Hosting on Azure Container Apps, sign-in with Entra ID, CI on GitHub Actions | Accepted |
| [0009](0009-rate-limits.md) | Rate limits | Accepted |
| [0010](0010-roster-agents-and-history-on-the-server.md) | The roster, the agents and the incident history on the server | Accepted |
| [0011](0011-evidence-files-in-blob-storage.md) | Evidence files in Azure Blob Storage | Accepted |
| [0012](0012-accounts-linked-to-analysts.md) | Accounts linked to analysts | Accepted |
| [0013](0013-browser-tests-in-ci.md) | Browser tests in CI | Accepted |
