import type { PrismaClient } from "@prisma/client";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { hashPassword } from "./crypto";
import { canInvite } from "./policy";
import { AccessError, emailSchema, passwordSchema } from "./service";

// No 0/O, 1/I/L, so codes survive being read aloud or copied from WhatsApp.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const makeCode = () => "NSMQ-" + Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
export const normalizeCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, "").replace(/^NSMQ(?!-)/, "NSMQ-");

export const joinCodeInput = z.object({
  label: z.string().trim().min(2).max(100),
  maxUses: z.coerce.number().int().min(1).max(500).default(30),
  days: z.coerce.number().int().min(1).max(90).default(14),
}).strict();

/** Coaches and admins create codes; anyone who signs up with one becomes a STUDENT. */
export async function createJoinCode(db: PrismaClient, actorId: string, input: z.infer<typeof joinCodeInput>) {
  const actor = await db.user.findUnique({ where: { id: actorId }, include: { roleDefinition: true } });
  if (!actor || actor.status !== "ACTIVE" || !canInvite(actor.roleDefinition?.code ?? "", "STUDENT")) throw new AccessError(403, "You cannot create join codes.");
  return db.joinCode.create({ data: { code: makeCode(), label: input.label, maxUses: input.maxUses, createdById: actor.id, expiresAt: new Date(Date.now() + input.days * 86_400_000) } });
}

export const joinInput = z.object({
  code: z.string().trim().min(4).max(40),
  name: z.string().trim().min(2).max(100),
  email: z.string().max(254),
  password: z.string().max(128),
}).strict();

export async function joinWithCode(db: PrismaClient, input: z.infer<typeof joinInput>) {
  const email = emailSchema.parse(input.email);
  passwordSchema.parse(input.password);
  const code = normalizeCode(input.code);
  const invalid = new AccessError(400, "That join code isn't valid or has expired. Check it with your coach.");
  const joinCode = await db.joinCode.findUnique({ where: { code }, include: { createdBy: { include: { roleDefinition: true } } } });
  if (!joinCode || joinCode.revokedAt || joinCode.expiresAt <= new Date() || joinCode.uses >= joinCode.maxUses) throw invalid;
  if (joinCode.createdBy.status !== "ACTIVE" || !canInvite(joinCode.createdBy.roleDefinition?.code ?? "", "STUDENT")) throw invalid;
  const passwordHash = await hashPassword(input.password);
  return db.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email } });
    if (existing && (existing.passwordHash || existing.status !== "LEGACY")) {
      throw new AccessError(409, "An account with this email already exists. Sign in, or ask your coach for a password reset link.");
    }
    // Atomic use count: two people racing for the last place can't both get in.
    const claimed = await tx.joinCode.updateMany({ where: { id: joinCode.id, uses: { lt: joinCode.maxUses }, revokedAt: null }, data: { uses: { increment: 1 } } });
    if (claimed.count !== 1) throw invalid;
    const data = { name: input.name, role: "STUDENT", roleId: "STUDENT", passwordHash, status: "ACTIVE" };
    const user = await tx.user.upsert({ where: { email }, create: { email, ...data }, update: data });
    await tx.auditEvent.create({ data: { actorId: user.id, action: "JOINED_WITH_CODE", entityType: "JoinCode", entityId: joinCode.id, metadata: JSON.stringify({ label: joinCode.label }) } });
    return user;
  });
}
