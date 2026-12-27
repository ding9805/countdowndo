'use client';

import React, { useEffect, useState } from 'react';
import { Goal } from '@/lib/types';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { checkpointIntervals, formatGoalValue, nextCheckpointDefaults, todayLocalDateString } from '@/lib/goal-utils';

interface NextCheckpointDialogProps {
  goal: Goal | null;
  onClose: () => void;
  // Resolves to whether it was saved; the dialog stays open if not.
  onSubmit: (goal: Goal, checkpoint: { targetValue: number; startDate: string; dueDate: string }) => Promise<boolean>;
}

export function NextCheckpointDialog({ goal, onClose, onSubmit }: NextCheckpointDialogProps) {
  const [targetValue, setTargetValue] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [suggested, setSuggested] = useState<{ dueDate: string; days: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!goal) return;
    const defaults = nextCheckpointDefaults(goal);
    setTargetValue(String(defaults.targetValue));
    setDueDate(defaults.dueDate);
    setSuggested(defaults);
  }, [goal]);

  const today = todayLocalDateString();
  const target = parseFloat(targetValue);
  const validTarget = !!goal && Number.isFinite(target) && target > goal.currentValue;
  const validDate = !!dueDate && dueDate >= today;
  const intervals = goal && validTarget ? checkpointIntervals(goal, target) : null;
  const chunk = goal && intervals ? (target - goal.targetValue) / intervals : null;

  const handleSubmit = async () => {
    if (!goal || !validTarget || !validDate || submitting) return;
    setSubmitting(true);
    try {
      if (await onSubmit(goal, { targetValue: target, startDate: todayLocalDateString(), dueDate })) onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={!!goal} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        {goal && (
          <>
            <DialogHeader>
              <DialogTitle>Next checkpoint</DialogTitle>
              <DialogDescription className="break-words">
                {goal.name} reached its checkpoint of {formatGoalValue(goal.targetValue)} and is now at {formatGoalValue(goal.currentValue)} {goal.unit}.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <label htmlFor="checkpoint-target" className="text-xs text-muted-foreground mb-1.5 block">Reach ({goal.unit})</label>
                <Input
                  id="checkpoint-target"
                  type="number"
                  inputMode="decimal"
                  value={targetValue}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTargetValue(e.target.value)}
                  className="bg-secondary/60 border-border/50"
                />
                {!validTarget ? (
                  <p className="text-[11px] text-destructive mt-1.5">Must be above {formatGoalValue(goal.currentValue)}.</p>
                ) : chunk !== null && (
                  <p className="text-xs text-muted-foreground mt-1.5">
                    {intervals} session{intervals === 1 ? '' : 's'} of {Number.isInteger(chunk) ? '' : '~'}{formatGoalValue(chunk)} {goal.unit}, counted from {formatGoalValue(goal.targetValue)}.
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="checkpoint-date" className="text-xs text-muted-foreground mb-1.5 block">By</label>
                <input
                  id="checkpoint-date"
                  type="date"
                  min={today}
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full min-w-0 bg-secondary/60 border border-border/50 rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary/50 [color-scheme:light] dark:[color-scheme:dark]"
                />
                {!validDate ? (
                  <p className="text-[11px] text-destructive mt-1.5">Pick today or a later date.</p>
                ) : suggested && dueDate === suggested.dueDate && (
                  <p className="text-xs text-muted-foreground mt-1.5">
                    Suggested: {suggested.days} day{suggested.days === 1 ? '' : 's'} from today, the same length as your last checkpoint.
                  </p>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button
                onClick={handleSubmit}
                disabled={submitting || !validTarget || !validDate}
                className="bg-primary hover:bg-primary/90 text-primary-foreground"
              >
                Set checkpoint
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
