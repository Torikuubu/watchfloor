// Production. Fill in the Entra ID values (they are identifiers, not secrets); the database
// password and the image are passed on the command line or by the deployment pipeline.
using './main.bicep'

param environment = 'production'
param image = 'mcr.microsoft.com/k8se/quickstart:latest' // replaced by the pipeline with <registry>/watchfloor:<git sha>
param migrateImage = 'mcr.microsoft.com/k8se/quickstart:latest' // replaced by the pipeline with <registry>/watchfloor-migrate:<git sha>
param entraTenantId = '00000000-0000-0000-0000-000000000000'
param entraClientId = '00000000-0000-0000-0000-000000000000'
param bootstrapAdminUpn = ''
param postgresAdminPassword = readEnvironmentVariable('WF_POSTGRES_ADMIN_PASSWORD', '')
param deployApp = false
param alertEmails = [] // who gets monitoring alerts by email, e.g. ['soc-leads@example.com']
