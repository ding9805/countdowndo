-- AlterTable
ALTER TABLE "CompletionLog" ADD COLUMN     "goalId" TEXT;

-- CreateIndex
CREATE INDEX "CompletionLog_goalId_completedAt_idx" ON "CompletionLog"("goalId", "completedAt");

-- AddForeignKey
ALTER TABLE "CompletionLog" ADD CONSTRAINT "CompletionLog_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
