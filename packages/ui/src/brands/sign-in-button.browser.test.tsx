// SPDX-License-Identifier: AGPL-3.0-only

// The sign-in button (docs/design/screens/login.md, section 2; plan D51). A
// brand's button with the install's logo file shows the logo from the fixed
// address of its brand, and the brand's colours in light and dark mode. A
// brand without its file, and a provider of the install's own, get NortFox's
// own button with the title and a key. No logo file is in the repository:
// the image's address is checked, never loaded as a brand's.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { SignInButton } from "./sign-in-button.tsx";
import { BRANDS } from "./logo.tsx";

const { t } = translator("sv", sv);

/** Each brand's own title. */
const TITLES = { bankid: t("login.with-bankid"), google: t("login.with-google"), microsoft: t("login.with-microsoft"), apple: t("login.with-apple") } as const;

const root = document.documentElement;

afterEach(async () => {
  root.classList.remove("dark");
  await setDefaultFontSize(16);
});

/** The computed colours of an element, as rgb() strings. */
function coloursOf(element: Element) {
  const style = getComputedStyle(element);
  return { fill: style.backgroundColor, text: style.color, border: style.borderTopColor, borderWidth: style.borderTopWidth };
}

/** The letters of an element's text, or of its last word: they may run out of the element's own box, which a flex row shrinks. */
function lettersOf(element: Element, part: "text" | "last word" = "text"): Range {
  const range = document.createRange();
  range.selectNodeContents(element);
  const { firstChild } = element;
  if (part === "last word" && firstChild !== null) {
    range.setStart(firstChild, element.textContent.lastIndexOf(" ") + 1);
  }
  return range;
}

describe("SignInButton", () => {
  it("shows each brand's logo from its own fixed address, with no text of its own", async () => {
    for (const brand of BRANDS) {
      const shown = await render(<SignInButton brand={brand} logo label={t("login.with-google")} />);
      const image = shown.container.querySelector("img");
      expect(image?.getAttribute("src"), brand).toBe(`/brand-logos/${brand}.svg`);
      expect(image?.getAttribute("alt"), brand).toBe("");
      await shown.unmount();
    }
  });

  it("draws each logo at its size of login.md, section 2: Microsoft's 21 px file, so its squares are 19 px", async () => {
    const sizes = { bankid: { height: 20 }, google: { width: 20, height: 20 }, microsoft: { width: 21, height: 21 }, apple: { height: 38 } } as const;
    for (const brand of BRANDS) {
      const shown = await render(<SignInButton brand={brand} logo label={t("login.with-google")} />);
      // Without an image the container's size is read, which fails the check.
      const style = getComputedStyle(shown.container.querySelector("img") ?? shown.container);
      const box = { width: Number.parseFloat(style.width), height: Number.parseFloat(style.height) };
      expect(box, brand).toMatchObject(sizes[brand]);
      await shown.unmount();
    }
  });

  it("is NortFox's own button with a key and no image, without the brand's file, and for a provider of the install's own", async () => {
    for (const props of [{ brand: "microsoft" as const }, { brand: "bankid" as const, logo: false }, {}]) {
      const shown = await render(<SignInButton {...props} label={t("login.with-microsoft")} />);
      expect(shown.container.querySelector("img")).toBeNull();
      expect(shown.container.querySelector("svg.lucide-key-round")).not.toBeNull();
      await shown.unmount();
    }
  });

  it("has the colours of NortFox's own button, in light and dark mode, without the brand's file (L2)", async () => {
    for (const props of [{ brand: "microsoft" as const }, { brand: "bankid" as const, logo: false }]) {
      await render(
        <div>
          <SignInButton {...props} label={t("login.with-microsoft")} />
          <SignInButton label={t("login.with-google")} />
        </div>,
      );
      const brand = page.getByRole("button", { name: t("login.with-microsoft") }).element();
      const own = page.getByRole("button", { name: t("login.with-google") }).element();
      // The pointer may rest where an earlier test left it, over a button, whose hover colour is another.
      await userEvent.unhover(page.getByRole("button", { name: t("login.with-microsoft") }));
      await userEvent.unhover(page.getByRole("button", { name: t("login.with-google") }));
      expect([brand.matches(":hover"), own.matches(":hover")]).toEqual([false, false]);
      for (const dark of [false, true]) {
        root.classList.toggle("dark", dark);
        // Let the buttons' transitions reach the mode's colours: the layout starts them, then each finishes.
        // In a busy browser a transition may start after the first wait, or a later one take its place, which
        // cancels the first: the check waits until none runs.
        own.getBoundingClientRect();
        brand.getBoundingClientRect();
        await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
        await expect.poll(() => document.getAnimations().length).toBe(0);
        expect(coloursOf(brand), `${props.brand}, dark ${String(dark)}`).toEqual(coloursOf(own));
      }
      // In dark mode NortFox's own button is not the brands' white.
      expect(coloursOf(brand).fill, props.brand).not.toBe("rgb(255, 255, 255)");
      root.classList.remove("dark");
      document.body.replaceChildren();
    }
  });

  it("gives each brand its colours, white in light and dark mode, and Apple no border in dark mode", async () => {
    const expected = {
      bankid: { fill: "rgb(255, 255, 255)", text: "rgb(31, 31, 31)", border: "rgb(116, 119, 117)" },
      google: { fill: "rgb(255, 255, 255)", text: "rgb(31, 31, 31)", border: "rgb(116, 119, 117)" },
      microsoft: { fill: "rgb(255, 255, 255)", text: "rgb(94, 94, 94)", border: "rgb(140, 140, 140)" },
      apple: { fill: "rgb(255, 255, 255)", text: "rgb(0, 0, 0)", border: "rgb(0, 0, 0)" },
    } as const;
    for (const brand of BRANDS) {
      await render(<SignInButton brand={brand} logo label={t("login.with-apple")} />);
      const button = page.getByRole("button", { name: t("login.with-apple") }).element();
      expect(coloursOf(button), brand).toMatchObject({ ...expected[brand], borderWidth: "1px" });
      root.classList.add("dark");
      // The button's transition takes a moment to reach the dark mode's colours.
      await expect.poll(() => coloursOf(button), { timeout: 2000 }).toMatchObject({
        fill: "rgb(255, 255, 255)",
        text: expected[brand].text,
        border: brand === "apple" ? "rgba(0, 0, 0, 0)" : expected[brand].border,
      });
      root.classList.remove("dark");
      document.body.replaceChildren();
    }
  });

  it("is 40 px tall and fills its column, and runs its action on a click", async () => {
    const action = vi.fn();
    await render(
      <div className="w-[320px]">
        <SignInButton brand="google" logo label={t("login.with-google")} onClick={action} />
      </div>,
    );
    const button = page.getByRole("button", { name: t("login.with-google") });
    const box = button.element().getBoundingClientRect();
    expect(box.height).toBe(40);
    expect(box.width).toBe(320);
    await button.click();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["of several words", "Ekonomiförbundets gemensamma inloggningstjänst"],
    ["of 100 characters and no space", "Inloggningstjänsten".repeat(6).slice(0, 100)],
  ])("shows the whole title of a provider of the install's own on more lines for a name %s, inside the button and clear of its key, which stays in the middle", async (_case, name) => {
    const label = t("login.with-provider", { name });
    await render(
      <div className="w-[320px]">
        <SignInButton label={label} />
      </div>,
    );
    const button = page.getByRole("button", { name: label }).element();
    const box = button.getBoundingClientRect();
    const title = page.getByText(label, { exact: true }).element().getBoundingClientRect();
    const key = button.querySelector("svg")?.getBoundingClientRect() ?? new DOMRect();
    expect(box.width).toBe(320);
    expect(box.height).toBeGreaterThan(40);
    expect(title.left).toBeGreaterThanOrEqual(key.right);
    expect([title.right < box.right, title.top > box.top, title.bottom < box.bottom]).toEqual([true, true, true]);
    expect(key.top + key.height / 2).toBeCloseTo(box.top + box.height / 2, 0);
  });

  it.each([20, 24, 32])("shows a brand's whole title inside its button and clear of its logo with a default font of %i px in the browser, on more lines when one is too short, and never breaks the brand's name", async (pixels) => {
    await setDefaultFontSize(pixels);
    // The login page's column in a window of 320 px, whose gutters follow the text.
    const width = 320 - 2 * pixels;
    for (const brand of BRANDS) {
      for (const logo of [true, false]) {
        const what = `${brand}, ${logo ? "with" : "without"} its logo`;
        const label = TITLES[brand];
        const shown = await render(
          <div style={{ width }}>
            <SignInButton brand={brand} logo={logo} label={label} />
          </div>,
        );
        const button = page.getByRole("button", { name: label }).element();
        const box = button.getBoundingClientRect();
        const text = page.getByText(label, { exact: true }).element();
        const title = lettersOf(text).getBoundingClientRect();
        const picture = button.querySelector("svg, img")?.getBoundingClientRect() ?? new DOMRect();
        expect(box.width, what).toBe(width);
        // 40 px at the browser's own 16 px, and it follows the text from there.
        expect(box.height, what).toBeGreaterThanOrEqual(2.5 * pixels);
        expect([title.left >= picture.right, title.right < box.right], what).toEqual([true, true]);
        // Half a line's room at the least over and under the letters, however many lines they take.
        expect(Math.min(title.top - box.top, box.bottom - title.bottom), what).toBeGreaterThanOrEqual(pixels / 2);
        expect(lettersOf(text, "last word").toString(), what).toMatch(/^(?:BankID|Google|Microsoft|Apple)$/u);
        expect(lettersOf(text, "last word").getClientRects(), what).toHaveLength(1);
        expect(picture.top + picture.height / 2, what).toBeCloseTo(box.top + box.height / 2, 0);
        await shown.unmount();
      }
    }
  });

  it("keeps a title on one line that fits once it takes the free room at its right", async () => {
    const label = TITLES.google;
    const shown = await render(<SignInButton brand="google" logo label={label} />);
    const letters = () => lettersOf(page.getByText(label, { exact: true }).element());
    // The logo's room of 40 px at the left, 12 px at the right, the borders, and 10 of the 28 px that are free.
    const width = Math.ceil(letters().getBoundingClientRect().width) + 40 + 12 + 2 + 10;
    await shown.rerender(
      <div style={{ width }}>
        <SignInButton brand="google" logo label={label} />
      </div>,
    );
    expect(page.getByRole("button", { name: label }).element().getBoundingClientRect()).toMatchObject({ width, height: 40 });
    expect(letters().getClientRects()).toHaveLength(1);
  });

  it("is 40 px tall for each brand with the browser's own default font, with its title in the middle, in a column of 288 px, a phone's of 320 px", async () => {
    for (const brand of BRANDS) {
      const label = TITLES[brand];
      const shown = await render(
        <div className="w-[288px]">
          <SignInButton brand={brand} logo label={label} />
        </div>,
      );
      const box = page.getByRole("button", { name: label }).element().getBoundingClientRect();
      expect(box.height, brand).toBe(40);
      // Its title is in the middle of the button.
      const title = lettersOf(page.getByText(label, { exact: true }).element()).getBoundingClientRect();
      expect(title.left + title.width / 2, brand).toBeCloseTo(box.left + box.width / 2, 0);
      await shown.unmount();
    }
  });

  it("is 40 px tall for a provider of the install's own whose title fits on one line, as the brands' buttons are", async () => {
    const label = t("login.with-provider", { name: "Testbyrån" });
    await render(
      <div className="w-[320px]">
        <SignInButton label={label} />
      </div>,
    );
    expect(page.getByRole("button", { name: label }).element().getBoundingClientRect().height).toBe(40);
  });
});
