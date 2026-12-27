import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonRequest, requireApiUser } from "@/lib/auth/http";
import { prisma } from "@/lib/prisma";
import { askTutor, tutorInput, tutorStatus } from "@/lib/tutor/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Whether the tutor is on and how many messages this student has left today. */
export async function GET(request: NextRequest) {
  try {
    const user = await requireApiUser(request);
    return NextResponse.json(await tutorStatus(prisma, user.id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireApiUser(request);
    const input = tutorInput.parse(await readJsonRequest(request, 64 * 1024));
    return NextResponse.json(await askTutor(prisma, user.id, input));
  } catch (error) { return errorResponse(error); }
}
