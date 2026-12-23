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
