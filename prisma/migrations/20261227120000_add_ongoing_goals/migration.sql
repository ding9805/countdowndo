-- AlterTable
ALTER TABLE "Goal" ADD COLUMN     "firstStartValue" DOUBLE PRECISION,
ADD COLUMN     "isOngoing" BOOLEAN NOT NULL DEFAULT false;
