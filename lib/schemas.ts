import { z } from 'zod';
import { TASK_COLORS, MAX_COMPLETION_LOG_BATCH } from '@/lib/types';
import { MAX_GOAL_INTERVALS } from '@/lib/goal-utils';

// Shared validation for the state-bearing APIs (active-session, completion-log,
// task-bank). Centralized so every route enforces the same shape/bounds instead
// of each hand-rolling its own ad-hoc checks — and so a hostile or buggy client
// can't persist unbounded arrays or malformed rows that crash the UI on load.

const TASK_COLOR_IDS = TASK_COLORS.map((c) => c.id) as [string, ...string[]];
export const taskColorSchema = z.enum(TASK_COLOR_IDS);

const MAX_NAME_LENGTH = 200;
const MAX_TASKS_PER_SESSION = 500;
const MAX_SOUND_PLAYED = 500;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 50;
const MAX_DURATION_SECONDS = 24 * 60 * 60; // 24h ceiling — generous, but not unbounded

const dueDateSchema = z.string().date();

const nameSchema = z.string().trim().min(1).max(MAX_NAME_LENGTH);
const durationSchema = z.number().finite().positive().max(MAX_DURATION_SECONDS);
const tagsSchema = z.array(z.string().trim().min(1).max(MAX_TAG_LENGTH)).max(MAX_TAGS);

// Mirrors the client-side Task interface in lib/types.ts.
export const taskSchema = z.object({
  id: z.string().min(1),
  name: z.string().max(MAX_NAME_LENGTH), // not trimmed/min(1) here: an in-progress session task can be blank mid-edit
  durationSeconds: z.number().finite().nonnegative().max(MAX_DURATION_SECONDS),
  cumulativeSeconds: z.number().finite(),
  isDone: z.boolean(),
  doneAt: z.number().finite().nullable(),
  bonusSeconds: z.number().finite(),
  color: taskColorSchema,
  completionLogId: z.string().nullable().optional(),
  goalAdvanced: z.boolean().nullable().optional(),
  bankTaskId: z.string().nullable().optional(),
  isOneOffBankTask: z.boolean().optional(),
});

export const activeSessionPayloadSchema = z.object({
  tasks: z.array(taskSchema).max(MAX_TASKS_PER_SESSION).default([]),
  sessionState: z.enum(['idle', 'running', 'paused']).default('running'),
  sessionMode: z.literal('continuous').default('continuous'),
  sessionStartMs: z.number().finite().default(() => Date.now()),
  pausedElapsed: z.number().finite().default(0),
  sessionTotalSeconds: z.number().finite().default(0),
  soundPlayed: z.array(z.string()).max(MAX_SOUND_PLAYED).default([]),
  // The updatedAt (as an ISO string) of the row this client last saw. Lets the
  // server detect and reject a write that would silently clobber a change
  // made by another device/tab since — see the optimistic-concurrency check
  // in app/api/active-session/route.ts.
  lastKnownUpdatedAt: z.string().datetime({ offset: true }).nullable().optional(),
});

const completionLogEntrySchema = z.object({
  name: nameSchema,
  durationSeconds: durationSchema,
  completedAt: z.string().datetime({ offset: true }).optional(),
  color: taskColorSchema.optional(),
  // Lets the server find the goal the work counted towards.
  bankTaskId: z.string().nullable().optional(),
});

export const completionLogPayloadSchema = z.object({
  tasks: z.array(completionLogEntrySchema).min(1).max(MAX_COMPLETION_LOG_BATCH),
});

// Shared by BankTask and BankTaskTemplate — same shape on both create and update
// (fields optional on update, since PUT there only patches what's provided).
export const bankTaskCreateSchema = z.object({
  name: nameSchema,
  durationSeconds: durationSchema,
  color: taskColorSchema.optional(),
  tags: tagsSchema.optional(),
  isOneOff: z.boolean().optional().default(false),
  dueDate: dueDateSchema.nullable().optional(),
});

export const bankTaskUpdateSchema = z.object({
  name: nameSchema.optional(),
  durationSeconds: durationSchema.optional(),
  color: taskColorSchema.optional(),
  tags: tagsSchema.optional(),
  isOneOff: z.boolean().optional(),
  dueDate: dueDateSchema.nullable().optional(),
});

// Session-end sweep. Bounded by the session task cap (not the completion-log
// batch cap) since a session can complete up to that many bank tasks. An empty
// list is allowed: the sweep also restores stray soft-deleted rows, which is
// worth doing even when nothing was completed.
export const completeOneOffBankTasksSchema = z.object({
  bankTaskIds: z.array(z.string().min(1)).max(MAX_TASKS_PER_SESSION),
});

// Check-off/uncheck soft-delete toggle for one-off bank tasks mid-session.
export const checkOneOffBankTasksSchema = z.object({
  bankTaskIds: z.array(z.string().min(1)).min(1).max(MAX_TASKS_PER_SESSION),
  done: z.boolean(),
});

// Goals. Values are bounded so a hostile client can't store absurd numbers
// that break the derived interval math or the progress UI.
const MAX_UNIT_LENGTH = 30;
const goalValueSchema = z.number().finite().min(-1e9).max(1e9);
const goalIntervalsSchema = z.number().int().min(1).max(MAX_GOAL_INTERVALS);

export const goalCreateSchema = z
  .object({
    name: nameSchema,
    unit: z.string().trim().min(1).max(MAX_UNIT_LENGTH),
    startValue: goalValueSchema,
    targetValue: goalValueSchema,
    intervals: goalIntervalsSchema,
    intervalSeconds: durationSchema,
    color: taskColorSchema.optional(),
    tags: tagsSchema.optional(),
    dueDate: dueDateSchema,
    // Optional for older clients; new clients allow an explicit start date.
    startDate: z.string().date().optional(),
    isOngoing: z.boolean().optional().default(false),
  })
  .refine((g) => g.targetValue > g.startValue, {
    message: 'Target must be greater than the starting value',
    path: ['targetValue'],
  });

export const goalUpdateSchema = z.object({
  name: nameSchema.optional(),
  unit: z.string().trim().min(1).max(MAX_UNIT_LENGTH).optional(),
  startValue: goalValueSchema.optional(),
  targetValue: goalValueSchema.optional(),
  currentValue: goalValueSchema.optional(),
  intervals: goalIntervalsSchema.optional(),
  intervalSeconds: durationSchema.optional(),
  color: taskColorSchema.optional(),
  tags: tagsSchema.optional(),
  startDate: z.string().date().optional(),
  dueDate: dueDateSchema.optional(),
  isOngoing: z.boolean().optional(),
});

// The next checkpoint of an ongoing goal. startDate is the client's local
// today; the starting value and interval count follow from the last checkpoint.
export const goalCheckpointSchema = z
  .object({
    targetValue: goalValueSchema,
    startDate: z.string().date(),
    dueDate: dueDateSchema,
  })
  .refine((c) => c.startDate <= c.dueDate, {
    message: 'Checkpoint date must be on or after the start date',
    path: ['dueDate'],
  });

// Session-engine step for a goal-linked bank task. Resolved server-side by the
// unique bankTaskId, so it's safe to call for any bank-linked task — non-goal
// tasks are a no-op (same trust model as check-one-offs).
export const goalStepSchema = z.object({
  bankTaskId: z.string().min(1),
  direction: z.enum(['advance', 'retreat']),
});

// Shared by signup and password reset. bcrypt truncates at 72 UTF-8 bytes,
// so a character limit alone would silently discard multibyte suffixes.
export const passwordSchema = z
  .string({ required_error: 'Password is required', invalid_type_error: 'Password must be a string' })
  .min(6, 'Password must be at least 6 characters')
  .refine((password) => password.length <= 72 && Buffer.byteLength(password, 'utf8') <= 72, {
    message: 'Password must be at most 72 bytes (some characters use more than one byte)',
  });

// Signup input. Caps lengths so arbitrarily large strings can't be stored
// verbatim (254 is the practical email max per RFC 5321).
export const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email('Please enter a valid email address').max(254),
  password: passwordSchema,
  name: z.string().trim().max(100).optional().nullable(),
});

// Formats a ZodError into a single readable message for API error responses.
export function formatZodError(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) return 'Invalid request';
  const path = first.path.join('.');
  return path ? `${path}: ${first.message}` : first.message;
}
