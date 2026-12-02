-- CreateEnum
CREATE TYPE "AlarmKind" AS ENUM ('ack', 'resolve');

-- CreateEnum
CREATE TYPE "DeliveryState" AS ENUM ('queued', 'sent', 'failed');

-- CreateTable
CREATE TABLE "TeamSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "TeamSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "IncidentAlarm" (
    "id" SERIAL NOT NULL,
    "incidentId" TEXT NOT NULL,
    "kind" "AlarmKind" NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL,
    "announced" BOOLEAN NOT NULL,

    CONSTRAINT "IncidentAlarm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatDelivery" (
    "id" SERIAL NOT NULL,
    "t" TIMESTAMP(3) NOT NULL,
    "channel" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "incidentId" TEXT,
    "state" "DeliveryState" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "ChatDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IncidentAlarm_incidentId_kind_key" ON "IncidentAlarm"("incidentId", "kind");

-- CreateIndex
CREATE INDEX "ChatDelivery_t_idx" ON "ChatDelivery"("t");

-- AddForeignKey
ALTER TABLE "IncidentAlarm" ADD CONSTRAINT "IncidentAlarm_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;
