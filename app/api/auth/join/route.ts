import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { countUse, startSession } from "@/lib/auth/service";
import { joinInput, joinWithCode } from "@/lib/auth/join-codes";
import { assertSameOrigin, clientNetwork, errorResponse, readJsonRequest, setSessionCookie } from "@/lib/auth/http";

export const runtime = "nodejs";

/** Self sign-up with a coach's join code. Creates a STUDENT account and signs them in. */
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    await countUse(prisma, "join:" + (clientNetwork(request) ?? "unknown"), 20);
    const user = await joinWithCode(prisma, joinInput.parse(await readJsonRequest(request, 8192)));
    const session = await startSession(prisma, user.id);
    const response = NextResponse.json({ ok: true }, { status: 201 });
    response.headers.set("Cache-Control", "no-store");
    setSessionCookie(response, session.token);
    return response;
  } catch (error) { return errorResponse(error); }
}
