import { act, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ScrollToTop } from "./ScrollToTop.js";

/** /report/next is its own route and mounts no ReportShell, so ScrollToTop owns every move to and from it. */
function Back() {
  const go = useNavigate();
  return <button onClick={() => go(-1)}>back</button>;
}
const app = () => (
  <MemoryRouter initialEntries={["/"]}>
    <ScrollToTop />
    <Link to="/report/next">next</Link>
    <Link to="/analysis/cards">cards</Link>
    <Back />
    <Routes><Route path="*" element={null} /></Routes>
  </MemoryRouter>
);
let scroll: ReturnType<typeof vi.fn>;
const scrolled = (y: number) => { Object.defineProperty(window, "scrollY", { value: y, configurable: true }); fireEvent.scroll(window); };
beforeEach(() => { scroll = vi.fn(); window.scrollTo = scroll as unknown as typeof window.scrollTo; });
afterEach(() => { vi.useRealTimers(); delete (window as unknown as Record<string, unknown>).scrollY; delete (window as unknown as Record<string, unknown>).innerHeight; delete (document.documentElement as unknown as Record<string, unknown>).scrollHeight; });

test("a push from the report to /report/next scrolls to the top", () => {
  render(app());
  scrolled(5000);
  fireEvent.click(screen.getByText("next"));
  expect(scroll).toHaveBeenCalledWith(0, 0);
});

test("a move between the report and /analysis/cards still does not scroll: ReportShell owns it", () => {
  render(app());
  scrolled(5000);
  fireEvent.click(screen.getByText("cards"));
  expect(scroll).not.toHaveBeenCalled();
});

test("Back from /report/next gives the report its remembered offset", () => {
  vi.useFakeTimers();
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
  Object.defineProperty(document.documentElement, "scrollHeight", { value: 9000, configurable: true });
  render(app());
  act(() => { vi.advanceTimersByTime(10); });
  scrolled(5000);
  fireEvent.click(screen.getByText("next"));
  scrolled(0);
  scroll.mockClear();
  fireEvent.click(screen.getByText("back"));
  act(() => { vi.advanceTimersByTime(100); });
  expect(scroll).toHaveBeenCalledWith(0, 5000);
});
