-- CreateEnum
CREATE TYPE "Severity" AS ENUM ('critical', 'high', 'medium', 'low');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('new', 'triage', 'in_progress', 'contained', 'resolved', 'false_positive');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('P1', 'P2', 'P3', 'P4');

-- CreateEnum
CREATE TYPE "Source" AS ENUM ('sample', 'live');

-- CreateEnum
CREATE TYPE "ActionState" AS ENUM ('planned', 'in_progress', 'done', 'skipped');

-- CreateTable
CREATE TABLE "Incident" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "severity" "Severity" NOT NULL,
    "status" "IncidentStatus" NOT NULL,
    "priority" "Priority" NOT NULL,
    "assignee" TEXT,
    "host" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "tactic" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "story" TEXT NOT NULL DEFAULT '',
    "help" BOOLEAN NOT NULL DEFAULT false,
    "alertCount" INTEGER NOT NULL DEFAULT 0,
    "users" TEXT[],
    "systems" TEXT[],
    "escalation" TEXT,
    "source" "Source" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Incident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncidentNote" (
    "id" SERIAL NOT NULL,
    "incidentId" TEXT NOT NULL,
    "t" TIMESTAMP(3) NOT NULL,
    "text" TEXT NOT NULL,
    "by" TEXT NOT NULL,

    CONSTRAINT "IncidentNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimelineEntry" (
    "id" SERIAL NOT NULL,
    "incidentId" TEXT NOT NULL,
    "t" TIMESTAMP(3) NOT NULL,
    "text" TEXT NOT NULL,
    "by" TEXT NOT NULL,

    CONSTRAINT "TimelineEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Indicator" (
    "id" SERIAL NOT NULL,
    "incidentId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Indicator_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResponseAction" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "state" "ActionState" NOT NULL,
    "by" TEXT,

    CONSTRAINT "ResponseAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" INTEGER NOT NULL,
    "t" TIMESTAMP(3) NOT NULL,
    "level" INTEGER NOT NULL,
    "rule" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "agent" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "tactic" TEXT NOT NULL DEFAULT '',
    "incidentId" TEXT,
    "source" "Source" NOT NULL,

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataSource" (
    "name" TEXT NOT NULL,
    "kind" "Source" NOT NULL,
    "connected" BOOLEAN NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "DataSource_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "Incident_status_updatedAt_idx" ON "Incident"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "Incident_severity_idx" ON "Incident"("severity");

-- CreateIndex
CREATE INDEX "Incident_createdAt_idx" ON "Incident"("createdAt");

-- CreateIndex
CREATE INDEX "IncidentNote_incidentId_t_idx" ON "IncidentNote"("incidentId", "t");

-- CreateIndex
CREATE INDEX "TimelineEntry_incidentId_t_idx" ON "TimelineEntry"("incidentId", "t");

-- CreateIndex
CREATE INDEX "Indicator_incidentId_idx" ON "Indicator"("incidentId");

-- CreateIndex
CREATE INDEX "Indicator_value_idx" ON "Indicator"("value");

-- CreateIndex
CREATE INDEX "ResponseAction_incidentId_idx" ON "ResponseAction"("incidentId");

-- CreateIndex
CREATE INDEX "Alert_t_idx" ON "Alert"("t");

-- CreateIndex
CREATE INDEX "Alert_level_t_idx" ON "Alert"("level", "t");

-- AddForeignKey
ALTER TABLE "IncidentNote" ADD CONSTRAINT "IncidentNote_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimelineEntry" ADD CONSTRAINT "TimelineEntry_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Indicator" ADD CONSTRAINT "Indicator_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResponseAction" ADD CONSTRAINT "ResponseAction_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE SET NULL ON UPDATE CASCADE;
