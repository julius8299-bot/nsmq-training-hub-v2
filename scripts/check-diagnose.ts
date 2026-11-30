import assert from "node:assert/strict";
import { diagnose } from "../lib/training/diagnose";
const q = (answer: string, extra: Partial<Parameters<typeof diagnose>[1]> = {}) => ({
  answer, acceptedAnswers: null, fullSolution: "n = 75 ÷ 342 = 0.219 mol. Concentration = 0.219 ÷ 3 = 0.073 mol/dm³.", commonTrap: "Giving moles (0.219) instead of concentration.", roundType: "SPEED_RACE", ...extra,
});
const first = (user: string, question: ReturnType<typeof q>) => diagnose(user, question).hints[0] ?? "";
assert.match(first("2.4", q("0.024")), /10² times too big/);
assert.match(first("24000 J", q("24 kJ")), /value is right, but give it in the unit/);
assert.match(first("24 J", q("24 kJ")), /number is right but the unit/);
assert.match(first("-9.8", q("9.8")), /wrong sign/);
assert.match(first("0.25", q("4")), /upside down/);
assert.match(first("0.219", q("0.073 mol/dm^3")), /partway through the working/);
assert.match(first("24 m/s", q("12 m/s")), /double/);
assert.match(first("Photosynthesys", q("Photosynthesis")), /spelled "Photosynthesis"/);
const explain = diagnose("water moves in", q("Water moves by osmosis from a dilute solution to a concentrated solution across a partially permeable membrane"));
assert.ok(explain.keywords && explain.keywords.missing.includes("osmosis") && explain.keywords.found.includes("water"));
assert.match(first("True", q("False", { roundType: "TRUE_FALSE", fullSolution: "Diamond is a poor conductor because it has no free electrons." })), /statement is false\. Diamond/);
assert.equal(diagnose("", q("4")).hints.length, 0);
console.log("diagnosis checks passed");
