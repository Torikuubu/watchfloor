-- CreateTable
CREATE TABLE "Handover" (
    "id" SERIAL NOT NULL,
    "t" TIMESTAMP(3) NOT NULL,
    "by" TEXT NOT NULL,
    "byId" TEXT,
    "shift" TEXT NOT NULL,
    "window" TEXT NOT NULL DEFAULT '',
    "to" TEXT NOT NULL,
    "shiftStart" TIMESTAMP(3) NOT NULL,
    "opened" INTEGER NOT NULL,
    "closed" INTEGER NOT NULL,
    "open" INTEGER NOT NULL,
    "breached" INTEGER NOT NULL,
    "help" INTEGER NOT NULL,
    "down" INTEGER NOT NULL,
    "observations" TEXT NOT NULL DEFAULT '',
    "pending" TEXT NOT NULL DEFAULT '',
    "nextSteps" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Handover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HandoverIncident" (
    "id" SERIAL NOT NULL,
    "handoverId" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "incidentId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "priority" "Priority" NOT NULL,
    "owner" TEXT,
    "status" "IncidentStatus" NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "HandoverIncident_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Handover_t_idx" ON "Handover"("t");

-- CreateIndex
CREATE INDEX "HandoverIncident_handoverId_position_idx" ON "HandoverIncident"("handoverId", "position");

-- AddForeignKey
ALTER TABLE "HandoverIncident" ADD CONSTRAINT "HandoverIncident_handoverId_fkey" FOREIGN KEY ("handoverId") REFERENCES "Handover"("id") ON DELETE CASCADE ON UPDATE CASCADE;
