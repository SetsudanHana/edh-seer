import { expect, test } from "vitest";
import { commanderLine } from "./precon-line.js";

const line = (commanderLinks: number, commanderTokens?: number) => commanderLine({ commanders: ["Cmdr"], commanderLinks, ...(commanderTokens === undefined ? {} : { commanderTokens }) });

test("the commander line says cards, and tokens only when there are some", () => {
  expect(line(5)).toBe("Cmdr works with 5 of its cards");
  expect(line(5, 0)).toBe("Cmdr works with 5 of its cards");
  expect(line(1)).toBe("Cmdr works with 1 of its cards");
  expect(line(4, 1)).toBe("Cmdr works with 3 of its cards and 1 token");
  expect(line(5, 2)).toBe("Cmdr works with 3 of its cards and 2 tokens");
  expect(line(2, 2)).toBe("Cmdr works with 2 tokens");
  expect(line(0)).toBeNull();
});
