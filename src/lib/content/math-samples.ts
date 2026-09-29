/**
 * LOCAL FIXTURES — written for renderer checks, not client-supplied question content.
 * Each sample records the plain-text reading the renderer must preserve (used by previews and tests).
 */
export type MathSample = {
  id: string;
  group: "fractions" | "powers" | "subscripts" | "roots" | "brackets" | "workings" | "unsupported" | "text";
  source: string;
  plain: string;
  /** True when the sample is expected to fall back to showing the source as written. */
  unsupported?: boolean;
};

export const MATH_SAMPLES: MathSample[] = [
  { id: "frac-simple", group: "fractions", source: "Simplify \\(\\frac{3}{4} + \\frac{1}{8}\\).", plain: "Simplify 3/4 + 1/8." },
  { id: "frac-compound", group: "fractions", source: "\\(\\frac{x+1}{x-2}\\)", plain: "(x+1)/(x-2)" },
  { id: "frac-nested", group: "fractions", source: "\\(\\frac{1}{1+\\frac{1}{x}}\\)", plain: "1/(1+1/x)" },
  { id: "frac-mixed", group: "fractions", source: "\\(2\\frac{1}{2} \\div 1\\frac{1}{4}\\)", plain: "2 1/2 ÷ 1 1/4" },
  { id: "pow-simple", group: "powers", source: "\\(x^2 + y^2 = r^2\\)", plain: "x² + y² = r²" },
  { id: "pow-negative", group: "powers", source: "\\(10^{-3}\\) and \\(2^{n+1}\\)", plain: "10⁻³ and 2^(n+1)" },
  { id: "pow-fraction", group: "powers", source: "\\(8^{\\frac{2}{3}}\\)", plain: "8^(2/3)" },
  { id: "pow-degree", group: "powers", source: "\\(\\angle ABC = 90^\\circ\\)", plain: "∠ ABC = 90°" },
  { id: "sub-chem", group: "subscripts", source: "\\(H_2SO_4\\) and \\(CO_2\\)", plain: "H₂SO₄ and CO₂" },
  { id: "sub-seq", group: "subscripts", source: "\\(a_{n+1} = 2a_n\\)", plain: "a_(n+1) = 2a_n" },
  { id: "sub-log", group: "subscripts", source: "\\(\\log_{2} 8 = 3\\)", plain: "log₂ 8 = 3" },
  { id: "root-square", group: "roots", source: "\\(\\sqrt{50} = 5\\sqrt{2}\\)", plain: "√50 = 5√2" },
  { id: "root-cube", group: "roots", source: "\\(\\sqrt[3]{27} = 3\\)", plain: "∛27 = 3" },
  { id: "root-nth", group: "roots", source: "\\(\\sqrt[n]{x}\\)", plain: "root(n)x" },
  { id: "root-expr", group: "roots", source: "\\(\\sqrt{b^2 - 4ac}\\)", plain: "√(b² - 4ac)" },
  { id: "bracket-left-right", group: "brackets", source: "\\(\\left(\\frac{a}{b}\\right)^2\\)", plain: "(a/b)²" },
  { id: "bracket-set", group: "brackets", source: "\\(A = \\{1, 2, 3\\}\\)", plain: "A = {1, 2, 3}" },
  { id: "bracket-nested", group: "brackets", source: "\\(3[2 - (x + 1)]\\)", plain: "3[2 - (x + 1)]" },
  { id: "bracket-one-sided", group: "brackets", source: "\\(\\left. \\frac{dy}{dx} \\right|_{x=0}\\)", plain: "dy/dx |_(x=0)" },
  {
    id: "workings-lines",
    group: "workings",
    source: "Solve \\(2x + 3 = 11\\).\n\\(2x = 11 - 3\\)\n\\(2x = 8\\)\n\\(x = 4\\)",
    plain: "Solve 2x + 3 = 11. 2x = 11 - 3 2x = 8 x = 4",
  },
  {
    id: "workings-display",
    group: "workings",
    source: "\\[\n3(x - 2) = 12 \\\\\nx - 2 = 4 \\\\\nx = 6\n\\]",
    plain: "3(x - 2) = 12 ; x - 2 = 4 ; x = 6",
  },
  { id: "text-arithmetic-stars", group: "text", source: "Evaluate 2*3*4 and 5 * 6.", plain: "Evaluate 2*3*4 and 5 * 6." },
  { id: "text-plain-caret", group: "text", source: "Area = 3x^2 cm^2 (typed without maths delimiters)", plain: "Area = 3x^2 cm^2 (typed without maths delimiters)" },
  { id: "unsupported-aligned", group: "unsupported", source: "\\[\\begin{aligned} x &= 2 \\\\ y &= 3 \\end{aligned}\\]", plain: "\\begin{aligned} x &= 2 \\\\ y &= 3 \\end{aligned}", unsupported: true },
  { id: "unsupported-overline", group: "unsupported", source: "Chord \\(\\overline{AB}\\) is 6 cm.", plain: "Chord \\overline{AB} is 6 cm.", unsupported: true },
  { id: "unsupported-unbalanced", group: "unsupported", source: "\\(x^{2\\)", plain: "x^{2", unsupported: true },
  { id: "unsupported-dollar", group: "unsupported", source: "Dollar maths $x^2$ is not a supported delimiter.", plain: "Dollar maths $x^2$ is not a supported delimiter." },
];
