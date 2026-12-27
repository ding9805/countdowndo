// Pure helpers that turn a goal's completion-log entries into time spent,
// actual pace and a predicted finish date. No Prisma or browser APIs, so the
// goal view, the link-history script and the tests can all use them.
import { addDays, daysBetween, intervalSize, isTargetReached } from '@/lib/goal-utils';
import type { GoalLike } from '@/lib/goal-utils';

export interface GoalHistoryEntry {
  id: string;
  taskName: string;
  durationSeconds: number;
  completedAt: string;
}

// Pace looks at the last four weeks, so it follows how fast you work now.
export const PACE_WINDOW_DAYS = 28;
// A goal's first days are averaged over at least a week: one busy first day
// isn't a pace to extrapolate from.
const MIN_PACE_DAYS = 7;
// Past this a predicted date says nothing useful.
const MAX_FORECAST_DAYS = 3650;

// Splits a generated task name, "<goal>: 10–20 <unit>", into its parts. Null
// for any other name.
export function parseCursorTaskName(
  taskName: string
): { goalName: string; from: number; to: number; unit: string } | null {
  const match = /^(.+): (-?\d+(?:\.\d+)?)–(-?\d+(?:\.\d+)?) (.+)$/.exec(taskName);
  if (!match) return null;
  return { goalName: match[1], from: Number(match[2]), to: Number(match[3]), unit: match[4] };
}

// How much of the goal an entry covered: the range in its name, or one
// interval if it was renamed by hand.
export function entryAmount(entry: Pick<GoalHistoryEntry, 'taskName'>, goal: GoalLike): number {
  const parsed = parseCursorTaskName(entry.taskName);
  if (parsed && parsed.unit === goal.unit && parsed.to > parsed.from) return parsed.to - parsed.from;
  return intervalSize(goal);
}

export interface GoalHistoryStats {
  totalSeconds: number;
  taskCount: number;
  daysWorked: number;
  // Progress the entries account for. Less than the goal's own progress when
  // some was typed in, or done before entries were linked to goals.
  trackedAmount: number;
  firstEntry: Date | null;
  // Average over the pace window, idle days included. 0 with no recent work.
  perDay: number;
  // Null when the target is reached, or when the pace gives no usable date.
  finishDate: Date | null;
  // Finish date minus due date: positive is late, negative early.
  daysLate: number | null;
  // What finishing on the due date takes from today on, today included. Null
  // once reached or overdue.
  neededPerDay: number | null;
}

export function goalHistoryStats(
  goal: GoalLike & { dueDate: string },
  entries: GoalHistoryEntry[],
  today: Date = new Date()
): GoalHistoryStats {
  let totalSeconds = 0;
  let trackedAmount = 0;
  let recentAmount = 0;
  let firstEntry: Date | null = null;
  const days = new Set<string>();
  for (const entry of entries) {
    const at = new Date(entry.completedAt);
    const amount = entryAmount(entry, goal);
    totalSeconds += entry.durationSeconds;
    trackedAmount += amount;
    if (daysBetween(at, today) < PACE_WINDOW_DAYS) recentAmount += amount;
    days.add(at.toDateString());
    if (!firstEntry || at < firstEntry) firstEntry = at;
  }

  const sinceFirst = firstEntry ? daysBetween(firstEntry, today) + 1 : 0;
  const perDay = recentAmount / Math.min(PACE_WINDOW_DAYS, Math.max(MIN_PACE_DAYS, sinceFirst));

  const reached = isTargetReached(goal);
  const remaining = goal.targetValue - goal.currentValue;
  const [y, m, d] = goal.dueDate.split('-').map(Number);
  const due = new Date(y, m - 1, d);

  let finishDate: Date | null = null;
  if (!reached && perDay > 0) {
    // The epsilon keeps 70 / 10 from becoming 8 days through rounding dust.
    const daysToGo = Math.ceil(remaining / perDay - 1e-9);
    if (daysToGo <= MAX_FORECAST_DAYS) finishDate = addDays(today, daysToGo);
  }
  const daysLeft = daysBetween(today, due) + 1;

  return {
    totalSeconds,
    taskCount: entries.length,
    daysWorked: days.size,
    trackedAmount,
    firstEntry,
    perDay,
    finishDate,
    daysLate: finishDate ? daysBetween(due, finishDate) : null,
    neededPerDay: !reached && daysLeft > 0 ? remaining / daysLeft : null,
  };
}

// The goal an unlinked entry belongs to, going by its generated name. Aliases
// map a goal's former name to its current one. Null if no goal, or more than
// one, fits.
export function matchEntryToGoal<G extends { name: string; unit: string }>(
  taskName: string,
  goals: G[],
  aliases: Record<string, string> = {}
): G | null {
  const parsed = parseCursorTaskName(taskName);
  if (!parsed) return null;
  const byName = (name: string) => goals.filter((g) => g.name === name && g.unit === parsed.unit);
  let matches = byName(parsed.goalName);
  if (matches.length === 0) matches = byName(aliases[parsed.goalName]);
  return matches.length === 1 ? matches[0] : null;
}
