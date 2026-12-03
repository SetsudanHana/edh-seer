import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router";
import { PinnedShareLink } from "./PinnedShareLink.js";
import { linkWithSearch } from "../lib/share-link.js";

afterEach(cleanup);

const LINK = "https://edhseer.cards/report/next?plan=old#deck=abc";

test("linkWithSearch swaps the search of a /report/next link and keeps the payload; any other path is returned as it is", () => {
  expect(linkWithSearch(LINK, "/report/next", "?plan=token")).toBe("https://edhseer.cards/report/next?plan=token#deck=abc");
  expect(linkWithSearch("https://edhseer.cards/report/next#deck=abc", "/report/next", "?plan=a%2Cb")).toBe("https://edhseer.cards/report/next?plan=a%2Cb#deck=abc");
  expect(linkWithSearch(LINK, "/report/next", "")).toBe("https://edhseer.cards/report/next#deck=abc");
  const home = "https://edhseer.cards/#deck=abc";
  expect(linkWithSearch(home, "/", "?plan=token")).toBe(home);
  expect(linkWithSearch(home, "/cards", "?x=1")).toBe(home);
});

function Pin(): React.JSX.Element {
  const navigate = useNavigate();
  return <button onClick={() => navigate({ search: "?plan=token", hash: "#deck=abc" }, { replace: true })}>pin</button>;
}
const received = () => screen.getByTestId("link").textContent;
const mount = (at: string) => render(
  <MemoryRouter initialEntries={[at]}>
    <PinnedShareLink link={LINK}>{(link) => <output data-testid="link">{link}</output>}</PinnedShareLink>
    <Pin />
  </MemoryRouter>,
);

test("on /report/next the link the input receives follows the pin, with the same #deck= payload", () => {
  mount("/report/next#deck=abc");
  expect(received()).toBe("https://edhseer.cards/report/next#deck=abc");
  fireEvent.click(screen.getByText("pin"));
  expect(received()).toBe("https://edhseer.cards/report/next?plan=token#deck=abc");
});

test("on / the link is handed on untouched, whatever the search", () => {
  const home = "https://edhseer.cards/#deck=abc";
  render(<MemoryRouter initialEntries={["/?plan=token#deck=abc"]}><PinnedShareLink link={home}>{(l) => <output data-testid="link">{l}</output>}</PinnedShareLink></MemoryRouter>);
  expect(received()).toBe(home);
});

test("no link stays no link", () => {
  render(<MemoryRouter initialEntries={["/report/next?plan=x"]}><PinnedShareLink link={null}>{(l) => <output data-testid="link">{String(l)}</output>}</PinnedShareLink></MemoryRouter>);
  expect(received()).toBe("null");
});
