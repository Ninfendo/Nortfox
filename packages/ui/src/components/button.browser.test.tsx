// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Button } from "./button.tsx";
import { Spinner } from "./spinner.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const LABEL = t("permission.supplier-invoices.save");
const REASON = t("health.unreachable");
const LOADING = t("health.checking");
const HINT = t("appearance.lock.numbers-in-inter");

const tip = () => document.querySelector("[data-slot=reason-tip]");

describe("Button", () => {
  it("runs its action on a click", async () => {
    const action = vi.fn();
    await render(<Button onClick={action}>{LABEL}</Button>);
    const button = page.getByRole("button", { name: LABEL });
    await button.click();
    expect(action).toHaveBeenCalledTimes(1);
    await expect.element(button).not.toHaveAttribute("aria-busy");
    await expect.element(button).not.toHaveAttribute("aria-disabled");
    expect(button.element().querySelector("[data-slot=spinner]")).toBeNull();
  });

  it("keeps its label when busy, gains a spinner and aria-busy, and takes no click", async () => {
    const action = vi.fn();
    await render(
      <Button busy onClick={action}>
        {LABEL}
      </Button>,
    );
    const button = page.getByRole("button", { name: LABEL });
    await expect.element(button).toHaveAttribute("aria-busy", "true");
    await expect.element(button).toHaveAttribute("aria-disabled", "true");
    await expect.element(button).toHaveTextContent(LABEL);
    const spinner = button.element().querySelector("[data-slot=spinner]");
    expect(spinner?.getAttribute("aria-hidden")).toBe("true");
    await userEvent.tab();
    await expect.element(button).toHaveFocus();
    await button.click({ force: true });
    expect(action).not.toHaveBeenCalled();
  });

  it("says why it cannot be used, with aria-disabled and its reason as the description, and stays in the Tab order", async () => {
    const action = vi.fn();
    await render(
      <Button disabledReason={REASON} onClick={action}>
        {LABEL}
      </Button>,
    );
    const button = page.getByRole("button", { name: LABEL });
    await expect.element(button).toHaveAttribute("aria-disabled", "true");
    await expect.element(button).toHaveAccessibleDescription(REASON);
    await userEvent.tab();
    await expect.element(button).toHaveFocus();
    await button.click({ force: true });
    expect(action).not.toHaveBeenCalled();
  });

  it("shows its reason as a tooltip on focus and on hover, drawn over the button and inside the window, until it leaves or Esc hides it (rules.md, section 7)", async () => {
    await page.viewport(360, 640);
    const focus = vi.fn();
    const shown = await render(
      <div style={{ paddingTop: 80, height: 1200 }}>
        <Button onFocus={focus} disabledReason={undefined}>
          {LABEL}
        </Button>
      </div>,
    );
    const button = page.getByRole("button", { name: LABEL });
    const element = button.element();
    await userEvent.tab();
    await expect.element(button).toHaveFocus();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(tip()).toBeNull();
    // The reason comes while the button has focus, as when the browser goes offline: the button stays the same, with its focus.
    await shown.rerender(
      <div style={{ paddingTop: 80, height: 1200 }}>
        <Button onFocus={focus} disabledReason={REASON}>
          {LABEL}
        </Button>
      </div>,
    );
    expect(button.element()).toBe(element);
    await expect.element(button).toHaveFocus();
    expect(tip()?.textContent).toBe(REASON);
    expect(tip()?.getAttribute("aria-hidden")).toBe("true");
    const over = element.getBoundingClientRect();
    expect(tip()?.getBoundingClientRect().bottom).toBeLessThanOrEqual(over.top);
    expect(tip()?.getBoundingClientRect().left).toBeGreaterThanOrEqual(8);
    expect(tip()?.getBoundingClientRect().right).toBeLessThanOrEqual(352);
    expect(document.documentElement.scrollWidth).toBe(360);
    // With no room above, it stands under the button, and follows it when the page scrolls.
    window.scrollTo({ top: 80 });
    await expect.poll(() => (tip()?.getBoundingClientRect().top ?? 0) - element.getBoundingClientRect().bottom).toBeCloseTo(6, 0);
    await userEvent.keyboard("{Enter}");
    expect(tip()).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(tip).toBeNull();
    await expect.element(button).toHaveFocus();
    (element as HTMLElement).blur();
    // The pointer stood where the button scrolled to: it leaves the button, and then comes to it.
    window.scrollTo({ top: 0 });
    await userEvent.unhover(button);
    await button.hover();
    await expect.poll(() => tip()?.textContent).toBe(REASON);
    // A click runs nothing, and the reason stays.
    await button.click({ force: true });
    expect(tip()?.textContent).toBe(REASON);
    (element as HTMLElement).blur();
    await userEvent.unhover(button);
    await expect.poll(tip).toBeNull();
  });

  it("shows its reason under it where the caller asks for it there, nearer to it in a low window, and over it where the window has no room under it and its focus ring (#257)", async () => {
    await page.viewport(360, 640);
    const shownIn = (top: number) => (
      <div style={{ paddingTop: top }}>
        <Button disabledReason={REASON} reasonUnder>
          {LABEL}
        </Button>
      </div>
    );
    const { rerender } = await render(shownIn(80));
    const element = page.getByRole("button", { name: LABEL }).element();
    await userEvent.tab();
    await expect.poll(() => (tip()?.getBoundingClientRect().top ?? 0) - element.getBoundingClientRect().bottom).toBeCloseTo(6, 0);
    const { height } = tip()?.getBoundingClientRect() ?? { height: 0 };
    /** Leaves `room` px of the window under the button and the tooltip's own height. */
    const leaves = async (room: number) => {
      await rerender(shownIn(640 - height - room - element.getBoundingClientRect().height));
      window.dispatchEvent(new Event("resize"));
    };
    // Room for the tooltip and 5 px more: it stands at the window's edge, and covers nothing of the button or of its ring, which goes on for 4 px.
    await leaves(5);
    await expect.poll(() => tip()?.getBoundingClientRect().bottom).toBeCloseTo(640, 0);
    expect((tip()?.getBoundingClientRect().top ?? 0) - element.getBoundingClientRect().bottom).toBeCloseTo(5, 0);
    // With 3 px more it would lie on the ring's lower side.
    for (const room of [3, -20]) {
      await leaves(room);
      await expect.poll(() => element.getBoundingClientRect().top - (tip()?.getBoundingClientRect().bottom ?? 0), { message: `${String(room)} px` }).toBeCloseTo(6, 0);
    }
  });

  it.each([true, false])("measures its reason as it will stand when the window gets narrower, not as wide as the old place leaves it: under it %s (#257)", async (reasonUnder) => {
    await page.viewport(1280, 640);
    await render(
      <div style={{ paddingTop: 120, textAlign: "right" }}>
        <Button disabledReason={REASON} reasonUnder={reasonUnder}>
          {LABEL}
        </Button>
      </div>,
    );
    const element = page.getByRole("button", { name: LABEL }).element();
    await userEvent.tab();
    await expect.poll(tip).not.toBeNull();
    const { width, height } = tip()?.getBoundingClientRect() ?? new DOMRect();
    // The reason's old place is outside this window, to the right.
    await page.viewport(360, 640);
    await expect.poll(() => document.documentElement.clientWidth).toBe(360);
    await expect.poll(() => tip()?.getBoundingClientRect().right).toBeLessThanOrEqual(352);
    const over = tip()?.getBoundingClientRect() ?? new DOMRect();
    expect([over.width, over.height]).toEqual([width, height]);
    const button = element.getBoundingClientRect();
    expect(reasonUnder ? over.top - button.bottom : button.top - over.bottom).toBeCloseTo(6, 0);
  });

  it.each(["animation", "transition"] as const)("follows the button to where an %s around it ended, as those of a dialog that zooms in and that gets lower with its window (#257)", async (kind) => {
    await page.viewport(360, 640);
    // The button has no motion of its own, such as its focus ring's, whose end would place the tooltip too.
    await render(
      <div data-testid="around" style={{ paddingTop: 80 }}>
        <Button disabledReason={REASON} reasonUnder className="transition-none">
          {LABEL}
        </Button>
      </div>,
    );
    await userEvent.tab();
    await expect.poll(tip).not.toBeNull();
    const around = page.getByTestId("around").element() as HTMLElement;
    around.style.paddingTop = "120px";
    around.dispatchEvent(kind === "animation" ? new AnimationEvent("animationend", { bubbles: true }) : new TransitionEvent("transitionend", { bubbles: true }));
    await expect.poll(() => (tip()?.getBoundingClientRect().top ?? 0) - page.getByRole("button", { name: LABEL }).element().getBoundingClientRect().bottom).toBeCloseTo(6, 0);
  });

  it("keeps a description that the caller gives beside its reason", async () => {
    await render(
      <>
        <p id="hint">{HINT}</p>
        <Button disabledReason={REASON} aria-describedby="hint">
          {LABEL}
        </Button>
      </>,
    );
    await expect.element(page.getByRole("button", { name: LABEL })).toHaveAccessibleDescription(`${HINT} ${REASON}`);
  });

  it("without its tooltip, where a text beside it says something else of it, has its reason as the description alone, and shows the tooltip once it may, though the focus has not moved", async () => {
    const drawn = (withoutTip: boolean) => (
      <Button disabledReason={REASON} withoutTip={withoutTip}>
        {LABEL}
      </Button>
    );
    const shown = await render(drawn(true));
    const button = page.getByRole("button", { name: LABEL });
    await userEvent.tab();
    await expect.element(button).toHaveFocus();
    await button.hover();
    await expect.element(button).toHaveAccessibleDescription(REASON);
    expect(tip()).toBeNull();
    await shown.rerender(drawn(false));
    await expect.poll(() => tip()?.textContent).toBe(REASON);
    await userEvent.unhover(button);
  });

  it("leaves the Tab order when plainly disabled, and keeps a description that the caller gives", async () => {
    await render(
      <>
        <p id="hint">{REASON}</p>
        <Button disabled aria-describedby="hint">
          {LABEL}
        </Button>
      </>,
    );
    const button = page.getByRole("button", { name: LABEL });
    await expect.element(button).toBeDisabled();
    await expect.element(button).toHaveAccessibleDescription(REASON);
  });

  it("takes its variant, its size and more classes", async () => {
    await render(
      <Button variant="outline" size="sm" className="w-full">
        {LABEL}
      </Button>,
    );
    await expect.element(page.getByRole("button", { name: LABEL })).toHaveClass("cn-button", "cn-button-variant-outline", "cn-button-size-sm", "w-full");
  });
});

describe("Spinner", () => {
  it("is read aloud with its label", async () => {
    await render(<Spinner label={LOADING} />);
    await expect.element(page.getByRole("status", { name: LOADING })).toBeInTheDocument();
  });

  it("is decoration without one", async () => {
    const screen = await render(<Spinner className="size-6" />);
    const spinner = screen.container.querySelector("[data-slot=spinner]");
    expect(spinner?.getAttribute("aria-hidden")).toBe("true");
    expect(spinner?.getAttribute("role")).toBeNull();
    expect(spinner?.getAttribute("class")).toContain("size-6");
  });

  it("shows the focus ring of every control from the keyboard: a 2 px outline in --ring, 2 px from its edge (plan 2.15, rules.md section 9)", async () => {
    document.documentElement.style.setProperty("--ring", "oklch(0.5 0.2 20)");
    try {
      await render(<Button type="button">{t("login.submit")}</Button>);
      await userEvent.tab();
      const button = page.getByRole("button", { name: t("login.submit") }).element();
      const style = getComputedStyle(button);
      // The button moves its colours with a transition, which ends at the ring.
      await expect.poll(() => [style.outlineStyle, style.outlineWidth, style.outlineOffset, style.outlineColor]).toEqual(["solid", "2px", "2px", "oklch(0.5 0.2 20)"]);
    } finally {
      document.documentElement.style.removeProperty("--ring");
    }
  });
});
