// SPDX-License-Identifier: AGPL-3.0-only

// An amount on a screen (issue #13; plan 2.3, D5 and D47; docs/design/
// rules.md, section 1): in the number form that the web app gives for the
// whole screen. In space-comma the gap between thousands is a margin, with
// no character there, so the text is -1234,50 and a copy pastes as a
// number; in comma-point the comma is a character. An amount never wraps,
// and its digits have one width.

import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { withFonts } from "../test/look.ts";
import { Amount, NumberFormProvider } from "./amount.tsx";

afterEach(async () => {
  await page.viewport(1280, 800);
});

/** The gap in px between two of an amount's pieces, as the browser lays them out. */
function gapsIn(amount: Element): number[] {
  const boxes: DOMRect[] = [];
  const texts = document.createTreeWalker(amount, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(node);
    boxes.push(range.getBoundingClientRect());
  }
  return boxes.slice(1).map((box, at) => box.left - (boxes[at]?.right ?? 0));
}

const amount = (screen: { readonly container: Element }) => {
  const found = screen.container.querySelector("[data-slot=amount]");
  if (found === null) {
    throw new Error("No amount shows.");
  }
  return found;
};

describe("Amount", () => {
  it("the groups are spans with a CSS gap and no character: -1 234 567,89 in space-comma, with gaps of a quarter of an em (F3)", async () => {
    const screen = await render(
      <NumberFormProvider value="space-comma">
        <Amount minor={-123456789n} currency="SEK" allSek />
      </NumberFormProvider>,
    );
    expect(amount(screen).textContent).toBe("-1234567,89");
    const size = Number.parseFloat(getComputedStyle(amount(screen)).fontSize);
    const gaps = gapsIn(amount(screen));
    expect(gaps).toHaveLength(2);
    for (const gap of gaps) {
      expect(gap).toBeCloseTo(size / 4, 0);
    }
  });

  it("shows -1,234,567.89 in comma-point, with the comma as a character and no gap", async () => {
    const screen = await render(
      <NumberFormProvider value="comma-point">
        <Amount minor={-123456789n} currency="SEK" allSek />
      </NumberFormProvider>,
    );
    expect(amount(screen).textContent).toBe("-1,234,567.89");
    expect(gapsIn(amount(screen))).toEqual([]);
  });

  it("writes the currency's code after the amount, but SEK only where not everything is SEK", async () => {
    const screen = await render(
      <NumberFormProvider value="space-comma">
        <Amount minor={42000n} currency="EUR" allSek />
      </NumberFormProvider>,
    );
    expect(amount(screen).textContent).toBe("420,00 EUR");
    await screen.rerender(
      <NumberFormProvider value="space-comma">
        <Amount minor={123450n} currency="SEK" />
      </NumberFormProvider>,
    );
    expect(amount(screen).textContent).toBe("1234,50 SEK");
  });

  it("follows the form of the screen at once", async () => {
    const show = (form: "space-comma" | "comma-point") => (
      <NumberFormProvider value={form}>
        <Amount minor={123450n} currency="SEK" allSek />
      </NumberFormProvider>
    );
    const screen = await render(show("space-comma"));
    expect(amount(screen).textContent).toBe("1234,50");
    await screen.rerender(show("comma-point"));
    expect(amount(screen).textContent).toBe("1,234.50");
  });

  it("does not wrap at 360 px, in a cell narrower than itself, and has digits of one width", async () => {
    await page.viewport(360, 740);
    const screen = await render(
      <NumberFormProvider value="space-comma">
        <div style={{ width: 40 }}>
          <Amount minor={-9223372036854775808n} currency="EUR" className="text-sm" />
        </div>
      </NumberFormProvider>,
    );
    expect(amount(screen).getClientRects()).toHaveLength(1);
    expect(getComputedStyle(amount(screen)).fontVariantNumeric).toBe("tabular-nums");
    expect(amount(screen).classList.contains("text-sm")).toBe(true);
  });

  it("needs the number form of the screen", async () => {
    await expect(render(<Amount minor={1n} currency="SEK" />)).rejects.toThrow("An amount needs a NumberFormProvider.");
  });
});

describe("Amount beside a text in another font", () => {
  withFonts({ body: "lora", heading: "lora", numbers: "inter" });

  it("takes the number font, not the text's (rules.md, section 1, Tabular digits)", async () => {
    const screen = await render(
      <NumberFormProvider value="space-comma">
        <Amount minor={123450n} currency="SEK" allSek />
      </NumberFormProvider>,
    );
    expect(getComputedStyle(document.body).fontFamily).toContain("Lora");
    expect(getComputedStyle(amount(screen)).fontFamily).toMatch(/^"?Inter/u);
  });
});
