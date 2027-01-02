/** Finds plain sums in a student's working that do not add up, such as "26 - 20 = 5". Language models often miss these. */

// Every repeat is bounded, so a very long answer cannot slow the check down.
const NUMBER = String.raw`\d{1,12}(?:\.\d{1,8})?`;
const OPERATOR = String.raw`(?:[-+*/^]|x)`;
const SUM = new RegExp(
  String.raw`(?<![\w.:)%^/*+=-]\s{0,3})(${NUMBER}(?:\s{0,3}${OPERATOR}\s{0,3}${NUMBER}){1,10})\s{0,3}=\s{0,3}(-?${NUMBER})(\s{0,3}%)?(?!\s{0,3}[-+*/^(:]|\s{0,3}x\s{0,3}\d|[\w.]|\s{0,3}r(?:em)?\b)`,
  "g",
);
const LEVELS: Array<[RegExp, (a: number, b: number, operator: string) => number]> = [
  [/^\^$/, (a, b) => a ** b],
  [/^[*/]$/, (a, b, operator) => operator === "*" ? a * b : a / b],
  [/^[-+]$/, (a, b, operator) => operator === "+" ? a + b : a - b],
];

function evaluate(expression: string) {
  const tokens: Array<number | string> = (expression.match(new RegExp(`${NUMBER}|[-+*/^x]`, "g")) ?? [])
    .map((token) => /^\d/.test(token) ? Number(token) : token === "x" ? "*" : token);
  for (const [operators, apply] of LEVELS) {
    for (let i = 1; i < tokens.length;) {
      if (operators.test(String(tokens[i]))) tokens.splice(i - 1, 3, apply(tokens[i - 1] as number, tokens[i + 1] as number, String(tokens[i])));
      else i += 2;
    }
  }
  return tokens[0] as number;
}

/** Number bases, modular and clock arithmetic follow other rules, so nothing is checked there. */
const OTHER_RULES = /\b(base|bases|binary|mod|modulo|clock)\b/i;

export function wrongSums(text: string, context = ""): Array<{ written: string; correctValue: number }> {
  if (OTHER_RULES.test(text) || OTHER_RULES.test(context)) return [];
  const plain = text
    .replace(/GH\s*(?:¢|₵|c|S)\s*(?=\d)|[¢₵$£€]\s*(?=\d)/gi, "")
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/[−–]/g, "-").replace(/×/g, "*").replace(/÷/g, "/").replace(/X/g, "x");
  const found: Array<{ written: string; correctValue: number }> = [];
  for (const [written, sum, answer, percent] of plain.matchAll(SUM)) {
    const value = evaluate(sum);
    const given = Number(answer);
    if (!Number.isFinite(value)) continue;
    // Rounding to the number of decimals the student wrote is not a mistake.
    const allowed = 0.5 * 10 ** -(answer.split(".")[1]?.length ?? 0) + 1e-9;
    const exact = !/[/.^]/.test(sum) ? 1e-9 : allowed;
    if (Math.abs(value - given) <= exact || (percent && Math.abs(value * 100 - given) <= allowed)) continue;
    found.push({ written: written.trim(), correctValue: Math.round(value * 1e4) / 1e4 });
  }
  return found.slice(0, 10);
}
