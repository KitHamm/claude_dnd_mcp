import { describe, expect, it } from "vitest";
import { parseDice, rollDice, type Rng } from "../src/campaign/dice.js";

/** An rng that returns the given values (0-based) in turn. */
const seq = (...values: number[]): Rng => {
  let i = 0;
  return (n) => {
    const v = values[i++ % values.length]!;
    expect(v).toBeLessThan(n);
    return v;
  };
};

describe("parseDice", () => {
  it("accepts the common forms", () => {
    expect(parseDice("d20")).toEqual([{ sign: 1, dice: { count: 1, sides: 20 } }]);
    expect(parseDice("2d6+3")).toEqual([{ sign: 1, dice: { count: 2, sides: 6 } }, { sign: 1, flat: 3 }]);
    expect(parseDice(" 1D8 + 2d6 - 1 ")).toHaveLength(3);
    expect(parseDice("5")).toEqual([{ sign: 1, flat: 5 }]);
  });

  it.each(["", "abc", "2d", "d", "2d6+", "2d6++3", "1d1", "0d6", "101d6", "1d1001", "2d6*2", "1d20 +x"])("rejects %j", (bad) => {
    expect(() => parseDice(bad)).toThrow();
  });
});

describe("rollDice", () => {
  it("adds up dice and modifiers", () => {
    // d6 rolls 3 and 5 (rng gives 2 and 4), plus 3.
    const r = rollDice("2d6+3", { rng: seq(2, 4) });
    expect(r).toMatchObject({ rolls: [3, 5], modifier: 3, total: 11 });
    expect(r).not.toHaveProperty("natural");
  });

  it("subtracts, and allows a negative modifier", () => {
    expect(rollDice("1d8-2", { rng: seq(3) })).toMatchObject({ rolls: [4], modifier: -2, total: 2 });
    expect(rollDice("1d6-1d4", { rng: seq(4, 1) }).total).toBe(5 - 2);
  });

  it("reports the natural result of a single d20", () => {
    expect(rollDice("d20+5", { rng: seq(19) })).toMatchObject({ natural: 20, total: 25 });
    expect(rollDice("d20+5", { rng: seq(0) })).toMatchObject({ natural: 1, total: 6 });
  });

  it("rolls two dice for advantage and disadvantage and keeps the right one", () => {
    const adv = rollDice("1d20+4", { mode: "advantage", rng: seq(5, 14) });
    expect(adv).toMatchObject({ rolls: [6, 15], natural: 15, total: 19 });
    expect(adv.note).toContain("kept 15");
    expect(rollDice("1d20+4", { mode: "disadvantage", rng: seq(5, 14) })).toMatchObject({ natural: 6, total: 10 });
  });

  it("only allows advantage on a single leading d20", () => {
    expect(() => rollDice("2d6", { mode: "advantage" })).toThrow("single d20");
    expect(() => rollDice("2d20", { mode: "disadvantage" })).toThrow("single d20");
    expect(() => rollDice("1d20", { mode: "normal", rng: seq(0) })).not.toThrow();
  });

  it("stays in range with the real random source", () => {
    for (let i = 0; i < 500; i++) {
      const r = rollDice("1d20");
      expect(r.total).toBeGreaterThanOrEqual(1);
      expect(r.total).toBeLessThanOrEqual(20);
    }
    const seen = new Set(Array.from({ length: 400 }, () => rollDice("1d6").total));
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
