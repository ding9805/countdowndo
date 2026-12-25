// Links completion-log entries saved before entries recorded their goal, going
// by the generated task name ("<goal>: 10–20 <unit>"). Only fills in empty
// links, and only reports what it would do unless run with --apply.
//
//   npx tsx --require dotenv/config scripts/link-history-to-goals.ts \
//     --alias "Former goal name=Current goal name" [--apply]
import { PrismaClient } from '@prisma/client';
import { matchEntryToGoal, parseCursorTaskName } from '../lib/goal-history';

async function main() {
  const args = process.argv.slice(2);
  const aliases: Record<string, string> = {};
  let apply = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--apply') apply = true;
    else if (args[i] === '--alias' && args[i + 1]?.includes('=')) {
      const [from, ...to] = args[++i].split('=');
      aliases[from] = to.join('=');
    } else throw new Error(`Unexpected argument: ${args[i]}`);
  }

  const prisma = new PrismaClient();
  try {
    const goals = await prisma.goal.findMany({ select: { id: true, userId: true, name: true, unit: true } });
    const logs = await prisma.completionLog.findMany({
      where: { goalId: null, userId: { in: Array.from(new Set(goals.map((g) => g.userId))) } },
      select: { id: true, userId: true, taskName: true },
    });
    const idsByGoal = new Map<string, string[]>();
    // Goal-style names that fit no goal: a former name to pass as --alias, or
    // a goal that's been deleted.
    const unknownNames = new Map<string, number>();
    for (const log of logs) {
      const goal = matchEntryToGoal(log.taskName, goals.filter((g) => g.userId === log.userId), aliases);
      if (goal) {
        idsByGoal.set(goal.id, [...(idsByGoal.get(goal.id) ?? []), log.id]);
        continue;
      }
      const name = parseCursorTaskName(log.taskName)?.goalName;
      if (name) unknownNames.set(name, (unknownNames.get(name) ?? 0) + 1);
    }
    let matched = 0;
    for (const goal of goals) {
      const ids = idsByGoal.get(goal.id) ?? [];
      if (ids.length === 0) continue;
      matched += ids.length;
      console.log(`${goal.name}: ${ids.length}`);
    }
    console.log(`${matched} of ${logs.length} unlinked entries match a goal.`);
    unknownNames.forEach((count, name) => console.log(`No goal called "${name}": ${count}`));
    if (!apply) {
      console.log('Dry run: nothing changed. Add --apply to link them.');
      return;
    }
    const results = await prisma.$transaction(
      Array.from(idsByGoal, ([goalId, ids]) =>
        prisma.completionLog.updateMany({ where: { id: { in: ids }, goalId: null }, data: { goalId } }))
    );
    console.log(`Linked ${results.reduce((sum, r) => sum + r.count, 0)} entries.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
