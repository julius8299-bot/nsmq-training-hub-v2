import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createJoinCode, joinCodeInput } from "@/lib/auth/join-codes";
import { errorResponse, readJsonRequest, requireApiUser } from "@/lib/auth/http";

export async function GET(request: NextRequest) {
  try {
    const actor = await requireApiUser(request, "members:invite");
    const codes = await prisma.joinCode.findMany({
      where: { revokedAt: null, expiresAt: { gt: new Date() }, ...(actor.role !== "ADMIN" && { createdById: actor.id }) },
      orderBy: { createdAt: "desc" }, take: 50, include: { createdBy: { select: { name: true } } },
    });
    return NextResponse.json({ codes }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireApiUser(request, "members:invite");
    const code = await createJoinCode(prisma, actor.id, joinCodeInput.parse(await readJsonRequest(request, 4096)));
    return NextResponse.json({ code }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: NextRequest) {
  try {
    const actor = await requireApiUser(request, "members:invite");
    const id = request.nextUrl.searchParams.get("id") ?? "";
    const result = await prisma.joinCode.updateMany({ where: { id, revokedAt: null, ...(actor.role !== "ADMIN" && { createdById: actor.id }) }, data: { revokedAt: new Date() } });
    if (!result.count) return NextResponse.json({ error: "Join code not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
