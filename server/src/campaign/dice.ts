import { randomInt } from "node:crypto";
import { ToolError } from "./errors.js";

/** Returns a whole number in [0, n). The default is cryptographically random; tests inject a fixed one. */
export type Rng = (n: number) => number;
export const defaultRng: Rng = (n) => randomInt(n);

export type Mode = "normal" | "advantage" | "disadvantage";

export type RollResult = {
  expression: string;
  /** Every die rolled, in order. With advantage or disadvantage both d20s are listed first. */
  rolls: number[];
  modifier: number;
  total: number;
  /** For a single d20: whether it came up 20 or 1 (the die that counted). */
  natural?: number;
  note?: string;
};

const MAX_DICE = 100;
const MAX_SIDES = 1000;

type Term = { sign: 1 | -1; dice?: { count: number; sides: number }; flat?: number };

/** Parse "2d6+3", "d20-1", "1d8+2d6+4". */
export function parseDice(expression: string): Term[] {
  const src = expression.replace(/\s+/g, "").toLowerCase();
  if (!src) throw new ToolError("Give a dice expression such as 1d20+5 or 2d6+3.");
  if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/.test(src)) {
    throw new ToolError(`"${expression}" is not a dice expression. Use forms like d20, 1d20+5, 2d6+3 or 1d8+2d6-1.`);
  }
  const terms: Term[] = [];
  for (const m of src.matchAll(/([+-]?)(\d*d\d+|\d+)/g)) {
    const sign = m[1] === "-" ? -1 : 1;
    const body = m[2]!;
    if (body.includes("d")) {
      const [c, s] = body.split("d");
      const count = c === "" ? 1 : Number(c);
      const sides = Number(s);
      if (count < 1 || count > MAX_DICE) throw new ToolError(`Roll between 1 and ${MAX_DICE} dice at a time.`);
      if (sides < 2 || sides > MAX_SIDES) throw new ToolError(`Dice need between 2 and ${MAX_SIDES} sides.`);
      terms.push({ sign, dice: { count, sides } });
    } else {
      terms.push({ sign, flat: Number(body) });
    }
  }
  return terms;
}

export function rollDice(expression: string, opts: { mode?: Mode; rng?: Rng } = {}): RollResult {
  const rng = opts.rng ?? defaultRng;
  const mode = opts.mode ?? "normal";
  const terms = parseDice(expression);
  const first = terms[0];
  const isSingleD20 = first?.dice?.count === 1 && first.dice.sides === 20 && first.sign === 1;
  if (mode !== "normal" && !isSingleD20) {
    throw new ToolError("Advantage and disadvantage only apply when the expression starts with a single d20, such as 1d20+5.");
  }

  const rolls: number[] = [];
  let modifier = 0;
  let total = 0;
  let natural: number | undefined;
  let note: string | undefined;

  terms.forEach((t, index) => {
    if (t.flat !== undefined) {
      modifier += t.sign * t.flat;
      total += t.sign * t.flat;
      return;
    }
    const { count, sides } = t.dice!;
    if (index === 0 && isSingleD20 && mode !== "normal") {
      const a = rng(20) + 1;
      const b = rng(20) + 1;
      const kept = mode === "advantage" ? Math.max(a, b) : Math.min(a, b);
      rolls.push(a, b);
      total += kept;
      natural = kept;
      note = `${mode}: rolled ${a} and ${b}, kept ${kept}`;
      return;
    }
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const r = rng(sides) + 1;
      rolls.push(r);
      sum += r;
    }
    total += t.sign * sum;
    if (index === 0 && isSingleD20) natural = rolls[0];
  });

  return {
    expression: expression.trim(),
    rolls,
    modifier,
    total,
    ...(natural !== undefined && { natural }),
    ...(note && { note }),
  };
}
