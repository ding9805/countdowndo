import { goalHistoryStats, matchEntryToGoal, parseCursorTaskName } from '@/lib/goal-history';

const today = new Date(2026, 11, 25, 14);
const goal = { name: 'GU', unit: 'trades', startValue: 0, currentValue: 120, targetValue: 500, intervals: 50, dueDate: '2027-02-13' };
const entry = (daysAgo: number, taskName = 'GU: 0–10 trades') => ({
  id: `${daysAgo}-${taskName}`, taskName, durationSeconds: 1800,
  completedAt: new Date(2026, 11, 25 - daysAgo, 10).toISOString(),
});

test('names are split at the range, even with colons and brackets in the goal name', () => {
  expect(parseCursorTaskName('A: II (60/3): 470–480.5 trades'))
    .toEqual({ goalName: 'A: II (60/3)', from: 470, to: 480.5, unit: 'trades' });
  expect(parseCursorTaskName('Laundry')).toBeNull();
});

test('totals, pace and finish date come from the entries', () => {
  // 8 tasks of 10 over exactly 4 weeks: 80 in 28 days.
  const entries = [27, 24, 20, 16, 12, 8, 4, 0].map((d) => entry(d));
  const stats = goalHistoryStats(goal, entries, today);
  expect(stats).toMatchObject({ totalSeconds: 14400, taskCount: 8, daysWorked: 8, trackedAmount: 80 });
  expect(stats.perDay).toBeCloseTo(80 / 28);
  expect(stats.finishDate).toEqual(new Date(2027, 4, 7)); // 380 left / 2.857 = 133 days
  expect(stats.daysLate).toBe(83);
  expect(stats.neededPerDay).toBeCloseTo(380 / 51);
});

test('entries older than four weeks count as time spent, not as pace', () => {
  const stats = goalHistoryStats(goal, [entry(28)], today);
  expect(stats).toMatchObject({ totalSeconds: 1800, perDay: 0, finishDate: null, daysLate: null });
});

test('a first day of work is averaged over a week', () => {
  expect(goalHistoryStats(goal, [entry(0), entry(0)], today).perDay).toBeCloseTo(20 / 7);
});

test('a whole number of days is not rounded up', () => {
  const stats = goalHistoryStats({ ...goal, currentValue: 430, dueDate: '2026-12-31' },
    Array.from({ length: 7 }, (_, d) => entry(d)), today);
  expect(stats.finishDate).toEqual(new Date(2027, 0, 1));
  expect(stats.daysLate).toBe(1);
  expect(stats.neededPerDay).toBe(10);
});

test('a hand-renamed entry counts as one interval', () => {
  expect(goalHistoryStats(goal, [entry(0, 'Backtesting')], today).trackedAmount).toBe(10);
});

test('no entries, complete and overdue goals have no forecast', () => {
  expect(goalHistoryStats(goal, [], today)).toMatchObject({ perDay: 0, firstEntry: null, finishDate: null });
  expect(goalHistoryStats({ ...goal, currentValue: 500 }, [entry(0)], today))
    .toMatchObject({ finishDate: null, neededPerDay: null });
  expect(goalHistoryStats({ ...goal, dueDate: '2026-12-24' }, [entry(0)], today).neededPerDay).toBeNull();
});

test('entries match goals by exact name, or through a former name', () => {
  const eu = { name: 'A II (60/3) EU', unit: 'trades' };
  const xau = { name: 'A II (60/3) XAU', unit: 'trades' };
  const aliases = { 'A II (60/3)': 'A II (60/3) EU' };
  expect(matchEntryToGoal('A II (60/3) XAU: 0–10 trades', [eu, xau], aliases)).toBe(xau);
  expect(matchEntryToGoal('A II (60/3): 470–480 trades', [eu, xau], aliases)).toBe(eu);
  expect(matchEntryToGoal('A II (60/3): 470–480 trades', [eu, xau])).toBeNull();
  expect(matchEntryToGoal('A II (60/3) XAU: 0–10 pages', [eu, xau])).toBeNull();
  expect(matchEntryToGoal('A II (60/3) XAU: 0–10 trades', [xau, { ...xau }])).toBeNull();
});
