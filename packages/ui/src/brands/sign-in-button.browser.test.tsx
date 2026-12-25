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
import { SignInButton } from "./sign-in-button.tsx";
import { BRANDS } from "./logo.tsx";

const { t } = translator("sv", sv);

const root = document.documentElement;

afterEach(() => {
  root.classList.remove("dark");
});

/** The computed colours of an element, as rgb() strings. */
function coloursOf(element: Element) {
  const style = getComputedStyle(element);
  return { fill: style.backgroundColor, text: style.color, border: style.borderTopColor, borderWidth: style.borderTopWidth };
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
