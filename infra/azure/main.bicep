// Watchfloor on Azure (ADR-0008): one environment (staging or production) in one resource group.
//   az deployment group create -g <resource-group> -f infra/azure/main.bicep -p infra/azure/staging.bicepparam \
//     -p postgresAdminPassword=<from your password manager> image=<registry>/watchfloor:<tag>
// Creates: Log Analytics, a managed identity, Key Vault, a container registry, PostgreSQL
// Flexible Server, a Container Apps environment, the app, and a job that runs migrations.
// Secrets live only in Key Vault; the app reads them through its managed identity.
// Deploy in two steps. 1: deployApp=false. Then add two secrets by hand (never in this file) and push
// the first image to the registry. 2: deployApp=true creates the app and the migration job.
//   oidc-client-secret   the Entra ID app registration's client secret
//   chat-webhooks        Teams/Slack channels as JSON, or [] for none

targetScope = 'resourceGroup'

@allowed(['staging', 'production'])
param environment string
param location string = resourceGroup().location
@description('Short name used in resource names (letters and digits).')
@minLength(3)
@maxLength(12)
param prefix string = 'watchfloor'
@description('The container image to run, e.g. <registry>.azurecr.io/watchfloor:<git sha>. The first deployment can use a public placeholder.')
param image string
@description('Entra ID tenant ID (directory ID).')
param entraTenantId string
@description('Application (client) ID of the Entra ID app registration for this environment.')
param entraClientId string
@description('User principal name that becomes the first administrator, while no active administrator exists.')
param bootstrapAdminUpn string = ''
@description('Custom domain for the app, if any (TLS certificate and DNS are set up separately). Empty: the Container Apps address.')
param customDomain string = ''
param postgresAdminLogin string = 'watchfloor_admin'
@secure()
@minLength(16)
param postgresAdminPassword string
param tags object = {}
@description('First run: false (creates the vault, database, registry and logs). Add the two secrets and push an image, then run again with true.')
param deployApp bool = false

var prod = environment == 'production'
var name = '${prefix}-${environment}'
var unique = uniqueString(resourceGroup().id, environment)
var allTags = union(tags, {app: 'watchfloor', environment: environment})

// ---- logs: container output (including the audit copy) goes here
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${name}-logs'
  location: location
  tags: allTags
  properties: {
    sku: {name: 'PerGB2018'}
    // The audit copy must outlive the database rows it protects
    retentionInDays: prod ? 730 : 90
  }
}

// ---- the app's identity: pulls images and reads secrets, nothing else
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${name}-id'
  location: location
  tags: allTags
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: take('${prefix}${environment == 'production' ? 'prd' : 'stg'}${unique}', 24)
  location: location
  tags: allTags
  properties: {
    tenantId: subscription().tenantId
    sku: {family: 'A', name: 'standard'}
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
    publicNetworkAccess: 'Enabled'
  }
}
// Built-in role IDs are the same in every Azure tenant; they are not secrets
var keyVaultSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6' // gitleaks:allow (public built-in role ID)
resource vaultReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, identity.id, keyVaultSecretsUser)
  properties: {roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', keyVaultSecretsUser), principalId: identity.properties.principalId, principalType: 'ServicePrincipal'}
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: take('${prefix}${environment == 'production' ? 'prd' : 'stg'}${unique}', 50)
  location: location
  tags: allTags
  sku: {name: 'Basic'}
  properties: {adminUserEnabled: false}
}
var acrPull = '7f951dda-4ed3-4680-a7ca-43fe172d538d' // gitleaks:allow (public built-in role ID)
resource registryReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, identity.id, acrPull)
  properties: {roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPull), principalId: identity.properties.principalId, principalType: 'ServicePrincipal'}
}

// ---- database, with automatic backups (point-in-time restore)
resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2022-12-01' = {
  name: '${name}-db-${take(unique, 6)}'
  location: location
  tags: allTags
  sku: prod ? {name: 'Standard_D2ds_v5', tier: 'GeneralPurpose'} : {name: 'Standard_B1ms', tier: 'Burstable'}
  properties: {
    version: '16'
    administratorLogin: postgresAdminLogin
    administratorLoginPassword: postgresAdminPassword
    storage: {storageSizeGB: prod ? 64 : 32}
    backup: {backupRetentionDays: prod ? 35 : 7, geoRedundantBackup: prod ? 'Enabled' : 'Disabled'}
    highAvailability: {mode: prod ? 'ZoneRedundant' : 'Disabled'}
  }
}
resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2022-12-01' = {
  parent: postgres
  name: 'watchfloor'
}
// Connections only from Azure services (the Container Apps environment). A private network is a later step.
resource allowAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2022-12-01' = {
  parent: postgres
  name: 'AllowAzureServices'
  properties: {startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0'}
}
resource databaseUrl 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'database-url'
  properties: {value: 'postgresql://${postgresAdminLogin}:${uriComponent(postgresAdminPassword)}@${postgres.properties.fullyQualifiedDomainName}:5432/watchfloor?sslmode=require'}
}

// ---- Container Apps
resource apps 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${name}-env'
  location: location
  tags: allTags
  properties: {
    appLogsConfiguration: {destination: 'log-analytics', logAnalyticsConfiguration: {customerId: logs.properties.customerId, sharedKey: logs.listKeys().primarySharedKey}}
  }
}

var appHost = empty(customDomain) ? '${name}.${apps.properties.defaultDomain}' : customDomain
var appOrigin = 'https://${appHost}'
var secretRefs = [
  {name: 'database-url', keyVaultUrl: '${vault.properties.vaultUri}secrets/database-url', identity: identity.id}
  {name: 'oidc-client-secret', keyVaultUrl: '${vault.properties.vaultUri}secrets/oidc-client-secret', identity: identity.id}
  {name: 'chat-webhooks', keyVaultUrl: '${vault.properties.vaultUri}secrets/chat-webhooks', identity: identity.id}
]
var env = [
  {name: 'DEPLOYMENT', value: 'hosted'}
  {name: 'DATABASE_URL', secretRef: 'database-url'}
  {name: 'APP_ORIGIN', value: appOrigin}
  {name: 'OIDC_ISSUER', value: '${az.environment().authentication.loginEndpoint}${entraTenantId}/v2.0'}
  {name: 'OIDC_CLIENT_ID', value: entraClientId}
  {name: 'OIDC_CLIENT_SECRET', secretRef: 'oidc-client-secret'}
  {name: 'OIDC_REDIRECT_URI', value: '${appOrigin}/auth/callback'}
  {name: 'CHAT_WEBHOOKS', secretRef: 'chat-webhooks'}
  {name: 'BOOTSTRAP_ADMIN_USERNAME', value: bootstrapAdminUpn}
  {name: 'LOG_LEVEL', value: 'info'}
]

resource app 'Microsoft.App/containerApps@2024-03-01' = if (deployApp) {
  name: name
  location: location
  tags: allTags
  identity: {type: 'UserAssigned', userAssignedIdentities: {'${identity.id}': {}}}
  dependsOn: [vaultReader, registryReader, databaseUrl]
  properties: {
    managedEnvironmentId: apps.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {external: true, targetPort: 8080, transport: 'http', allowInsecure: false}
      registries: startsWith(image, registry.properties.loginServer) ? [{server: registry.properties.loginServer, identity: identity.id}] : []
      secrets: secretRefs
    }
    template: {
      containers: [{
        name: 'watchfloor'
        image: image
        resources: {cpu: json(prod ? '1.0' : '0.5'), memory: prod ? '2Gi' : '1Gi'}
        env: env
        probes: [
          {type: 'Liveness', httpGet: {path: '/api/v1/health', port: 8080}, initialDelaySeconds: 20, periodSeconds: 30}
          {type: 'Readiness', httpGet: {path: '/api/v1/health', port: 8080}, initialDelaySeconds: 10, periodSeconds: 15}
        ]
      }]
      // One replica: live updates are passed between open pages inside one process for now
      scale: {minReplicas: 1, maxReplicas: 1}
    }
  }
}

// Database migrations: started by the deployment pipeline before a new image goes live
resource migrate 'Microsoft.App/jobs@2024-03-01' = if (deployApp) {
  name: '${name}-migrate'
  location: location
  tags: allTags
  identity: {type: 'UserAssigned', userAssignedIdentities: {'${identity.id}': {}}}
  dependsOn: [vaultReader, registryReader, databaseUrl]
  properties: {
    environmentId: apps.id
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 600
      replicaRetryLimit: 0
      manualTriggerConfig: {parallelism: 1, replicaCompletionCount: 1}
      registries: startsWith(image, registry.properties.loginServer) ? [{server: registry.properties.loginServer, identity: identity.id}] : []
      secrets: [secretRefs[0]]
    }
    template: {
      containers: [{
        name: 'migrate'
        image: image
        command: ['./node_modules/.bin/prisma', 'migrate', 'deploy']
        resources: {cpu: json('0.25'), memory: '0.5Gi'}
        env: [{name: 'DATABASE_URL', secretRef: 'database-url'}]
      }]
    }
  }
}

output appUrl string = appOrigin
output appName string = deployApp ? app.name : ''
output migrateJobName string = deployApp ? migrate.name : ''
output registryLoginServer string = registry.properties.loginServer
output keyVaultName string = vault.name
output identityClientId string = identity.properties.clientId
output postgresServer string = postgres.properties.fullyQualifiedDomainName
output logAnalyticsWorkspaceId string = logs.properties.customerId
