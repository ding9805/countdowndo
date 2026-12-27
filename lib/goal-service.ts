import { prisma } from '@/lib/db';
import { cursorTaskName, nextIntervalBoundary, previousIntervalBoundary, isGoalComplete, isTargetReached } from '@/lib/goal-utils';
import type { Goal, Prisma } from '@prisma/client';

// Server-side goal stepping and cursor-task sync. All mutations run inside a
// transaction so the goal row and its cursor BankTask never drift apart.

type Tx = Prisma.TransactionClient;

// Every goal mutation is a read-modify-write (the new currentValue is derived
// from the row), so the read must live inside the transaction and the
// transaction must run at Serializable — otherwise two concurrent writers both
// start from the same value and one update is lost. Postgres aborts the loser
// with 40001, which Prisma surfaces as P2034; that's an expected outcome under
// concurrency, not a failure, so re-run the whole transaction (fresh read
// included) a couple of times before giving up.
const SERIALIZATION_RETRIES = 3;

export const SERIALIZABLE = { isolationLevel: 'Serializable' } as const;

export async function withSerializableRetry<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error: any) {
      const isConflict = error?.code === 'P2034' || error?.meta?.code === '40001';
      if (!isConflict || attempt >= SERIALIZATION_RETRIES) throw error;
    }
  }
}

// Past its checkpoint an ongoing goal has no deadline until the next one is
// set, so its task shouldn't turn overdue in the bank.
function cursorDueDate(goal: Goal): string | null {
  return isTargetReached(goal) ? null : goal.dueDate;
}

// Creates the cursor BankTask for a goal and links it. Caller must ensure the
// goal is incomplete and currently has no cursor.
async function createCursorTask(tx: Tx, goal: Goal): Promise<Goal> {
  // Recreate under the previous cursor's id once that row is gone (deleted at
  // completion, or from the bank). Session tasks keep the id they were added
  // with, so a fresh id would strand them: after an undo past completion, the
  // redo from that same session task would match no goal and silently leave
  // it short of the target.
  const reusableId =
    goal.lastBankTaskId &&
    !(await tx.bankTask.findUnique({ where: { id: goal.lastBankTaskId }, select: { id: true } }))
      ? goal.lastBankTaskId
      : undefined;
  const task = await tx.bankTask.create({
    data: {
      id: reusableId,
      userId: goal.userId,
      name: cursorTaskName(goal),
      durationSeconds: goal.intervalSeconds,
      color: goal.color,
      tags: goal.tags,
      isOneOff: false,
      dueDate: cursorDueDate(goal),
    },
  });
  return tx.goal.update({
    where: { id: goal.id },
    data: { bankTaskId: task.id, lastBankTaskId: task.id },
  });
}

// Advance (+1) or retreat (-1) a goal by one interval, keeping the cursor
// task's name in sync — deleting it on completion, recreating it on undo.
export async function stepGoal(tx: Tx, goal: Goal, direction: 1 | -1): Promise<Goal> {
  // Step to the next/previous point on the interval grid rather than adding a
  // raw intervalSize. For a goal already on-grid that's identical; for one
  // knocked off-grid by an edit (or a hand-typed progress value) it makes this
  // one chunk the corrective one and puts every later chunk back on whole
  // numbers. See the grid helpers in goal-utils.
  const currentValue =
    direction === 1
      ? nextIntervalBoundary(goal, goal.currentValue)
      : previousIntervalBoundary(goal, goal.currentValue);
  const nowComplete = isGoalComplete({ ...goal, currentValue });

  let updated = await tx.goal.update({
    where: { id: goal.id },
    data: { currentValue, completedAt: nowComplete ? (goal.completedAt ?? new Date()) : null },
  });

  // A retreat past completion must bring the cursor task back to life.
  return syncCursorTask(tx, updated, { forceCreate: direction === -1 });
}

// Makes the cursor task reflect the goal's current state: renamed to the next
// chunk while incomplete, deleted when complete, recreated if missing (e.g.
// after an undo past completion, or a manual edit that un-completes a goal).
// Does NOT resurrect a cursor the user deleted from the bank on a mere rename —
// only creates one when `forceCreate` is set (regenerate/un-complete paths).
export async function syncCursorTask(tx: Tx, goal: Goal, opts?: { forceCreate?: boolean }): Promise<Goal> {
  const complete = isGoalComplete(goal);

  if (complete) {
    if (goal.bankTaskId) {
      await tx.bankTask.deleteMany({ where: { id: goal.bankTaskId, userId: goal.userId } });
      goal = await tx.goal.update({ where: { id: goal.id }, data: { bankTaskId: null } });
    }
    return goal;
  }

  if (goal.bankTaskId) {
    await tx.bankTask.updateMany({
      where: { id: goal.bankTaskId, userId: goal.userId },
      data: {
        name: cursorTaskName(goal),
        durationSeconds: goal.intervalSeconds,
        color: goal.color,
        tags: goal.tags,
        dueDate: cursorDueDate(goal),
      },
    });
    return goal;
  }

  if (opts?.forceCreate) {
    return createCursorTask(tx, goal);
  }
  return goal;
}

export { createCursorTask };
