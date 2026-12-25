export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { completionLogPayloadSchema, formatZodError } from '@/lib/schemas';

// GET: Fetch all of the user's completion logs, newest first, or with
// ?goalId= only those that counted towards that goal
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const goalId = new URL(req.url).searchParams.get('goalId');
    const logs = await prisma.completionLog.findMany({
      where: { userId: session.user.id, ...(goalId ? { goalId } : {}) },
      orderBy: { completedAt: 'desc' },
    });

    return NextResponse.json(logs);
  } catch (error) {
    console.error('GET completion-log error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST: Log completed tasks
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Verify the session's user still exists to prevent foreign key violations
    // (e.g. a stale session whose account was deleted).
    const userExists = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true } });
    if (!userExists) {
      return NextResponse.json({ error: 'Your session is no longer valid. Please log in again.' }, { status: 401 });
    }

    const body = await req.json();
    const parsed = completionLogPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: formatZodError(parsed.error) }, { status: 400 });
    }
    const { tasks } = parsed.data;

    // Resolve each task's goal here rather than trusting an id from the client.
    // lastBankTaskId too: the step that completes a goal deletes its cursor
    // task, and runs alongside this request.
    const bankTaskIds = Array.from(new Set(tasks.flatMap((t) => (t.bankTaskId ? [t.bankTaskId] : []))));
    const goals = bankTaskIds.length > 0
      ? await prisma.goal.findMany({
          where: {
            userId: session.user.id,
            OR: [{ bankTaskId: { in: bankTaskIds } }, { lastBankTaskId: { in: bankTaskIds } }],
          },
          select: { id: true, bankTaskId: true, lastBankTaskId: true },
        })
      : [];
    const goalIdFor = (bankTaskId?: string | null) =>
      bankTaskId
        ? goals.find((g) => g.bankTaskId === bankTaskId || g.lastBankTaskId === bankTaskId)?.id ?? null
        : null;

    // Create logs individually (not createMany) so we can return each row's id —
    // the client tracks it on the task so un-marking "done" can retract it later.
    // Wrapped in a transaction so a mid-batch failure doesn't leave partial
    // writes behind a 500 the client can't reconcile.
    const logs = await prisma.$transaction(
      tasks.map((t) =>
        prisma.completionLog.create({
          data: {
            taskName: t.name,
            durationSeconds: t.durationSeconds,
            color: t.color ?? null,
            completedAt: t.completedAt ? new Date(t.completedAt) : new Date(),
            userId: session.user.id,
            goalId: goalIdFor(t.bankTaskId),
          },
        })
      )
    );

    return NextResponse.json({ count: logs.length, logs });
  } catch (error) {
    console.error('POST completion-log error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// DELETE: Remove a specific completion log entry
export async function DELETE(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const id = body?.id;
    if (typeof id !== 'string' || !id) {
      return NextResponse.json({ error: 'No id provided' }, { status: 400 });
    }

    // Ensure the log belongs to the user
    const log = await prisma.completionLog.findFirst({
      where: { id, userId: session.user.id },
    });
    if (!log) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    await prisma.completionLog.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE completion-log error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
