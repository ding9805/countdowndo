'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Goal } from '@/lib/types';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { GoalHistoryEntry, GoalHistoryStats, PACE_WINDOW_DAYS, goalHistoryStats } from '@/lib/goal-history';
import { formatGoalValue, goalFloor, isGoalComplete, isTargetReached, todayLocalDateString } from '@/lib/goal-utils';
import { formatDueDate } from '@/lib/task-bank-utils';
import { formatDuration } from '@/lib/timer-utils';

interface GoalStatsDialogProps {
  goal: Goal | null;
  today: Date;
  onClose: () => void;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="glass-card rounded-xl p-3 text-center min-w-0">
      <p className="text-lg font-bold text-foreground tabular-nums">{value}</p>
      <p className="text-[11px] text-muted-foreground">{label}</p>
    </div>
  );
}

function Forecast({ goal, stats, today }: { goal: Goal; stats: GoalHistoryStats; today: Date }) {
  const due = formatDueDate(goal.dueDate, today);
  const late = stats.daysLate ?? 0;
  const title = goal.isOngoing ? 'Predicted checkpoint' : 'Predicted finish';
  const dueLabel = goal.isOngoing ? 'checkpoint date' : 'due date';
  return (
    <section aria-label={title} className="glass-card rounded-xl p-4">
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      {stats.finishDate ? (
        <>
          <p className={`mt-1 text-2xl font-semibold ${late > 0 ? 'text-destructive' : 'text-green-600 dark:text-green-400'}`}>
            {formatDueDate(todayLocalDateString(stats.finishDate), today)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {late === 0
              ? `Right on your ${dueLabel} (${due}).`
              : `${plural(Math.abs(late), 'day')} ${late > 0 ? 'after' : 'before'} your ${dueLabel} (${due}).`}
          </p>
        </>
      ) : (
        <p className="mt-1 text-sm text-foreground">
          {isTargetReached(goal)
            ? 'Checkpoint reached. Set the next one to get a new prediction.'
            : stats.taskCount === 0
            ? 'Complete one of its tasks in a session to get a prediction.'
            : stats.perDay === 0
              ? 'No tasks completed in the last 4 weeks, so there is no pace to predict from.'
              : 'More than 10 years away at your current pace.'}
        </p>
      )}
      <dl className="mt-3 space-y-1 text-xs">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Your pace</dt>
          <dd className="text-foreground tabular-nums">{formatGoalValue(stats.perDay * 7)} {goal.unit} a week</dd>
        </div>
        {stats.neededPerDay !== null && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Needed to {goal.isOngoing ? 'get there' : 'finish'} on time</dt>
            {/* With under a week left, a weekly rate would exceed what's left to do. */}
            <dd className="text-foreground tabular-nums">
              {stats.neededPerDay * 7 > goal.targetValue - goal.currentValue
                ? `${formatGoalValue(stats.neededPerDay)} ${goal.unit} a day`
                : `${formatGoalValue(stats.neededPerDay * 7)} ${goal.unit} a week`}
            </dd>
          </div>
        )}
      </dl>
      <p className="mt-3 text-[11px] text-muted-foreground">
        Pace is your average over the last {PACE_WINDOW_DAYS / 7} weeks, or since your first task if that&apos;s more recent.
      </p>
    </section>
  );
}

export function GoalStatsDialog({ goal, today, onClose }: GoalStatsDialogProps) {
  const [entries, setEntries] = useState<GoalHistoryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const goalId = goal?.id;

  useEffect(() => {
    setEntries(null);
    setFailed(false);
    if (!goalId) return;
    let stale = false;
    (async () => {
      try {
        const res = await fetch(`/api/completion-log?goalId=${encodeURIComponent(goalId)}`);
        if (!res.ok) throw new Error(`Goal history failed with ${res.status}`);
        const data = await res.json();
        if (!stale) setEntries(data);
      } catch (e) {
        console.error('Failed to load goal history:', e);
        if (!stale) setFailed(true);
      }
    })();
    return () => { stale = true; };
  }, [goalId]);

  const stats = useMemo(
    () => (goal && entries ? goalHistoryStats(goal, entries, today) : null),
    [goal, entries, today]
  );
  const progress = goal ? goal.currentValue - goalFloor(goal) : 0;

  return (
    <Dialog open={!!goal} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        {goal && (
          <>
            <DialogHeader>
              <DialogTitle className="break-words pr-6">{goal.name}</DialogTitle>
              <DialogDescription>
                {formatGoalValue(goal.currentValue)} / {formatGoalValue(goal.targetValue)} {goal.unit}
                {isGoalComplete(goal) && ' · Complete'}
              </DialogDescription>
            </DialogHeader>
            {failed ? (
              <p className="text-sm text-destructive py-6 text-center">Couldn&apos;t load this goal&apos;s history. Close and try again.</p>
            ) : !stats || !entries ? (
              <p className="text-sm text-muted-foreground py-6 text-center">Loading…</p>
            ) : (
              <div className="space-y-4 min-w-0">
                <div className="grid grid-cols-3 gap-2">
                  <Stat value={formatDuration(stats.totalSeconds)} label="time spent" />
                  <Stat value={String(stats.taskCount)} label={stats.taskCount === 1 ? 'task done' : 'tasks done'} />
                  <Stat value={String(stats.daysWorked)} label={stats.daysWorked === 1 ? 'day worked' : 'days worked'} />
                </div>
                {!isGoalComplete(goal) && <Forecast goal={goal} stats={stats} today={today} />}
                {progress - stats.trackedAmount > 0.05 && (
                  <p className="text-xs text-muted-foreground">
                    History covers {formatGoalValue(stats.trackedAmount)} of the {formatGoalValue(progress)} {goal.unit} done.
                    The rest was entered by hand or isn&apos;t linked to this goal.
                  </p>
                )}
                {entries.length > 0 && (
                  <section aria-label="Completed tasks">
                    <h3 className="text-sm font-medium text-muted-foreground mb-2">Completed tasks</h3>
                    <ul className="max-h-52 overflow-y-auto divide-y divide-border/30 rounded-xl border border-border/30">
                      {entries.map((entry) => (
                        <li key={entry.id} className="flex items-center gap-3 px-3 py-2 text-xs">
                          <span className="flex-1 min-w-0 truncate text-foreground" title={entry.taskName}>{entry.taskName}</span>
                          <span className="shrink-0 text-muted-foreground">{formatDuration(entry.durationSeconds)}</span>
                          <span className="shrink-0 text-muted-foreground">
                            {formatDueDate(todayLocalDateString(new Date(entry.completedAt)), today)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
