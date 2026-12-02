-- CreateTable
CREATE TABLE "IncidentType" (
    "name" TEXT NOT NULL,
    "severity" "Severity" NOT NULL,
    "rule" INTEGER NOT NULL,
    "level" INTEGER NOT NULL,
    "ruleGroups" TEXT NOT NULL DEFAULT '',
    "tactic" TEXT NOT NULL DEFAULT '',
    "technique" TEXT NOT NULL DEFAULT '',
    "techniqueName" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "IncidentType_pkey" PRIMARY KEY ("name")
);
