-- AlterTable
ALTER TABLE "User" ADD COLUMN     "analystId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_analystId_key" ON "User"("analystId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_analystId_fkey" FOREIGN KEY ("analystId") REFERENCES "Analyst"("id") ON DELETE SET NULL ON UPDATE CASCADE;

