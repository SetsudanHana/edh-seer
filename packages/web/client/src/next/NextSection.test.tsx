import { expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextSection } from "./NextSection.js";

test("a section prints its title, glossary line and read share", () => {
  render(<NextSection id="x" title="A section" glossary="What this is." readShare={<p>Read: 1 grammar-read</p>} />);
  expect(screen.getByRole("heading", { name: "A section" })).toBeTruthy();
  expect(screen.getByText("What this is.")).toBeTruthy();
  expect(screen.getByText("Read: 1 grammar-read")).toBeTruthy();
});

/** A SECTION WITH NO GLOSSARY OR NO READ SHARE MUST NOT TYPECHECK: `npm run typecheck` is the assertion, because a
 *  `@ts-expect-error` over a line that did compile is itself an error. */
test("omitting the glossary or the read share is a type error", () => {
  const noop = () => undefined;
  noop();
  // @ts-expect-error glossary is required
  const a = <NextSection id="x" title="T" readShare={<p>r</p>} />;
  // @ts-expect-error readShare is required
  const b = <NextSection id="x" title="T" glossary="g" />;
  expect([a, b]).toHaveLength(2);
});
