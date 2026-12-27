import {
  checkpointIntervals, clampGoalValue, cursorTaskNameOffset, goalTimeBehindSeconds, isGoalComplete,
  nextCheckpointDefaults, nextIntervalBoundary, paceStatus, previousIntervalBoundary, remainingIntervals,
} from '@/lib/goal-utils';
import { goalHistoryStats } from '@/lib/goal-history';
import { PUT } from '@/app/api/goals/[id]/route';
import { POST as setCheckpoint } from '@/app/api/goals/[id]/checkpoint/route';
import { POST as step } from '@/app/api/goals/step/route';

let saved: any;
let task: any;
const mockTx = {
  goal: {
    findFirst: async () => ({ ...saved }),
    update: async ({ data }: any) => ({ ...(saved = { ...saved, ...data }) }),
  },
  bankTask: {
    updateMany: async ({ data }: any) => { task = { ...task, ...data }; },
    deleteMany: async () => { task = null; },
    findUnique: async () => task,
    create: async ({ data }: any) => (task = { ...data, id: data.id ?? 'cursor-1' }),
  },
};
jest.mock('@/lib/db', () => ({ prisma: {
  goal: { findFirst: () => mockTx.goal.findFirst() },
  $transaction: (run: any) => run(mockTx),
} }));
jest.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'user-1' } }) }));

beforeEach(() => {
  task = { id: 'cursor-1' };
  saved = {
    id: 'goal-1', userId: 'user-1', name: 'GU', unit: 'trades', startValue: 0, currentValue: 90, targetValue: 100,
    intervals: 10, intervalSeconds: 1800, startDate: '2026-12-01', dueDate: '2026-12-31', completedAt: null,
    isOngoing: true, firstStartValue: null, bankTaskId: 'cursor-1', lastBankTaskId: 'cursor-1', color: 'orange', tags: [],
  };
});
const send = (handler: any, data: object) => handler(new Request('http://localhost/api/goals', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
}), { params: { id: 'goal-1' } });
const move = (direction: 'advance' | 'retreat') => send(step, { bankTaskId: 'cursor-1', direction });
const next = { targetValue: 200, startDate: '2027-01-02', dueDate: '2027-02-01' };

test('tasks run on past the checkpoint', () => {
  expect(isGoalComplete({ ...saved, currentValue: 100 })).toBe(false);
  expect(nextIntervalBoundary(saved, 100)).toBe(110);
  expect(remainingIntervals(saved)).toBe(Infinity);
  expect(cursorTaskNameOffset(saved, 2)).toBe('GU: 110–120 trades');
  expect(clampGoalValue(150, saved)).toBe(150);
  expect(clampGoalValue(-5, saved)).toBe(0);
});

test('stepping past the checkpoint keeps the task, without its old deadline', async () => {
  await move('advance');
  expect(saved).toMatchObject({ currentValue: 100, completedAt: null, bankTaskId: 'cursor-1' });
  expect(task).toMatchObject({ name: 'GU: 100–110 trades', dueDate: null });
  await move('retreat');
  expect(task).toMatchObject({ name: 'GU: 90–100 trades', dueDate: '2026-12-31' });
});

test('the next checkpoint starts where the last was set and keeps the session size', async () => {
  saved.currentValue = 110;
  expect((await send(setCheckpoint, next)).status).toBe(200);
  expect(saved).toMatchObject({
    startValue: 100, targetValue: 200, currentValue: 110, intervals: 10, firstStartValue: 0,
    startDate: '2027-01-02', dueDate: '2027-02-01',
  });
  expect(task).toMatchObject({ name: 'GU: 110–120 trades', dueDate: '2027-02-01' });
  // A repeat of the same request (a double-click) is refused.
  expect((await send(setCheckpoint, next)).status).toBe(400);
});

test('undo still works back across a checkpoint, and the first start is kept', async () => {
  saved.currentValue = 100;
  await send(setCheckpoint, next);
  await move('retreat');
  expect(saved.currentValue).toBe(90);
  expect(previousIntervalBoundary(saved, 0)).toBe(0);
  saved.currentValue = 200;
  await send(setCheckpoint, { ...next, targetValue: 300 });
  expect(saved).toMatchObject({ startValue: 200, firstStartValue: 0 });
});

test('a checkpoint needs the last one reached, a higher target and valid dates', async () => {
  expect((await send(setCheckpoint, next)).status).toBe(400);
  saved.currentValue = 210;
  expect((await send(setCheckpoint, next)).status).toBe(400);
  expect((await send(setCheckpoint, { ...next, targetValue: 300, dueDate: '2026-12-01' })).status).toBe(400);
  saved.isOngoing = false;
  expect((await send(setCheckpoint, { ...next, targetValue: 300 })).status).toBe(400);
  expect(saved.targetValue).toBe(100);
});

test('making a finished goal ongoing brings its task back', async () => {
  Object.assign(saved, { isOngoing: false, currentValue: 100, completedAt: new Date(), bankTaskId: null });
  task = null;
  expect((await send(PUT, { isOngoing: true })).status).toBe(200);
  expect(saved).toMatchObject({ completedAt: null, bankTaskId: 'cursor-1' });
  expect(task.name).toBe('GU: 100–110 trades');
});

test('giving a goal an end never cuts its progress', async () => {
  saved.currentValue = 130;
  expect((await send(PUT, { isOngoing: false })).status).toBe(400);
  expect(saved.currentValue).toBe(130);
  expect((await send(PUT, { isOngoing: false, targetValue: 150 })).status).toBe(200);
  expect(saved).toMatchObject({ isOngoing: false, currentValue: 130, completedAt: null });
});

test('edits that leave isOngoing out keep it', async () => {
  await send(PUT, { currentValue: 140 });
  expect(saved).toMatchObject({ isOngoing: true, currentValue: 140, completedAt: null });
});

test('pace runs to the checkpoint, and a reached one is never behind', () => {
  expect(paceStatus({ ...saved, currentValue: 20 }, new Date(2026, 11, 16)).status).toBe('behind');
  expect(goalTimeBehindSeconds({ ...saved, currentValue: 100 }, new Date(2027, 3, 1))).toBe(0);
  expect(goalHistoryStats({ ...saved, currentValue: 110 }, [
    { id: 'a', taskName: 'GU: 100–110 trades', durationSeconds: 1800, completedAt: new Date(2026, 11, 20).toISOString() },
  ], new Date(2026, 11, 20))).toMatchObject({ finishDate: null, neededPerDay: null, trackedAmount: 10 });
});

test('the next checkpoint defaults to the same amount over the same time', () => {
  const today = new Date(2027, 0, 2);
  expect(nextCheckpointDefaults({ ...saved, currentValue: 110 }, today)).toEqual({ targetValue: 200, dueDate: '2027-02-01', days: 30 });
  expect(nextCheckpointDefaults({ ...saved, currentValue: 200 }, today).targetValue).toBe(300);
  expect(checkpointIntervals(saved, 150)).toBe(5);
  expect(checkpointIntervals(saved, 101)).toBe(1);
});
