#!/usr/bin/env bash
# Rolls one image out to one environment (ADR-0008): migrations first, then the app, then a check.
#   bash infra/azure/rollout.sh <resource-group> <container-app> <migrate-job> <app-image> <migrate-image>
# Needs a signed-in Azure CLI with the containerapp extension (installed on first use).
set -euo pipefail
RG="$1" APP="$2" JOB="$3" IMAGE="$4" MIGRATE_IMAGE="$5"

echo "1/3 Migrating the database with $MIGRATE_IMAGE"
az containerapp job update -g "$RG" -n "$JOB" --image "$MIGRATE_IMAGE" --output none
EXEC=$(az containerapp job start -g "$RG" -n "$JOB" --query name -o tsv)
for i in $(seq 1 60); do
  STATUS=$(az containerapp job execution show -g "$RG" -n "$JOB" --job-execution-name "$EXEC" --query properties.status -o tsv)
  case "$STATUS" in
    Succeeded) echo "   migrations applied"; break ;;
    Failed|Stopped|Degraded) echo "   the migration job ended as $STATUS; the running app was not changed"; exit 1 ;;
  esac
  sleep 10
done
[ "${STATUS:-}" = Succeeded ] || { echo "   the migration job did not finish in 10 minutes"; exit 1; }

echo "2/3 Rolling out the app"
az containerapp update -g "$RG" -n "$APP" --image "$IMAGE" --output none
FQDN=$(az containerapp show -g "$RG" -n "$APP" --query properties.configuration.ingress.fqdn -o tsv)

echo "3/3 Checking https://$FQDN"
for i in $(seq 1 30); do
  if curl -fsS "https://$FQDN/api/v1/health" | grep -q '"status":"ok"'; then
    curl -fsSI "https://$FQDN/" | grep -qi '^content-security-policy:' || { echo "   the page has no Content-Security-Policy"; exit 1; }
    echo "   healthy, and the page carries its Content-Security-Policy"; exit 0
  fi
  sleep 10
done
echo "   the app did not become healthy in 5 minutes"; exit 1
