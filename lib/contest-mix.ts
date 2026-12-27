export type ContestDifficulty = "STANDARD" | "BEGINNER" | "ADVANCED";

export const CONTEST_DIFFICULTY_LABELS: Record<ContestDifficulty, string> = {
  STANDARD: "Standard NSMQ Mix",
  BEGINNER: "Beginner Contest",
  ADVANCED: "Advanced Contest",
};

export const CONTEST_TARGETS: Record<string, number> = {
  ROUND_ONE: 6,
  SPEED_RACE: 10,
  PROBLEM_OF_THE_DAY: 1,
  TRUE_FALSE: 6,
  RIDDLE: 5,
};

export const CONTEST_MIX: Record<
  ContestDifficulty,
  Record<string, Partial<Record<string, number>>>
> = {
  STANDARD: {
    ROUND_ONE: { EASY: 1, MEDIUM: 2, HARD: 2, NSMQ_FINAL_LEVEL: 1 },
    SPEED_RACE: { EASY: 2, MEDIUM: 4, HARD: 4 },
    PROBLEM_OF_THE_DAY: { HARD: 2, NSMQ_FINAL_LEVEL: 2 },
    TRUE_FALSE: { MEDIUM: 2, HARD: 2, NSMQ_FINAL_LEVEL: 2 },
    RIDDLE: { HARD: 2, NSMQ_FINAL_LEVEL: 3 },
  },
  BEGINNER: {
    ROUND_ONE: { EASY: 2, MEDIUM: 3, HARD: 1 },
    SPEED_RACE: { EASY: 4, MEDIUM: 4, HARD: 2 },
    PROBLEM_OF_THE_DAY: { HARD: 2 },
    TRUE_FALSE: { EASY: 2, MEDIUM: 3, HARD: 1 },
    RIDDLE: { MEDIUM: 2, HARD: 3 },
  },
  ADVANCED: {
    ROUND_ONE: { MEDIUM: 1, HARD: 3, NSMQ_FINAL_LEVEL: 2 },
    SPEED_RACE: { MEDIUM: 2, HARD: 4, NSMQ_FINAL_LEVEL: 4 },
    PROBLEM_OF_THE_DAY: { HARD: 1, NSMQ_FINAL_LEVEL: 3 },
    TRUE_FALSE: { HARD: 2, NSMQ_FINAL_LEVEL: 4 },
    RIDDLE: { HARD: 1, NSMQ_FINAL_LEVEL: 4 },
  },
};

export function shuffleQuestions<T>(items: T[]) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

/**
 * The NSMQ contest format (five rounds; regional qualifiers skip the Problem of the Day).
 * Round 1 and True/False are directed: each school gets its own questions in turn.
 * Speed Race, Problem of the Day and Riddles are open to all schools at once.
 */
export type ContestStage = "REGIONAL" | "PRELIM" | "QUARTER";
export const CONTEST_STAGE_LABELS: Record<ContestStage, string> = {
  REGIONAL: "Regional qualifier (4 rounds, no Problem of the Day)",
  PRELIM: "Preliminary & one-eighth",
  QUARTER: "Quarterfinal, semifinal & final",
};
export const CONTEST_SUBJECTS = ["BIOLOGY", "CHEMISTRY", "PHYSICS", "MATHEMATICS"] as const;
export const ROUND_SECONDS: Record<string, number> = { ROUND_ONE: 30, SPEED_RACE: 15, PROBLEM_OF_THE_DAY: 240, TRUE_FALSE: 10, RIDDLE: 60 };

export type RoundPlan = { roundType: string; perSubject: number; directed: boolean };

/** Rounds for a stage. perSubject is per school for directed rounds, per contest for open ones. */
export function contestRounds(stage: ContestStage): RoundPlan[] {
  return [
    { roundType: "ROUND_ONE", perSubject: stage === "REGIONAL" ? 1 : stage === "PRELIM" ? 2 : 3, directed: true },
    { roundType: "SPEED_RACE", perSubject: 3, directed: false },
    ...(stage === "REGIONAL" ? [] : [{ roundType: "PROBLEM_OF_THE_DAY", perSubject: 0, directed: false }]),
    { roundType: "TRUE_FALSE", perSubject: 2, directed: true },
    { roundType: "RIDDLE", perSubject: 1, directed: false },
  ];
}

/** How many questions of each subject a round needs for this many schools (1 = solo practice). */
export function roundCounts(plan: RoundPlan, schools: number): { subject: string | null; count: number }[] {
  if (plan.roundType === "PROBLEM_OF_THE_DAY") return [{ subject: null, count: 1 }];
  return CONTEST_SUBJECTS.map((subject) => ({ subject, count: plan.perSubject * (plan.directed ? schools : 1) }));
}

/**
 * Puts a round's questions in NSMQ order. Directed rounds go subject by subject and rotate through the schools
 * (Biology: A, B, C, A, B, C; then Chemistry…), keeping questions that share a preamble together.
 * Open rounds go subject by subject.
 */
export function orderRound<T extends { subject: string; preamble?: string | null }>(questions: T[], plan: RoundPlan) {
  const bySubject = CONTEST_SUBJECTS.map((subject) => questions.filter((question) => question.subject === subject));
  const others = questions.filter((question) => !(CONTEST_SUBJECTS as readonly string[]).includes(question.subject));
  const grouped = bySubject.map((items) => {
    if (!plan.directed) return items;
    const groups = new Map<string, T[]>();
    items.forEach((item, index) => {
      const key = item.preamble?.trim() || `single-${index}`;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    });
    return [...groups.values()].flat();
  });
  return [...grouped.flat(), ...others];
}
