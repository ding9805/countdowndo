import { GET, POST } from '@/app/api/completion-log/route';

const create = jest.fn(async ({ data }: any) => ({ id: 'log', ...data }));
const deleteMany = jest.fn();
const findLogs = jest.fn(async (_args: any) => []);
const findGoals = jest.fn(async (_args: any) => [
  { id: 'goal-live', bankTaskId: 'cursor-1', lastBankTaskId: 'cursor-1' },
  { id: 'goal-complete', bankTaskId: null, lastBankTaskId: 'cursor-2' },
]);

jest.mock('@/lib/db', () => ({ prisma: {
  user: { findUnique: async () => ({ id: 'user-1' }) },
  goal: { findMany: (args: any) => findGoals(args) },
  completionLog: {
    create: (args: any) => create(args),
    deleteMany: (args: any) => deleteMany(args),
    findMany: (args: any) => findLogs(args),
  },
  $transaction: (writes: any[]) => Promise.all(writes),
} }));
jest.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'user-1' } }) }));

const post = (tasks: object[]) => POST(new Request('http://localhost/api/completion-log', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tasks }),
}) as any);
const get = (query = '') => GET(new Request(`http://localhost/api/completion-log${query}`) as any);
const task = (extra: object = {}) => ({ name: 'Task', durationSeconds: 60, ...extra });

beforeEach(() => jest.clearAllMocks());

test('entries are linked to the goal their bank task belongs to', async () => {
  const res = await post([
    task({ bankTaskId: 'cursor-1' }),
    task({ bankTaskId: 'cursor-2' }), // the goal completed, so its cursor is gone
    task({ bankTaskId: 'plain-bank-task' }),
    task({ bankTaskId: null }),
    task(),
  ]);

  expect(res.status).toBe(200);
  expect(create.mock.calls.map(([args]) => args.data.goalId))
    .toEqual(['goal-live', 'goal-complete', null, null, null]);
  expect(findGoals.mock.calls[0][0].where.userId).toBe('user-1');
});

test('without bank tasks, no goal lookup is made', async () => {
  await post([task()]);
  expect(findGoals).not.toHaveBeenCalled();
});

test('logging never deletes older entries, and reading has no date limit', async () => {
  await post([task()]);
  expect(deleteMany).not.toHaveBeenCalled();
  await get();
  expect(findLogs.mock.calls[0][0].where).toEqual({ userId: 'user-1' });
});

test("a goal's entries are read within the user's own history", async () => {
  await get('?goalId=goal-live');
  expect(findLogs.mock.calls[0][0].where).toEqual({ userId: 'user-1', goalId: 'goal-live' });
});
