-- CreateEnum
CREATE TYPE "LinkStatus" AS ENUM ('confirmed', 'dismissed');

-- AlterTable
ALTER TABLE "Incident" ADD COLUMN     "ackAt" TIMESTAMP(3),
ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedBy" TEXT,
ADD COLUMN     "closureLessons" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "closureReason" TEXT,
ADD COLUMN     "completedSteps" TEXT[],
ADD COLUMN     "escalatedAt" TIMESTAMP(3),
ADD COLUMN     "escalatedBy" TEXT,
ADD COLUMN     "incidentType" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "level" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "respondAt" TIMESTAMP(3),
ADD COLUMN     "rule" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "ruleGroups" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "technique" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "techniqueName" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Indicator" ADD COLUMN     "firstSeen" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ResponseAction" ADD COLUMN     "changedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "by" TEXT NOT NULL,
    "t" TIMESTAMP(3) NOT NULL,
    "collectedAt" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT '',
    "entityType" TEXT,
    "entityKey" TEXT,
    "entityLabel" TEXT,
    "hash" TEXT,

    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncidentLink" (
    "incidentId" TEXT NOT NULL,
    "otherId" TEXT NOT NULL,
    "status" "LinkStatus" NOT NULL,
    "reason" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "t" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IncidentLink_pkey" PRIMARY KEY ("incidentId","otherId")
);

-- CreateTable
CREATE TABLE "CorrelatedAlert" (
    "id" SERIAL NOT NULL,
    "incidentId" TEXT NOT NULL,
    "alertId" INTEGER NOT NULL,
    "t" TIMESTAMP(3) NOT NULL,
    "rule" INTEGER NOT NULL,
    "level" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "reason" TEXT NOT NULL DEFAULT '',
    "agent" TEXT NOT NULL DEFAULT '',
    "ip" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "CorrelatedAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Evidence_incidentId_idx" ON "Evidence"("incidentId");

-- CreateIndex
CREATE INDEX "CorrelatedAlert_incidentId_t_idx" ON "CorrelatedAlert"("incidentId", "t");

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncidentLink" ADD CONSTRAINT "IncidentLink_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncidentLink" ADD CONSTRAINT "IncidentLink_otherId_fkey" FOREIGN KEY ("otherId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorrelatedAlert" ADD CONSTRAINT "CorrelatedAlert_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;
