// Pure helpers for the Goals feature — interval math, cursor-task labels, and
// pace calculation. Shared by the API routes (server) and the Goals UI
// (client), so nothing here may touch Prisma or browser APIs.

export const GOAL_EPSILON = 1e-9;

// The most chunks a goal can be split into; the API rejects more.
export const MAX_GOAL_INTERVALS = 1000;

export interface GoalLike {
  name: string;
  unit: string;
  startValue: number;
  targetValue: number;
  currentValue: number;
  intervals: number;
  // Never completes: targetValue is only the current checkpoint.
  isOngoing?: boolean;
  firstStartValue?: number | null;
}

type OngoingFields = Pick<GoalLike, 'isOngoing' | 'firstStartValue'>;

export function intervalSize(goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'intervals'>): number {
  return (goal.targetValue - goal.startValue) / goal.intervals;
}

// Formats a value with at most 1 decimal, dropping a trailing ".0".
export function formatGoalValue(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

// The task name for the chunk `offset` intervals ahead of the goal's current
// cursor — offset 0 is the live cursor task, offset 1 the next interval, etc.
// Used to label repeated adds of a goal's cursor task into a session so each
// copy is the next chunk (10→20, then 20→30, …) instead of a duplicate name.
export function cursorTaskNameOffset(goal: GoalLike, offset: number): string {
  // Walk the interval grid rather than adding intervalSize repeatedly: when
  // progress sits off-grid, the first chunk is the corrective one and every
  // chunk after it is a full interval on whole boundaries.
  let from = goal.currentValue;
  for (let i = 0; i < offset; i++) from = nextIntervalBoundary(goal, from);
  const to = nextIntervalBoundary(goal, from);
  return `${goal.name}: ${formatGoalValue(from)}–${formatGoalValue(to)} ${goal.unit}`;
}

export function cursorTaskName(goal: GoalLike): string {
  return cursorTaskNameOffset(goal, 0);
}

// How many more interval tasks (including a partial final chunk) a goal can
// produce from its current cursor before reaching the target. An ongoing goal
// never runs out.
export function remainingIntervals(
  goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'currentValue' | 'intervals' | 'isOngoing'>
): number {
  if (goal.isOngoing) return Infinity;
  if (isGoalComplete(goal)) return 0;
  return Math.max(0, Math.ceil((goal.targetValue - goal.currentValue) / intervalSize(goal) - GOAL_EPSILON));
}

// Whether progress has got to the target, or an ongoing goal's checkpoint.
export function isTargetReached(goal: Pick<GoalLike, 'currentValue' | 'targetValue'>): boolean {
  return goal.currentValue >= goal.targetValue - GOAL_EPSILON;
}

export function isGoalComplete(goal: Pick<GoalLike, 'currentValue' | 'targetValue' | 'isOngoing'>): boolean {
  return !goal.isOngoing && isTargetReached(goal);
}

// The lowest value progress can have: where the goal began, which for an
// ongoing goal can be below its current checkpoint's starting value.
export function goalFloor(goal: Pick<GoalLike, 'startValue'> & OngoingFields): number {
  return Math.min(goal.startValue, goal.firstStartValue ?? goal.startValue);
}

// Progress can run past an ongoing goal's checkpoint, so only a goal with an
// end has a ceiling.
export function clampGoalValue(
  value: number,
  goal: Pick<GoalLike, 'startValue' | 'targetValue'> & OngoingFields
): number {
  const floored = Math.max(value, goalFloor(goal));
  return goal.isOngoing ? floored : Math.min(floored, goal.targetValue);
}

// What the form for the next checkpoint starts out with: the same amount again
// (as many times over as it takes to be ahead of progress), over as many days.
export function nextCheckpointDefaults(
  goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'currentValue'> & { startDate: string; dueDate: string },
  today: Date = new Date()
): { targetValue: number; dueDate: string; days: number } {
  const amount = goal.targetValue - goal.startValue;
  const legs = Math.max(1, Math.floor((goal.currentValue - goal.targetValue) / amount + GOAL_EPSILON) + 1);
  const days = Math.max(1, daysBetween(parseLocalDate(goal.startDate), parseLocalDate(goal.dueDate)));
  return {
    targetValue: goal.targetValue + legs * amount,
    dueDate: todayLocalDateString(addDays(today, days)),
    days,
  };
}

// Interval count that keeps a session the size it is now, as closely as whole
// sessions allow, for a checkpoint starting where the current one is set.
export function checkpointIntervals(
  goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'intervals'>,
  nextTarget: number
): number {
  const count = Math.round((nextTarget - goal.targetValue) / intervalSize(goal));
  return Math.min(Math.max(count, 1), MAX_GOAL_INTERVALS);
}

// The interval grid: the checkpoints a goal is meant to land on, at
// start + k * intervalSize. Progress can sit off that grid — an edit to
// startValue/targetValue/intervals redraws it under the existing progress, and
// a hand-typed progress value never lands on it by chance. Rather than rewrite
// what the user has actually done, the goal steps to the next boundary, so the
// one chunk after the change is short (or long) by exactly the discrepancy and
// every chunk after it is back on whole numbers: a 70→210 goal in 20 chunks of
// 7 sitting at 105.1 gets one 105.1→112 task, then 112→119, 119→126, …

// First boundary strictly above `value` (clamped to the target, if it's final). The epsilon
// keeps a value already sitting on a boundary from returning itself through
// floating-point dust.
export function nextIntervalBoundary(
  goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'intervals'> & OngoingFields,
  value: number
): number {
  const size = intervalSize(goal);
  if (!Number.isFinite(size) || size <= 0) return goal.targetValue;
  const steps = Math.floor((value - goal.startValue) / size + GOAL_EPSILON) + 1;
  return clampGoalValue(goal.startValue + steps * size, goal);
}

// First boundary strictly below `value` (clamped to where the goal began). Used by undo:
// retreating from a corrective chunk lands back on the grid rather than
// restoring the old off-grid value, which is the point of the correction.
export function previousIntervalBoundary(
  goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'intervals'> & OngoingFields,
  value: number
): number {
  const size = intervalSize(goal);
  if (!Number.isFinite(size) || size <= 0) return goal.startValue;
  const steps = Math.ceil((value - goal.startValue) / size - GOAL_EPSILON) - 1;
  return clampGoalValue(goal.startValue + steps * size, goal);
}

// True when progress is off the interval grid, so the next chunk is a
// corrective (short or long) one rather than a full interval.
export function isOffGrid(
  goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'currentValue' | 'intervals' | 'isOngoing'>
): boolean {
  if (isGoalComplete(goal)) return false;
  const size = intervalSize(goal);
  if (!Number.isFinite(size) || size <= 0) return false;
  const offset = (goal.currentValue - goal.startValue) / size;
  return Math.abs(offset - Math.round(offset)) > GOAL_EPSILON;
}

// Interval counts nearest `desired` that split a whole-number range into
// whole-number chunks — the divisors of the range, up to MAX_GOAL_INTERVALS.
// Used by the goal form to suggest "20 gives you 7 per session" instead of
// leaving the user to find a clean split by trial and error. Empty when the
// range isn't a whole number (no count can make the chunks whole) or when
// `desired` already divides it.
export function wholeIntervalSuggestions(
  start: number,
  target: number,
  desired: number,
  limit = 3
): number[] {
  const range = target - start;
  if (!Number.isInteger(range) || range <= 0) return [];
  if (!Number.isInteger(desired) || desired < 1) return [];
  if (range % desired === 0) return [];
  // Counting only as high as a goal allows also keeps this quick: the form
  // runs it on every keystroke, and trying every number up to a range in the
  // billions froze the page.
  const divisors: number[] = [];
  for (let d = 1; d <= Math.min(range, MAX_GOAL_INTERVALS); d++) if (range % d === 0) divisors.push(d);
  return divisors
    .sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired) || a - b)
    .slice(0, limit)
    .sort((a, b) => a - b);
}

// Fraction of the goal done, in [0, 1].
export function goalProgress(goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'currentValue'>): number {
  const range = goal.targetValue - goal.startValue;
  if (range <= 0) return 1;
  return Math.min(Math.max((goal.currentValue - goal.startValue) / range, 0), 1);
}

// Where currentValue "should" be today for an even pace from startDate to
// dueDate. Dates are "YYYY-MM-DD" local calendar dates, same as BankTask.
export function expectedValueToday(
  goal: Pick<GoalLike, 'startValue' | 'targetValue'> & { startDate: string; dueDate: string },
  today: Date = new Date()
): number {
  const start = parseLocalDate(goal.startDate).getTime();
  const due = parseLocalDate(goal.dueDate).getTime();
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (due <= start) return goal.targetValue;
  const t = Math.min(Math.max((now - start) / (due - start), 0), 1);
  return goal.startValue + (goal.targetValue - goal.startValue) * t;
}

export type PaceStatus = { status: 'ahead' | 'on-pace' | 'behind'; delta: number };

export function paceStatus(
  goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'currentValue' | 'intervals'> & { startDate: string; dueDate: string },
  today: Date = new Date()
): PaceStatus {
  const expected = expectedValueToday(goal, today);
  const delta = goal.currentValue - expected;
  // "On pace" within half a chunk either way, so the badge isn't jittery.
  const tolerance = Math.abs(intervalSize(goal)) / 2;
  if (delta > tolerance) return { status: 'ahead', delta };
  if (delta < -tolerance) return { status: 'behind', delta };
  return { status: 'on-pace', delta };
}

type ScheduledGoal = Pick<GoalLike, 'startValue' | 'targetValue' | 'currentValue' | 'intervals' | 'isOngoing'> & {
  startDate: string;
  dueDate: string;
};

// The calendar day `days` after `date` (negative goes back), at local
// midnight. Built from the date parts so a DST change can't shift the day.
export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

// Whole calendar days from `from` to `to` (negative when `to` is earlier).
export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86_400_000);
}

// The lead in days: how many days from `today` the goal could go without any
// progress and still not be Behind (by paceStatus, tolerance included).
// Negative when it's already behind — the days of schedule it has to make up.
// Infinity when it can never fall behind: complete, or the current value
// already covers the schedule through the due date.
export function goalLeadDays(goal: ScheduledGoal, today: Date = new Date()): number {
  if (isGoalComplete(goal)) return Infinity;
  const onTrack = (days: number) => paceStatus(goal, addDays(today, days)).status !== 'behind';
  let hi = daysBetween(today, parseLocalDate(goal.dueDate));
  if (onTrack(hi)) return Infinity;
  // The day before the start the schedule asks for nothing yet, so progress
  // is never behind there (unless the start and due dates collapse).
  let lo = Math.min(daysBetween(today, parseLocalDate(goal.startDate)) - 1, hi - 1);
  if (!onTrack(lo)) return lo;
  // The expected value only grows with the date, so on-track days form a
  // prefix: binary-search its last day between lo (on track) and hi (behind).
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (onTrack(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

// The overall estimate across goals: the smallest lead, since the first goal
// to fall behind is when the plan as a whole is off schedule. Complete goals
// are skipped; null when there's nothing left to track.
export function overallLeadDays<G extends ScheduledGoal>(
  goals: G[],
  today: Date = new Date()
): { days: number; goal: G } | null {
  let worst: { days: number; goal: G } | null = null;
  for (const goal of goals) {
    if (isGoalComplete(goal)) continue;
    const days = goalLeadDays(goal, today);
    if (!worst || days < worst.days) worst = { days, goal };
  }
  return worst;
}

// Estimated work needed to catch up to today's pace, not calendar time overdue.
// Partial intervals count proportionally. Use the same tolerance as the badge.
export function goalTimeBehindSeconds(
  goal: Pick<GoalLike, 'startValue' | 'targetValue' | 'currentValue' | 'intervals' | 'isOngoing'> & {
    startDate: string; dueDate: string; intervalSeconds: number;
  },
  today: Date = new Date()
): number {
  if (isGoalComplete(goal)) return 0;
  const size = intervalSize(goal);
  if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(goal.intervalSeconds) || goal.intervalSeconds <= 0) return 0;
  const pace = paceStatus(goal, today);
  if (pace.status !== 'behind') return 0;
  const seconds = (-pace.delta / size) * goal.intervalSeconds;
  return Number.isFinite(seconds) ? seconds : 0;
}

export function formatTimeBehind(seconds: number): string {
  // Round only for display, after summing, and keep small backlogs visible.
  const minutes = Math.ceil(Math.max(0, seconds) / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours > 0 ? `${hours}h${remainder ? ` ${remainder}m` : ''}` : `${minutes}m`;
}

// Preserve an explicitly chosen date (validated by the API schema). Older
// clients that omit it retain the server-date fallback.
export function goalStartDate(clientDate: string | undefined, now: Date = new Date()): string {
  return clientDate ?? now.toISOString().slice(0, 10);
}

export function todayLocalDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
