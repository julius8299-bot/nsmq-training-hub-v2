import { parseAcceptedAnswers, parseQuantity } from "@/lib/answer-checker";

/**
 * Free, instant "why is my answer wrong?" checks. No AI service: it compares the student's answer with the
 * checked answer and the worked solution and names the most likely slip. Every hint is phrased as a likely
 * cause, because a pattern match can't be certain.
 */
export type Diagnosis = {
  hints: string[];
  /** For explanation answers: the key ideas the marker looks for, split into those the student used and missed. */
  keywords?: { found: string[]; missing: string[] };
};

type DiagnosableQuestion = {
  answer: string; acceptedAnswers: string | null; fullSolution: string; commonTrap: string; roundType: string;
};

const close = (a: number, b: number, tolerance = 0.015) => b === 0 ? Math.abs(a) < 1e-9 : Math.abs(a - b) / Math.abs(b) <= tolerance;

const STOPWORDS = new Set(("the a an and or of to in on for is are was were be been it its this that these those with by as at from into than then "
  + "which who what when where why how there their they them so because also can will would should may might not no yes into onto over under "
  + "between each per same more less most very such only both either neither any all some has have had do does did one two").split(" "));

/** Content words of an explanation answer (4+ letters, not stopwords), de-duplicated. */
function keyTerms(text: string) {
  const words = text.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((word) => word.length >= 4 && !STOPWORDS.has(word));
  return [...new Set(words)];
}
/** "evaporates" matches "evaporation": compare on a 5-letter stem. */
const mentions = (text: string, term: string) => {
  const stem = term.slice(0, Math.max(5, Math.min(term.length, 6)));
  return text.toLowerCase().includes(term.length <= 5 ? term : stem);
};

function editDistance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

function numbersIn(text: string) {
  return [...text.replace(/(\d),(\d{3})/g, "$1$2").matchAll(/-?\d+(?:\.\d+)?(?:\s*[x×]\s*10\^?[⁻-]?\d+)?/g)].map((match) => match[0]);
}

/** The sentence or line of the working that contains a number, for "you stopped here" hints. */
function stepContaining(solution: string, value: number) {
  const pieces = solution.split(/(?<=[.;])\s+|\n/).map((piece) => piece.trim()).filter(Boolean);
  return pieces.find((piece) => numbersIn(piece).some((number) => { const parsed = Number(number); return Number.isFinite(parsed) && close(parsed, value, 0.005); }));
}

const PREFIXED: Record<string, [string, number]> = {
  kj: ["j", 1e3], kg: ["g", 1e3], mg: ["g", 1e-3], km: ["m", 1e3], cm: ["m", 1e-2], mm: ["m", 1e-3], kw: ["w", 1e3],
  kpa: ["pa", 1e3], ma: ["a", 1e-3], ml: ["l", 1e-3], khz: ["hz", 1e3], kv: ["v", 1e3], mv: ["v", 1e-3],
};
const toBase = (value: number, unit: string) => PREFIXED[unit] ? { value: value * PREFIXED[unit][1], unit: PREFIXED[unit][0] } : { value, unit };

export function diagnose(userAnswer: string, question: DiagnosableQuestion): Diagnosis {
  const hints: string[] = [];
  const answer = userAnswer.trim();
  if (!answer) return { hints };
  const expectedTexts = [question.answer, ...parseAcceptedAnswers(question.acceptedAnswers)];

  if (question.roundType === "TRUE_FALSE") {
    const reason = question.fullSolution.split(/(?<=\.)\s/)[0];
    hints.push(`The statement is ${question.answer.toLowerCase()}. ${reason}`);
    return { hints };
  }

  const got = parseQuantity(answer);
  const want = parseQuantity(question.answer);
  if (got && want && want.value !== 0) {
    const ratio = got.value / want.value;
    const power = Math.round(Math.log10(Math.abs(ratio)));
    const gotBase = toBase(got.value, got.unit), wantBase = toBase(want.value, want.unit);
    if (got.unit && want.unit && got.unit !== want.unit && gotBase.unit === wantBase.unit && close(gotBase.value, wantBase.value)) {
      hints.push(`Your value is right, but give it in the unit the question uses: ${question.answer}.`);
    } else if (close(got.value, want.value) && got.unit && want.unit && got.unit !== want.unit) {
      hints.push(`Your number is right but the unit isn't: the answer is in ${want.unit.replace(/\^-1/g, "⁻¹").replace(/\^-(\d)/g, "⁻$1")}. Convert, or check which quantity the question asks for.`);
    } else if (close(got.value, -want.value)) {
      hints.push("Right size, wrong sign. Check directions (up/down, gain/loss), which way the change goes, and signs when you rearranged.");
    } else if (power !== 0 && Math.abs(power) <= 12 && close(Math.abs(ratio), 10 ** power, 0.02)) {
      const conversion = Math.abs(power) === 3 ? " A factor of 1000 usually means a missed kilo/milli conversion (g↔kg, mA↔A, cm³↔dm³, kJ↔J)."
        : Math.abs(power) === 2 ? " A factor of 100 usually means cm↔m or a percentage written as a fraction (or the reverse)."
        : Math.abs(power) === 6 ? " A factor of a million usually means mm²↔m², cm³↔m³ or a micro/mega prefix." : "";
      hints.push(`Your answer is ${power > 0 ? "10" + superscript(power) + " times too big" : "10" + superscript(-power) + " times too small"}. Check powers of ten and unit conversions.${conversion}`);
    } else if (close(got.value, 1 / want.value)) {
      hints.push("Your answer is upside down (the reciprocal). Check which quantity goes on top, e.g. frequency = 1/period, or rate vs time taken.");
    } else if (close(ratio, 2) || close(ratio, 0.5)) {
      hints.push(`Your answer is ${close(ratio, 2) ? "double" : "half"} the correct value. Look for a missing or extra factor of 2: ½mv², ½bh, radius vs diameter, or a 2:1 ratio in the equation.`);
    } else if (close(got.value, want.value ** 2) || close(got.value * got.value, want.value)) {
      hints.push(`You ${close(got.value, want.value ** 2) ? "squared the answer" : "took a square root you didn't need"}. Check whether the formula uses the quantity or its square (v vs v², r vs r²).`);
    } else if (close(got.value, want.value, 0.03)) {
      hints.push("Very close. It's a rounding difference: keep more significant figures in the middle of the working, or use the constants given in the question.");
    }
    if (!hints.length) {
      const step = stepContaining(question.fullSolution, got.value);
      if (step) hints.push(`Your number appears partway through the working ("${step.slice(0, 160)}"), so you stopped a step too early. Read the question again: what exactly does it ask for?`);
    }
    if (!hints.length && numbersIn(question.commonTrap).some((number) => close(Number(number), got.value, 0.005))) {
      hints.push(`This is the common trap for this question: ${question.commonTrap}`);
    }
  } else if (got && !want) {
    hints.push("The answer isn't a single number here. Read the question again for what form it wants (a name, an expression, or several parts).");
  }

  // Words: spelling slips and explanation keywords.
  const plain = answer.toLowerCase();
  if (!hints.length && !got) {
    const nearest = expectedTexts.map((text) => ({ text, distance: editDistance(plain, text.toLowerCase().trim()) })).sort((a, b) => a.distance - b.distance)[0];
    if (nearest && nearest.distance > 0 && nearest.distance <= Math.max(1, Math.floor(nearest.text.length / 6))) {
      hints.push(`Very close: it's spelled "${nearest.text}". In the contest a misspelt name or term can be marked wrong, so learn the exact spelling.`);
    }
  }
  let keywords: Diagnosis["keywords"];
  const longAnswer = question.answer.split(/\s+/).length >= 4;
  if (longAnswer && !got) {
    const terms = keyTerms(question.answer).slice(0, 12);
    const found = terms.filter((term) => mentions(plain, term));
    const missing = terms.filter((term) => !found.includes(term));
    if (terms.length) {
      keywords = { found, missing };
      hints.push(missing.length
        ? `The marker looks for these key ideas. You included ${found.length} of ${terms.length}. Build your answer around the missing ones.`
        : "You used the right key words. Check that you linked them correctly and answered exactly what was asked.");
    }
  }
  if (!hints.length && question.commonTrap && !/^to be added/i.test(question.commonTrap)) {
    hints.push(`Common trap here: ${question.commonTrap}`);
  }
  return { hints: hints.slice(0, 2), keywords };
}

function superscript(value: number) {
  const map: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
  return String(value).split("").map((char) => map[char] ?? char).join("");
}
