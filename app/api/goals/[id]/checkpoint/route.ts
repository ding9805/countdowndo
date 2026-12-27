export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { goalCheckpointSchema, formatZodError } from '@/lib/schemas';
import { syncCursorTask, withSerializableRetry, SERIALIZABLE } from '@/lib/goal-service';
import { checkpointIntervals, formatGoalValue, goalFloor, isTargetReached } from '@/lib/goal-utils';

// Sets the next checkpoint of an ongoing goal that has reached its current
// one. The new one runs from the old target, not from current progress, so
// work done in between counts towards it and the interval grid stays put.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userId = (session.user as any).id;
    const id = params?.id;
    if (!id) return NextResponse.json({ error: 'ID required' }, { status: 400 });

    const parsed = goalCheckpointSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: formatZodError(parsed.error) }, { status: 400 });
    }
    const { targetValue, startDate, dueDate } = parsed.data;

    // Read inside the transaction, like every goal mutation. A second request
    // (a double-click) then finds the new checkpoint not reached and is refused.
    const result = await withSerializableRetry(() =>
      prisma.$transaction(async (tx) => {
        const existing = await tx.goal.findFirst({ where: { id, userId } });
        if (!existing) return { error: 'Not found', status: 404 } as const;
        if (!existing.isOngoing || !isTargetReached(existing)) {
          return { error: "This goal hasn't reached its checkpoint yet", status: 400 } as const;
        }
        if (targetValue <= existing.currentValue) {
          return {
            error: `The next checkpoint must be above your progress (${formatGoalValue(existing.currentValue)})`,
            status: 400,
          } as const;
        }
        const updated = await tx.goal.update({
          where: { id },
          data: {
            firstStartValue: goalFloor(existing),
            startValue: existing.targetValue,
            targetValue,
            intervals: checkpointIntervals(existing, targetValue),
            startDate,
            dueDate,
          },
        });
        return { goal: await syncCursorTask(tx, updated) } as const;
      }, SERIALIZABLE)
    );

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result.goal);
  } catch (error: any) {
    console.error('POST /api/goals/[id]/checkpoint error:', error);
    return NextResponse.json({ error: 'Failed to set the next checkpoint' }, { status: 500 });
  }
}
