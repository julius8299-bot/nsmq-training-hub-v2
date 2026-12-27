import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ROUND_TYPES, SUBJECTS } from "@/lib/constants";
import { errorResponse, requireApiUser } from "@/lib/auth/http";
import { prisma } from "@/lib/prisma";
import { studentVisible } from "@/lib/questions/visibility";
import { pickQuestions, publicQuestion, questionFeedback, trainingFilterSchema } from "@/lib/training/questions";

export const dynamic = "force-dynamic";

/** A random set for a coach-led contest, WITH answers and shortcuts: quizmasters and coaches only. */
export async function GET(request: NextRequest) {
  try {
    const host = await requireApiUser(request, "contest:host");
    const params = request.nextUrl.searchParams;
    const roundType = z.enum(ROUND_TYPES).parse(params.get("roundType"));
    const subject = z.enum(SUBJECTS).optional().parse(params.get("subject") || undefined);
    const limit = z.coerce.number().int().min(1).max(40).parse(params.get("limit") ?? "10");
    const grouped = params.get("grouped") === "1";
    let picked = await pickQuestions(prisma, host.id, trainingFilterSchema.parse({ roundType, subject, limit }));
    if (grouped) {
      // NSMQ style: one preamble read to all schools, then one sub-question per school. Prefer preamble groups.
      const pool = await prisma.question.findMany({
        where: { ...studentVisible, roundType, ...(subject && { subject }), preamble: { not: null } },
        select: { id: true, preamble: true }, take: 800,
      });
      const groups = new Map<string, string[]>();
      for (const item of pool) if (item.preamble?.trim()) groups.set(item.preamble.trim(), [...(groups.get(item.preamble.trim()) ?? []), item.id]);
      const usable = [...groups.values()].filter((ids) => ids.length >= 3).sort(() => Math.random() - 0.5);
      const chosen: string[] = [];
      for (const ids of usable) {
        if (chosen.length >= limit) break;
        chosen.push(...ids.sort(() => Math.random() - 0.5).slice(0, Math.min(limit - chosen.length, Math.max(3, Math.floor(ids.length / 3) * 3))));
      }
      if (chosen.length) {
        const rows = await prisma.question.findMany({ where: { id: { in: chosen } }, include: { riddleClues: true } });
        const fill = picked.filter((question) => !chosen.includes(question.id)).slice(0, Math.max(0, limit - chosen.length));
        const byIdRows = new Map(rows.map((row) => [row.id, row]));
        picked = [...chosen.map((id) => publicQuestion(byIdRows.get(id)!)), ...fill];
      }
    }
    const full = await prisma.question.findMany({ where: { id: { in: picked.map((question) => question.id) } }, include: { riddleClues: true } });
    const byId = new Map(full.map((question) => [question.id, question]));
    return NextResponse.json({
      questions: picked.map((question) => ({ ...question, feedback: questionFeedback(byId.get(question.id)!) })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}
