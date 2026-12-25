import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RaceCurves, type AdviceMark } from "../../app/renderer/src/components/RaceCurves";
import type { RaceTrace } from "../../src/live/trace";

/** The side of a mark: closer than this on the same row, one covers the other. */
const MARK_PX = 24;

/** The curves of a six-hour ride with that many pieces of advice, evenly spread, and the list they open. */
function review(advice: number) {
  const flat = (value: number) => Array<number>(540).fill(value);
  const trace: RaceTrace = { startS: 0, stepS: 40, cp: 250, power: flat(180), hr: flat(130), reserve: flat(90) };
  const said: AdviceMark[] = Array.from({ length: advice }, (_, i) => ({
    targetId: `advice-${i}`, atS: Math.round((i * 21_600) / advice), kind: "alert", label: `Subject ${i}`, text: `Advice ${i}.`,
  }));
  render(
    <>
      <RaceCurves trace={trace} marks={said} ride={false} />
      {said.map((mark) => <p key={mark.targetId} id={mark.targetId} tabIndex={-1} />)}
    </>,
  );
  return screen.getAllByRole("button", { name: /^\d+:\d\d/ }).map((button) => ({
    button,
    x: Number.parseFloat(button.style.left),
    row: button.style.top,
    /** Pieces of advice it stands for. */
    count: Number(button.textContent) || 1,
  }));
}

describe("curves of the race review", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(932);
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("keeps the advice of a long ride within reach, without one mark over another", () => {
    const marks = review(300);
    const rows = [...new Set(marks.map(({ row }) => row))];
    expect(rows).toHaveLength(3);
    for (const top of rows) {
      const xs = marks.filter(({ row }) => row === top).map(({ x }) => x);
      expect(Math.min(...xs.slice(1).map((x, i) => x - xs[i]!))).toBeGreaterThanOrEqual(MARK_PX);
    }
    expect(marks.reduce((sum, { count }) => sum + count, 0)).toBe(300);
    expect(screen.getByRole("list", { name: "Advice on the curves" })).toHaveTextContent("Several");
  });

  it("names the advice behind a mark, and opens the first of it", async () => {
    const rider = userEvent.setup();
    const { button } = review(300).find((mark) => mark.count > 1)!;
    expect(button).toHaveAccessibleName("2:24, 7 pieces of advice. Subject 2, Subject 3, Subject 4, Subject 5, Subject 6, Subject 7");
    await rider.hover(button);
    expect(screen.getByText("3:36 · Subject 3")).toBeVisible();
    await rider.click(button);
    expect(document.getElementById("advice-2")).toHaveFocus();
  });

  it("gives each piece of advice its own mark as long as there is room", () => {
    const marks = review(24);
    expect(marks.map(({ count }) => count)).toEqual(Array(24).fill(1));
    expect(marks[1]!.button).toHaveAccessibleName("15:00, Subject 1. Advice 1.");
    expect(screen.getByRole("list", { name: "Advice on the curves" })).not.toHaveTextContent("Several");
  });
});
