# Running Watchfloor on Azure

How to set up staging and production on Azure Container Apps with sign-in through Microsoft
Entra ID ([ADR-0008](../../docs/adr/0008-azure-container-apps-entra-id-and-ci.md)). Nothing here
has been deployed yet. The templates are checked by CI on every push (`az bicep build`).

Do everything for **staging** first, then repeat for **production** with the production
parameter file. Each environment has its own resource group, registry, database and Key Vault.

## What you need

- An Azure subscription, and someone who can create a resource group and assign roles in it.
- Someone who can create an **app registration** in your Entra ID tenant.
- The Azure CLI (`az`), signed in (`az login`).
- The user principal name (company email) of the first administrator.

## 1. Entra ID app registration (one per environment)

In the Entra admin centre: App registrations → New registration.
- Name: `Watchfloor staging` (or production). Accounts in this organisational directory only.
- Redirect URI (Web): `https://<app address>/auth/callback`. Use a placeholder until step 3 gives
  the address, then correct it.
- Certificates & secrets → New client secret. Copy the **value** straight into Key Vault in step 3;
  do not keep it anywhere else.
- Note the **Application (client) ID** and the **Directory (tenant) ID**. They are identifiers,
  not secrets, and go into the parameter file.
- Watchfloor asks only for `openid profile email` and needs no API permissions.

## 2. Base resources (first run)

Fill in `entraTenantId`, `entraClientId` and `bootstrapAdminUpn` in `staging.bicepparam`. Then:

```sh
az group create -n watchfloor-staging -l westeurope
# The database administrator password: generate a long one and keep it in your password manager
export WF_POSTGRES_ADMIN_PASSWORD='<at least 16 characters>'
az deployment group create -g watchfloor-staging -f infra/azure/main.bicep -p infra/azure/staging.bicepparam
```

With `deployApp = false` this creates the logs workspace, the managed identity, Key Vault, the
container registry and the database (with automatic backups), and stores the database address in
Key Vault. Note the outputs: registry, Key Vault name and so on.

## 3. Secrets and the first image

```sh
# Who adds secrets needs the "Key Vault Secrets Officer" role on the vault
az keyvault secret set --vault-name <keyVaultName> -n oidc-client-secret --value '<the client secret from step 1>'
az keyvault secret set --vault-name <keyVaultName> -n chat-webhooks --value '[]'
az acr build -r <registry name> -t watchfloor:first .
az acr build -r <registry name> --target migrate -t watchfloor-migrate:first .
```

Then set `image = '<registry>.azurecr.io/watchfloor:first'`,
`migrateImage = '<registry>.azurecr.io/watchfloor-migrate:first'` and `deployApp = true`, and deploy again
(same command as step 2). The output `appUrl` is the address: put `<appUrl>/auth/callback` into the
app registration's redirect URI. Start the migration job once (`az containerapp job start -g
watchfloor-staging -n watchfloor-staging-migrate`), then open the address and sign in as the
first administrator. Remove `bootstrapAdminUpn` afterwards and deploy again.

## 4. The deployment pipeline

`.github/workflows/deploy.yml` deploys staging after CI passes on `main`, and production by hand.
To switch it on:
1. Create a deployment identity (an app registration or a user-assigned identity) with a
   **federated credential** for this GitHub repository and environment (`repo:<owner>/watchfloor:environment:staging`).
   No password is stored in GitHub.
2. Give it, on the resource group: **AcrPush** on the registry and **Contributor** on the resource
   group (or a narrower custom role covering Container Apps and their jobs).
3. In GitHub: Settings → Environments → `staging` (and `production`, with required reviewers),
   and add the variables listed at the top of `deploy.yml`. Then set the repository variable
   `AZURE_CLIENT_ID` to switch the pipeline on.

Each rollout runs the migration job first, rolls out only if it succeeds, and then checks that
the health endpoint answers and the page carries its Content-Security-Policy.

## Backups and a tested restore

PostgreSQL Flexible Server keeps automatic backups (7 days in staging, 35 days and geo-redundant
in production) and restores to a **new** server at any point in that window. To test a restore:

```sh
az postgres flexible-server restore -g watchfloor-staging -n watchfloor-restore-test \
  --source-server <postgresServer> --restore-time <UTC time, e.g. 2026-12-02T10:00:00Z>
# Point DATABASE_URL at the new server (same user and password), then:
pnpm --filter @watchfloor/api db:verify
az postgres flexible-server delete -g watchfloor-staging -n watchfloor-restore-test --yes
```

`db:verify` checks that every migration is applied and the audit chain verifies, and lists the rows
per table. The same check runs in CI on a dump restored into an empty database
(`apps/api/test/restore.integration.test.ts`). Do this at least once before real data, and record
the date and result.

## The audit copy outside the database

Every audit event is also written to the app's output as one JSON line (`"stream":"audit"`), which
Container Apps sends to the Log Analytics workspace (kept 90 days in staging, 2 years in production).
Database administrators cannot change it. To compare the two:

```kusto
ContainerAppConsoleLogs_CL
| where ContainerAppName_s == 'watchfloor-production' and Log_s has '"stream":"audit"'
| project Log_s
```

Export the result as JSON lines, then run `pnpm --filter @watchfloor/api audit:compare -- <file>`
with `DATABASE_URL` pointing at the database. It reports any event changed or deleted in the database.

## Evidence files

The template creates a storage account for evidence files (ADR-0011): private, https only, no
account keys (the app's managed identity has Storage Blob Data Contributor on it), blob versioning
and 30 days of soft delete. The app gets its address in `EVIDENCE_STORAGE_URL`. Microsoft Defender
for Storage (malware scanning on upload) is not switched on; enable it on the account if wanted.

## Monitoring and alerts

Created with the app (`deployApp = true`). Put the addresses that should get alerts in
`alertEmails` in the parameter file; with none, alerts show only in the Azure portal.

| Alert | When | Severity |
| --- | --- | --- |
| Down | The health check (answer and TLS certificate) fails from 2 of 3 places; tested every 5 minutes. Also fires when the certificate expires within 14 days | 1 (critical) |
| Many server errors | 10 or more errors logged in 15 minutes | 2 |
| A background job keeps failing | Deadline check, handover reminder, statistics, clean-up or the job runner: 3 or more failures in 30 minutes | 2 |
| Teams/Slack not getting through | 10 or more failed delivery attempts in 30 minutes (they are retried) | 3 |
| Flooding | 200 or more requests refused by the rate limits in 15 minutes | 2 |

The log-based alerts read the app's own output in Log Analytics: job failures are written as
JSON lines with "stream":"jobs" and "outcome":"failed" (or "retrying" for deliveries that are
tried again). Each alert clears itself once the condition is gone.

## Still open

- **Private networking** for the database (it accepts connections from Azure services only).
- **More than one replica** needs live updates passed between instances; the app runs one for now.
