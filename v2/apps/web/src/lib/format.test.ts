import { describe, expect, it } from "vitest";
import { money, sar } from "./format";

describe("amounts", () => {
  it("drops «.00» from a whole amount and keeps real halalas, the same from halalas or riyals", () => {
    expect(money(23_000_000)).toContain("230,000");
    expect(money(23_000_000)).not.toContain(".00");
    expect(money(3_333_333)).toContain("33,333.33");
    expect(money(150)).toContain("1.50");
    expect(money(0)).not.toContain(".00");
    for (const h of [0, 1, 150, 3_333_333, 23_000_000, -5_000]) expect(money(h)).toBe(sar(h / 100));
  });
});
