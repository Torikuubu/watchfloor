-- AlterTable
ALTER TABLE "Analyst" ADD COLUMN     "desk" TEXT,
ADD COLUMN     "onFloor" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "presence" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "role" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "shift" TEXT NOT NULL DEFAULT 'B';

-- AlterTable
ALTER TABLE "Handover" ADD COLUMN     "source" "Source" NOT NULL DEFAULT 'live';

-- CreateTable
CREATE TABLE "Agent" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "os" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "lastKeepAlive" TIMESTAMP(3),
    "lastEvent" TIMESTAMP(3),
    "eps" INTEGER NOT NULL DEFAULT 0,
    "registered" TIMESTAMP(3) NOT NULL,
    "source" "Source" NOT NULL,

    CONSTRAINT "Agent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Agent_name_key" ON "Agent"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Analyst_desk_key" ON "Analyst"("desk");

