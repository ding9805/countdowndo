// Fixed palette of 5 task colours
export const TASK_COLORS = [
  { id: 'orange',  hex: '#F97316', label: 'Orange' },
  { id: 'blue',    hex: '#3B82F6', label: 'Blue' },
  { id: 'green',   hex: '#22C55E', label: 'Green' },
  { id: 'purple',  hex: '#A855F7', label: 'Purple' },
  { id: 'pink',    hex: '#EC4899', label: 'Pink' },
] as const;

export type TaskColorId = typeof TASK_COLORS[number]['id'];

// Most completion-log entries one POST /api/completion-log may carry. Lives
// here rather than in lib/schemas so the client can use it without bundling zod.
export const MAX_COMPLETION_LOG_BATCH = 100;

export interface Task {
  id: string;
  name: string;
  durationSeconds: number;
  cumulativeSeconds: number;
  isDone: boolean;
  doneAt: number | null; // timestamp when marked done
  bonusSeconds: number; // extra seconds received from early completion of previous tasks
  color: TaskColorId;
  // The completion-log entry created when this task was marked done, so
  // un-marking it can retract that entry instead of leaving a duplicate
  // behind if it's marked done again later.
  completionLogId?: string | null;
  // Whether marking this task done actually moved its goal forward — not for
  // a copy marked done after the goal was already complete — so un-marking
  // it only rolls back a step that happened. Unset until the step answers.
  goalAdvanced?: boolean | null;
  // If this task was imported from the task bank, track its bank ID and whether
  // it's one-off so we can delete it from the bank if completed or removed
  bankTaskId?: string | null;
  isOneOffBankTask?: boolean;
}

export interface BankTask {
  id: string;
  name: string;
  durationSeconds: number;
  color: TaskColorId;
  tags: string[];
  isOneOff: boolean;
  dueDate: string | null;
  // Soft-delete marker: set while a one-off is checked done in a running
  // session (hidden from bank views), cleared on uncheck, row hard-deleted at
  // session end. GET /api/task-bank filters these out, so it's rarely seen.
  completedAt?: string | null;
  // The goal this is the cursor task of, if any. Set by GET /api/task-bank
  // and the bank-task PUT; a goal's task can't be made one-off.
  goalId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Goal {
  id: string;
  name: string;
  unit: string;
  startValue: number;
  targetValue: number;
  currentValue: number;
  intervals: number;
  intervalSeconds: number;
  color: TaskColorId;
  tags: string[];
  startDate: string; // "YYYY-MM-DD"
  dueDate: string;   // "YYYY-MM-DD"
  completedAt: string | null;
  // Never completes: target and dates are the current checkpoint's.
  isOngoing: boolean;
  // Where it began, once a later checkpoint has moved startValue.
  firstStartValue: number | null;
  // Cursor bank task id; null when the goal is complete or the task was
  // deleted from the bank directly (orphaned — the UI offers "Regenerate").
  bankTaskId: string | null;
  lastBankTaskId: string | null;
  createdAt: string;
  updatedAt: string;
}

// A task picked from the bank to drop into a session. `name` overrides
// bankTask.name when non-nil — repeated adds of a goal's cursor task use it to
// label each copy with the next interval chunk (10→20, then 20→30, …).
export interface PickedBankTask {
  bankTask: BankTask;
  name?: string;
}

export interface BankTaskTemplate {
  id: string;
  name: string;
  durationSeconds: number;
  color: TaskColorId;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type SessionState = 'idle' | 'running' | 'paused';
export type SessionMode = 'continuous';
export type TaskOrder = 'desc' | 'asc';
export type TaskBankSortMode = 'recent' | 'due' | 'alpha' | 'tag' | 'color';

export function getTaskColorHex(colorId: TaskColorId | string | undefined): string {
  const found = TASK_COLORS.find((c) => c.id === colorId);
  return found?.hex ?? TASK_COLORS[0].hex;
}
