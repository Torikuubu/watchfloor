-- CreateTable
CREATE TABLE "ShiftReminder" (
    "shiftStart" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "openCount" INTEGER NOT NULL,

    CONSTRAINT "ShiftReminder_pkey" PRIMARY KEY ("shiftStart")
);

-- CreateTable
CREATE TABLE "DailyStat" (
    "day" TEXT NOT NULL,
    "timeZone" TEXT NOT NULL,
    "opened" INTEGER NOT NULL,
    "closed" INTEGER NOT NULL,
    "ackMedianMinutes" DOUBLE PRECISION,
    "resolveMedianMinutes" DOUBLE PRECISION,
    "ackMissed" INTEGER NOT NULL,
    "resolveMissed" INTEGER NOT NULL,
    "handovers" INTEGER NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyStat_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "RetentionRun" (
    "id" SERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "category" TEXT NOT NULL,
    "periodDays" INTEGER,
    "deleted" INTEGER NOT NULL,

    CONSTRAINT "RetentionRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RetentionRun_category_at_idx" ON "RetentionRun"("category", "at");
