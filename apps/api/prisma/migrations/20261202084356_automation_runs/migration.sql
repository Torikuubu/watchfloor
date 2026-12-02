-- CreateEnum
CREATE TYPE "RunState" AS ENUM ('pending', 'running', 'succeeded', 'failed', 'rejected');

-- CreateTable
CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "actionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "state" "RunState" NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "requestedById" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "approvedBy" TEXT,
    "approvedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "source" "Source" NOT NULL,

    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RunLogEntry" (
    "id" SERIAL NOT NULL,
    "runId" TEXT NOT NULL,
    "t" TIMESTAMP(3) NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "RunLogEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AutomationRun_state_requestedAt_idx" ON "AutomationRun"("state", "requestedAt");

-- CreateIndex
CREATE INDEX "AutomationRun_incidentId_idx" ON "AutomationRun"("incidentId");

-- CreateIndex
CREATE INDEX "RunLogEntry_runId_t_idx" ON "RunLogEntry"("runId", "t");

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunLogEntry" ADD CONSTRAINT "RunLogEntry_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AutomationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
