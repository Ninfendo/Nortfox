// SPDX-License-Identifier: AGPL-3.0-only

// The layout of the login page's BankID view by the QR way (issue #153,
// section 9, W11; docs/design/screens/login.md, sections 1, 2 and 4): no
// state scrolls sideways or cuts a text off, at 320 and 360 px and at 1280
// px, also at 200% zoom, where the page is 640 px wide. The QR code is
// whole at each, and nothing that sticks to the window covers it. On the
// screen it is black on white, in light and in dark mode, and holds no logo.

import { encode } from "uqr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { CODE_STATES, VIEW_STATES } from "../../test/bankid-states.ts";
import { bankId, openBankId } from "../../test/bankid-view.ts";
import { bankIdServer, qrCode, type BankIdServer } from "../../test/bankid.ts";
import { setColourScheme } from "../../test/colour-scheme.ts";
import type { HeldClock } from "../../test/held-clock.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { paintedModules } from "../../test/painted-code.ts";
import { drawn } from "../../test/privacy-notice.ts";

/** The windows that the design is drawn for: two phones, a computer, and that computer at 200% zoom, which halves the page's own pixels. */
const WINDOWS = [
  [320, 640],
  [360, 640],
  [1280, 800],
  [640, 400],
] as const;

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  server = bankIdServer();
});

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await setColourScheme("light");
  await page.viewport(1280, 800);
});

/** The code's picture on the page. */
function picture(): SVGSVGElement {
  const svg = bankId.code().element().querySelector("svg");
  if (svg === null) {
    throw new Error("The button holds no picture of the code.");
  }
  return svg;
}

/** Points over all of the code, its corners and edges among them, which show something else than the code. */
function covered(): string[] {
  const code = bankId.code().element();
  const { left, top, width, height } = picture().getBoundingClientRect();
  const steps = [1, width / 4, width / 2, (width * 3) / 4, width - 1];
  return steps.flatMap((x) =>
    steps.flatMap((y) => {
      const there = document.elementFromPoint(left + x, top + (y * height) / width);
      return there !== null && code.contains(there) ? [] : [`${there?.tagName ?? "nothing"} at ${String(Math.round(x))}, ${String(Math.round(y))}`];
    }),
  );
}

describe.each(VIEW_STATES)("$name", ({ show }) => {
  it("does not scroll sideways, and cuts no text off, at 320 px, 360 px, 1280 px and 1280 px at 200%", async () => {
    await show(server, clock);
    await drawn();
    for (const [width, height] of WINDOWS) {
      await page.viewport(width, height);
      const at = `at ${String(width)} by ${String(height)}`;
      expect(document.documentElement.scrollWidth, `the page ${at}`).toBeLessThanOrEqual(document.documentElement.clientWidth);
      const card = document.querySelector("#content > div")?.getBoundingClientRect();
      // What a screen reader alone reads is a pixel wide, as is the status line while it is empty.
      const parts = [...document.querySelectorAll<HTMLElement>("main :is(h1, p, span, label, input, button, a, [role=alert])")].filter((part) => part.checkVisibility() && part.getBoundingClientRect().width > 1);
      expect(parts.length).toBeGreaterThan(1);
      for (const part of parts) {
        const what = `${part.tagName} ${part.textContent} ${at}`;
        const { left, right } = part.getBoundingClientRect();
        expect(left, what).toBeGreaterThanOrEqual(card?.left ?? Number.NaN);
        expect(right, what).toBeLessThanOrEqual(card?.right ?? Number.NaN);
        expect(part.scrollWidth, what).toBeLessThanOrEqual(Math.max(part.clientWidth, Math.ceil(right - left)));
      }
    }
  });
});

describe.each(CODE_STATES)("$name", ({ show }) => {
  it("shows the QR code whole, 200 px wide and high, with nothing over it wherever the page is scrolled", async () => {
    await show(server, clock);
    await drawn();
    for (const [width, height] of WINDOWS) {
      await page.viewport(width, height);
      const at = `at ${String(width)} by ${String(height)}`;
      for (const block of ["start", "center", "end"] as const) {
        picture().scrollIntoView({ block });
        const box = picture().getBoundingClientRect();
        expect([box.width, box.height], at).toEqual([200, 200]);
        // Whole in the window, to the pixel that a scroll rounds to.
        expect(box.top, `${at}, ${block}`).toBeGreaterThanOrEqual(-1);
        expect(box.bottom, `${at}, ${block}`).toBeLessThanOrEqual(window.innerHeight + 1);
        expect(box.left, at).toBeGreaterThanOrEqual(0);
        expect(box.right, at).toBeLessThanOrEqual(document.documentElement.clientWidth);
        expect(covered(), `${at}, ${block}`).toEqual([]);
      }
    }
  });
});

describe("the QR code on the screen", () => {
  it.each(["light", "dark"] as const)("has each module black or white as BankID's data gives it, a quiet zone of four modules, and no logo, in %s mode", async (mode) => {
    await setColourScheme(mode);
    await openBankId(server);
    await drawn();
    expect(document.documentElement.classList.contains("dark")).toBe(mode === "dark");
    const { size, data } = encode(qrCode(1, 0), { border: 4, ecc: "M" });
    expect(picture().getAttribute("viewBox")).toBe(`0 0 ${String(size)} ${String(size)}`);
    expect(await paintedModules(picture(), size)).toEqual(data);
    // The four modules on each side are the quiet zone.
    for (const edge of [0, 1, 2, 3, size - 4, size - 3, size - 2, size - 1]) {
      expect(data[edge]?.some((dark) => dark)).toBe(false);
      expect(data.some((row) => row[edge] === true)).toBe(false);
    }
    // One path on a white tile, and nothing else in the button.
    expect([...bankId.code().element().querySelectorAll("*")].map((part) => part.tagName.toLowerCase())).toEqual(["span", "svg", "path"]);
  });
});
