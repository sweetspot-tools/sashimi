import { describe, expect, it } from "vitest";
import { type Rat, ZERO, add, cmp, eq, lengthOf, mul, rat, ratKey, sub } from "./rational";

describe("rational musical time", () => {
  it("triplet eighth is 1/12", () => expect(lengthOf({ d: 8, tup: [3, 2] })).toEqual(rat(1, 12)));
  it("double dotted quarter is 7/16", () => expect(lengthOf({ d: 4, dots: 2 })).toEqual(rat(7, 16)));
  it("eleven sixteenths in the time of eight fill a half exactly", () => {
    const b = lengthOf({ d: 16, tup: [11, 8] });
    expect(Array.from({ length: 11 }).reduce<Rat>(a => add(a, b), ZERO)).toEqual(rat(1, 2));
  });
  it("thirteen in the time of eight fill a half exactly", () => {
    const b = lengthOf({ d: 16, tup: [13, 8] });
    expect(Array.from({ length: 13 }).reduce<Rat>(a => add(a, b), ZERO)).toEqual(rat(1, 2));
  });
  it("normalises sign and gcd", () => expect(rat(2, -4)).toEqual(rat(-1, 2)));
  it("rejects a zero denominator", () => expect(() => rat(1, 0)).toThrow(RangeError));
  it("adds, subtracts, multiplies and compares", () => {
    expect(add(rat(1, 3), rat(1, 6))).toEqual(rat(1, 2));
    expect(sub(rat(1, 2), rat(1, 3))).toEqual(rat(1, 6));
    expect(mul(rat(2, 3), rat(3, 4))).toEqual(rat(1, 2));
    expect(cmp(rat(1, 3), rat(1, 2))).toBe(-1);
    expect(cmp(rat(2, 4), rat(1, 2))).toBe(0);
    expect(eq(rat(3, 6), rat(1, 2))).toBe(true);
  });
  it("gives equal values the same key", () => expect(ratKey(rat(2, 4))).toBe(ratKey(rat(1, 2))));
  it("an overflowing sum throws instead of losing precision", () => {
    expect(() => add(rat(1, 2 ** 30), rat(1, 2 ** 30 + 1))).toThrow(RangeError);
    expect(() => cmp(rat(2 ** 30 + 1, 1), rat(1, 2 ** 30 + 3))).toThrow(RangeError);
    expect(add(rat(1, 1000), rat(1, 1001))).toEqual(rat(2001, 1001000));
  });
});
