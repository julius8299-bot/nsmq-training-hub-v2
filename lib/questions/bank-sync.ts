import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { prepareQuestion } from "./editing";

const RIDDLE_POINTS = [5, 4, 3, 3, 3];
const DIFFICULTY_VALUES = new Set(["EASY", "MEDIUM", "HARD", "NSMQ_FINAL_LEVEL"]);
export type BankRow = Record<string, unknown> & { importKey: string; visibility: "AI_CHECKED" | "PENDING_REVIEW" | "LEGACY_SHORTCUT" };

/**
 * Better shortcuts for the original site questions (importKey "legacy/<fingerprint>"). Only the teaching fields
 * change: question, answer and status stay exactly as they are, on every identical copy that no coach has touched.
 */
async function upgradeLegacy(db: PrismaClient, row: BankRow) {
  const fingerprint = row.importKey.slice("legacy/".length);
  const text = (key: string) => typeof row[key] === "string" && (row[key] as string).trim() ? (row[key] as string).trim() : undefined;
  const graded = {
    ...(typeof row.difficulty === "string" && DIFFICULTY_VALUES.has(row.difficulty) && { difficulty: row.difficulty }),
    ...(typeof row.timeLimitSeconds === "number" && { timeLimitSeconds: row.timeLimitSeconds }),
  };
  const data = { shortcutSolution: text("shortcutSolution"), fullSolution: text("fullSolution"), commonTrap: text("commonTrap"), reviewerNote: text("reviewerNote") ?? null, ...graded };
  if (!data.shortcutSolution) return 0;
  const changed = [{ NOT: { shortcutSolution: data.shortcutSolution } },
    ...(graded.difficulty ? [{ NOT: { difficulty: graded.difficulty } }] : []),
    ...(graded.timeLimitSeconds ? [{ NOT: { timeLimitSeconds: graded.timeLimitSeconds } }] : [])];
  const result = await db.question.updateMany({
    where: { seedKey: { startsWith: fingerprint + "#" }, reviewStatus: "LEGACY_UNREVIEWED", pendingEditJson: null, archivedAt: null, OR: changed },
    data,
  });
  return result.count;
}

/**
 * Loads the question bank at deploy time. Rows are matched by importKey (the same key Coach Tools uploads use),
 * so this and manual uploads never duplicate each other. Coach decisions always win: questions a coach has
 * approved, rejected, edited or archived are never overwritten. Only adds or updates; never deletes.
 */
export async function syncBank(db: PrismaClient, rows: BankRow[], log: (message: string) => void = console.log) {
  const tally = { created: 0, updated: 0, regraded: 0, unchanged: 0, keptCoachVersion: 0, invalid: 0, legacyCopiesImproved: 0 };
  for (const row of rows.filter((item) => item.visibility === "LEGACY_SHORTCUT")) tally.legacyCopiesImproved += await upgradeLegacy(db, row);
  rows = rows.filter((item) => item.visibility !== "LEGACY_SHORTCUT");
  for (let start = 0; start < rows.length; start += 400) {
    const chunk = rows.slice(start, start + 400);
    const keys = chunk.map((row) => "import:" + row.importKey);
    const existing = new Map((await db.question.findMany({
      where: { seedKey: { in: keys } },
      select: { id: true, seedKey: true, reviewStatus: true, archivedAt: true, pendingEditJson: true, revision: true, shortcutSolution: true, answer: true, questionText: true, preamble: true, difficulty: true, timeLimitSeconds: true },
    })).map((row) => [row.seedKey!, row]));
    const newQuestions: Record<string, unknown>[] = [];
    const newClues: { questionId: string; clueNumber: number; clueText: string; points: number }[] = [];
    const regraded = new Map<string, string[]>();
    for (const row of chunk) {
      let prepared;
      try { prepared = prepareQuestion(row); } catch { tally.invalid += 1; continue; }
      const seedKey = "import:" + row.importKey;
      const current = existing.get(seedKey);
      const status = row.visibility;
      const clues = prepared.clues.length
        ? { create: prepared.clues.map((clueText, index) => ({ clueNumber: index + 1, clueText, points: RIDDLE_POINTS[index] })) } : undefined;
      if (!current) {
        // Batched inserts with deterministic ids: the database is far from the build server, so round trips matter.
        const id = "qb_" + createHash("sha256").update(seedKey).digest("hex").slice(0, 24);
        newQuestions.push({ ...prepared.fields, id, seedKey, reviewStatus: status, isPrivateOnly: status !== "AI_CHECKED" });
        prepared.clues.forEach((clueText, index) => newClues.push({ questionId: id, clueNumber: index + 1, clueText, points: RIDDLE_POINTS[index] }));
        tally.created += 1; continue;
      }
      // APPROVED/REJECTED/archived, or a pending coach edit: a person has decided, so leave it alone.
      if (current.archivedAt || current.pendingEditJson || !["PENDING_REVIEW", "AI_CHECKED"].includes(current.reviewStatus)) { tally.keptCoachVersion += 1; continue; }
      const sameContent = current.reviewStatus === status && current.shortcutSolution === prepared.fields.shortcutSolution
        && current.answer === prepared.fields.answer && current.questionText === prepared.fields.questionText
        && (current.preamble ?? null) === (prepared.fields.preamble ?? null);
      const sameGrade = current.difficulty === prepared.fields.difficulty && current.timeLimitSeconds === prepared.fields.timeLimitSeconds;
      if (sameContent && sameGrade) { tally.unchanged += 1; continue; }
      if (sameContent) {
        // Only the difficulty or time limit changed: batch these (thousands at once after a re-grade) instead of one write each.
        const bucket = `${prepared.fields.difficulty}|${prepared.fields.timeLimitSeconds}`;
        (regraded.get(bucket) ?? regraded.set(bucket, []).get(bucket)!).push(current.id);
        tally.regraded += 1; continue;
      }
      await db.$transaction([
        db.riddleClue.deleteMany({ where: { questionId: current.id } }),
        db.question.update({ where: { id: current.id }, data: {
          ...prepared.fields, reviewStatus: status, isPrivateOnly: status !== "AI_CHECKED", revision: { increment: 1 }, riddleClues: clues,
        } }),
      ]);
      tally.updated += 1;
    }
    for (const [bucket, ids] of regraded) {
      const [difficulty, seconds] = bucket.split("|");
      await db.question.updateMany({ where: { id: { in: ids } }, data: { difficulty, timeLimitSeconds: Number(seconds) } });
    }
    if (newQuestions.length) {
      await db.question.createMany({ data: newQuestions as never });
      if (newClues.length) await db.riddleClue.createMany({ data: newClues });
    }
    log(`  bank: ${Math.min(start + 400, rows.length)} / ${rows.length}`);
  }
  return tally;
}
