import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ROUND_TYPES, SUBJECTS } from "@/lib/constants";
import { errorResponse, requireApiUser } from "@/lib/auth/http";
import { prisma } from "@/lib/prisma";
import { pickQuestions, questionFeedback, trainingFilterSchema } from "@/lib/training/questions";

export const dynamic = "force-dynamic";

/** A random set for a coach-led contest, WITH answers and shortcuts: quizmasters and coaches only. */
export async function GET(request: NextRequest) {
  try {
    const host = await requireApiUser(request, "contest:host");
    const params = request.nextUrl.searchParams;
    const roundType = z.enum(ROUND_TYPES).parse(params.get("roundType"));
    const subject = z.enum(SUBJECTS).optional().parse(params.get("subject") || undefined);
    const limit = z.coerce.number().int().min(1).max(40).parse(params.get("limit") ?? "10");
    const picked = await pickQuestions(prisma, host.id, trainingFilterSchema.parse({ roundType, subject, limit }));
    const full = await prisma.question.findMany({ where: { id: { in: picked.map((question) => question.id) } }, include: { riddleClues: true } });
    const byId = new Map(full.map((question) => [question.id, question]));
    return NextResponse.json({
      questions: picked.map((question) => ({ ...question, feedback: questionFeedback(byId.get(question.id)!) })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}
