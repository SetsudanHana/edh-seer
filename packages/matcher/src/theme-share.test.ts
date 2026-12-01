import { expect, test } from "vitest";
import { themeShareLabel } from "./theme-share.js";

const N = 33079;

test("every share is '1 in N', from the exact counts, to two significant figures", () => {
  expect(themeShareLabel(496, N)).toBe("1 in 67");   // 1.4994%: a rounded share said "2%"
  expect(themeShareLabel(661, N)).toBe("1 in 50");   // 2%
  expect(themeShareLabel(92, N)).toBe("1 in 360");
  expect(themeShareLabel(3, N)).toBe("1 in 11,000");
  expect(themeShareLabel(1, N)).toBe("1 in 33,000");
});

test("a common theme keeps one decimal below 10", () => {
  expect(themeShareLabel(2756, N)).toBe("1 in 12");
  expect(themeShareLabel(5000, N)).toBe("1 in 6.6");
  expect(themeShareLabel(N, N)).toBe("1 in 1");
});

test("a tag the statistics do not hold says unranked, and no number", () => {
  expect(themeShareLabel(null, N)).toBe("unranked");
});
