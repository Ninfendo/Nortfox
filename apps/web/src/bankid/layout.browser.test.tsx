// SPDX-License-Identifier: AGPL-3.0-only

// The layout of the login page's BankID view (issue #153, section 9, W11;
// docs/design/screens/login.md, sections 1, 2 and 4): no state scrolls
// sideways or cuts a text off, at 320 and 360 px and at 1280 px, also at 200%
// zoom, where the page is 640 px wide. The QR code is whole at each, and
// nothing that sticks to the window covers it. In full screen it is as large
// as the window lets it be, with what stands under it in view too. On the
// screen it is black on white, in light and in dark mode, and holds no logo.

import { encode } from "uqr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CODE_STATES, FULL_SCREEN_STATES, VIEW_STATES } from "../../test/bankid-states.ts";
import { bankId, openBankId, openFullScreen } from "../../test/bankid-view.ts";
import { bankIdServer, qrCode, type BankIdServer } from "../../test/bankid.ts";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { motionEnded, textContrast } from "../../test/contrast.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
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
  await setForcedColours("none");
  await setColourScheme("light");
  await page.viewport(1280, 800);
});

/** The code's picture on the page, in the card or in full screen. */
function picture(code = bankId.code): SVGSVGElement {
  const svg = code().element().querySelector("svg");
  if (svg === null) {
    throw new Error("The button holds no picture of the code.");
  }
  return svg;
}

/** Points over all of the code, its corners and edges among them, which show something else than the code. */
function covered(shown = bankId.code): string[] {
  const code = shown().element();
  const { left, top, width, height } = picture(shown).getBoundingClientRect();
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
        // The full screen lies over the card, and is as wide as the window.
        const place = part.closest("[role=dialog]")?.getBoundingClientRect() ?? card;
        expect(left, what).toBeGreaterThanOrEqual(place?.left ?? Number.NaN);
        expect(right, what).toBeLessThanOrEqual(place?.right ?? Number.NaN);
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

describe.each(FULL_SCREEN_STATES)("$name", ({ show }) => {
  it("fills the window, with the QR code as large as the shorter side lets it be over what stands under it, all of it in view and nothing over the code", async () => {
    await show(server, clock);
    await drawn();
    for (const [width, height] of WINDOWS) {
      await page.viewport(width, height);
      const at = `at ${String(width)} by ${String(height)}`;
      const layer = bankId.fullScreen().element();
      const box = layer.getBoundingClientRect();
      expect([box.left, box.top, box.width, box.height], at).toEqual([0, 0, width, height]);
      expect([layer.scrollWidth, layer.scrollHeight], at).toEqual([layer.clientWidth, layer.clientHeight]);
      // 16 px at each side, and 176 px for the edges, the time, "Förläng tiden" and "Stäng".
      const side = Math.min(width - 32, height - 176);
      expect(side, at).toBeGreaterThan(200);
      const code = picture(bankId.fullCode).getBoundingClientRect();
      expect([code.width, code.height], at).toEqual([side, side]);
      expect(code.left + side / 2, at).toBeCloseTo(width / 2, 0);
      // In the middle of the window's height too, with what stands under the code.
      const under = bankId.close().element().parentElement?.getBoundingClientRect();
      expect(height - (under?.bottom ?? Number.NaN), at).toBeCloseTo(code.top, 0);
      expect(covered(bankId.fullCode), at).toEqual([]);
      for (const part of layer.querySelectorAll("button, p")) {
        const { top, bottom } = part.getBoundingClientRect();
        expect(top, `${part.textContent} ${at}`).toBeGreaterThanOrEqual(0);
        expect(bottom, `${part.textContent} ${at}`).toBeLessThanOrEqual(height);
      }
    }
  });

  it("holds the whole QR code, 200 px wide, and scrolls down only, in a window that is lower than that and what stands under it", async () => {
    await show(server, clock);
    await drawn();
    await page.viewport(320, 256);
    const layer = bankId.fullScreen().element();
    const box = picture(bankId.fullCode).getBoundingClientRect();
    expect([box.width, box.height]).toEqual([200, 200]);
    layer.scrollTo(0, 0);
    expect(picture(bankId.fullCode).getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(covered(bankId.fullCode)).toEqual([]);
    expect(layer.scrollWidth).toBeLessThanOrEqual(layer.clientWidth);
    expect(layer.scrollHeight).toBeGreaterThan(layer.clientHeight);
  });
});

describe("the QR code in full screen, on the screen", () => {
  it.each([
    ["light", "none"],
    ["dark", "none"],
    ["dark", "active"],
  ] as const)("has each module black or white as BankID's data gives it, in %s mode with forced colours %s", async (mode, forced) => {
    await setColourScheme(mode);
    await setForcedColours(forced);
    await openBankId(server);
    await drawn();
    await openFullScreen();
    await clock.pass(1_000);
    const { size, data } = encode(qrCode(1, 1), { border: 4, ecc: "M" });
    expect(await paintedModules(picture(bankId.fullCode), size)).toEqual(data);
  });

  it("is white around the code in dark mode too, with one look in both modes for the time, the buttons and their focus ring", async () => {
    const looks: { readonly outline: string }[][] = [];
    for (const mode of ["light", "dark"] as const) {
      await setColourScheme(mode);
      const { shown } = await openBankId(server);
      await drawn();
      await expect.poll(() => document.documentElement.classList.contains("dark")).toBe(mode === "dark");
      await clock.skip(271_000);
      await openFullScreen();
      await userEvent.keyboard("{Tab}");
      await expect.element(bankId.close()).toHaveFocus();
      await motionEnded();
      const layer = bankId.fullScreen().element();
      expect(getComputedStyle(layer).backgroundColor).toBe("rgb(255, 255, 255)");
      looks.push(
        [...layer.querySelectorAll("p, button")].map((part) => {
          expect(textContrast(part), `${part.textContent} in ${mode} mode`).toBeGreaterThan(7);
          const { color, backgroundColor, borderTopColor, borderTopWidth, outlineColor, outlineStyle, outlineWidth } = getComputedStyle(part);
          return { color, backgroundColor, border: borderTopWidth === "0px" ? "" : borderTopColor, outline: part === document.activeElement ? `${outlineWidth} ${outlineStyle} ${outlineColor}` : "" };
        }),
      );
      await shown.unmount();
      server = bankIdServer();
      clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
    }
    expect(looks[1]).toEqual(looks[0]);
    // The ring is dark on the white: the page's own is light in dark mode.
    expect(looks[0]?.at(-1)?.outline).toBe("2px solid rgb(31, 31, 31)");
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
