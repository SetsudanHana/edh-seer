import { expect, test } from "vitest";
import { themeShareLabel } from "./theme-share.js";

test("a share from 1% up is a rounded percent", () => {
  expect(themeShareLabel(0.1297)).toBe("on 13% of cards");
  expect(themeShareLabel(0.0139)).toBe("on 1% of cards");
  expect(themeShareLabel(0.0451)).toBe("on 5% of cards");
});

test("a share under 1% is 1 in N, to two significant figures", () => {
  expect(themeShareLabel(0.0028)).toBe("on 1 in 360 cards");
  expect(themeShareLabel(0.0094)).toBe("on 1 in 110 cards");
  expect(themeShareLabel(0.0000907)).toBe("on 1 in 11,000 cards");
  expect(themeShareLabel(1 / 33079)).toBe("on 1 in 33,000 cards");
});

test("a tag the statistics do not hold says unranked, and no number", () => {
  expect(themeShareLabel(null)).toBe("unranked");
});
