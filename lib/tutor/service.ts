import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AccessError } from "@/lib/auth/service";
import { findTopic, LEARN_SUBJECTS, topicSlug } from "@/lib/learn/notes";

/**
 * AI tutor. Switched on by setting ANTHROPIC_API_KEY in Vercel; without it the site works as before
 * (students still get the free instant mistake checks). Uses Claude Haiku, the cheapest model, with
 * a per-student daily cap so costs stay predictable.
 */
export const TUTOR_MODEL = process.env.TUTOR_MODEL || "claude-haiku-5-5";
export const tutorEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);
export const dailyLimit = () => Math.max(1, Number(process.env.TUTOR_DAILY_LIMIT || 40));
const DAY = 86_400_000;

export const tutorInput = z.object({
  questionId: z.string().max(100).optional(),
  subject: z.string().max(40).optional(),
  topic: z.string().max(200).optional(),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(2000) })).min(1).max(16),
}).strict();
export type TutorInput = z.infer<typeof tutorInput>;

const SYSTEM = `You are the Ghanata NSMQ Tutor, a patient, encouraging coach for Ghanaian senior high school students preparing for the National Science and Maths Quiz (Maths, Physics, Chemistry, Biology; occasionally first-year university level).

How you teach:
- Diagnose first. When a student got a question wrong, look at THEIR answer and work out the most likely reasoning that produced it (wrong formula, unit or power-of-ten slip, stopped a step early, misread the question, confused two terms). Name it kindly and specifically.
- Then show the right route in short steps, using the question's own numbers, and the fast NSMQ shortcut if there is one.
- For explanation-type answers, list the key words or ideas a marker looks for and say which ones the student missed.
- Prefer guiding questions when the student asks for help thinking ("What happens to the volume when…?"), but don't withhold the answer once they have already attempted the question.
- Keep replies short: at most about 150 words unless the student asks for more. Plain text, maths in Unicode (x², √, π, H₂SO₄, 10⁻³). No LaTeX, no Markdown headings.
- The CHECKED ANSWER and WORKED SOLUTION given to you are verified; treat them as correct. If you believe they are wrong, say so cautiously and suggest the student press "Report a problem".
- Stay on science, maths and study skills. Politely decline anything else.
- Never claim to be a human. You are an AI tutor.`;

function contextBlock(question: {
  subject: string; topic: string; roundType: string; preamble: string | null; questionText: string; answer: string;
  acceptedAnswers: string | null; shortcutSolution: string; fullSolution: string; commonTrap: string;
}, attempts: { userAnswer: string; isCorrect: boolean }[]) {
  return [
    `QUESTION (${question.subject}, ${question.topic}, ${question.roundType}):`,
    question.preamble ? `Preamble: ${question.preamble}` : "",
    question.questionText,
    `CHECKED ANSWER: ${question.answer}${question.acceptedAnswers && question.acceptedAnswers !== "[]" ? ` (also accepted: ${question.acceptedAnswers})` : ""}`,
    `SHORTCUT: ${question.shortcutSolution}`,
    `WORKED SOLUTION: ${question.fullSolution}`,
    `COMMON TRAP: ${question.commonTrap}`,
    attempts.length ? `STUDENT'S ANSWERS SO FAR: ${attempts.map((attempt) => `"${attempt.userAnswer}" (${attempt.isCorrect ? "correct" : "wrong"})`).join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

export async function tutorStatus(db: PrismaClient, userId: string) {
  const used = await db.tutorMessage.count({ where: { userId, role: "user", createdAt: { gte: new Date(Math.floor(Date.now() / DAY) * DAY) } } });
  return { enabled: tutorEnabled(), limit: dailyLimit(), remaining: Math.max(0, dailyLimit() - used) };
}

export async function askTutor(db: PrismaClient, userId: string, input: TutorInput, fetcher: typeof fetch = fetch) {
  if (!tutorEnabled()) throw new AccessError(503, "The AI tutor isn't switched on yet. Use the solution and mistake check above.");
  const status = await tutorStatus(db, userId);
  if (status.remaining <= 0) throw new AccessError(429, `You've used today's ${status.limit} tutor messages. They reset at midnight (GMT).`);

  let context = "";
  if (input.questionId) {
    // Only after the student has attempted the question, so the tutor can't be used to get answers mid-contest.
    const attempts = await db.attempt.findMany({ where: { userId, questionId: input.questionId }, orderBy: { createdAt: "asc" }, select: { userAnswer: true, isCorrect: true }, take: 5 });
    if (!attempts.length) throw new AccessError(403, "Answer the question first, then ask the tutor about it.");
    const question = await db.question.findUnique({ where: { id: input.questionId } });
    if (!question) throw new AccessError(404, "Question not found.");
    context = contextBlock(question, attempts);
  } else if (input.subject && input.topic) {
    const slug = LEARN_SUBJECTS.find((item) => item.subject === input.subject)?.slug;
    const notes = slug ? findTopic(slug, topicSlug(input.topic)) : undefined;
    if (notes) context = `TOPIC NOTES (${input.subject}: ${notes.topic}):\n${notes.summary}\nKey ideas: ${notes.keyIdeas.join("; ")}\nFormulas: ${notes.formulas.map((formula) => `${formula.name}: ${formula.formula}`).join("; ")}`;
  }

  const last = input.messages[input.messages.length - 1];
  if (last.role !== "user") throw new AccessError(400, "The last message must be the student's.");
  const response = await fetcher("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: TUTOR_MODEL, max_tokens: 600,
      system: context ? `${SYSTEM}\n\n${context}` : SYSTEM,
      messages: input.messages.slice(-12),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    console.error("Tutor API error", response.status, (await response.text()).slice(0, 300));
    throw new AccessError(502, "The tutor couldn't answer just now. Try again in a minute.");
  }
  const data = await response.json() as { content?: { type: string; text?: string }[] };
  const reply = (data.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n").trim()
    || "Sorry, I couldn't put an answer together. Try asking another way.";
  await db.tutorMessage.createMany({ data: [
    { userId, questionId: input.questionId ?? null, topic: input.topic ?? null, role: "user", content: last.content },
    { userId, questionId: input.questionId ?? null, topic: input.topic ?? null, role: "assistant", content: reply },
  ] });
  return { reply, remaining: status.remaining - 1 };
}
