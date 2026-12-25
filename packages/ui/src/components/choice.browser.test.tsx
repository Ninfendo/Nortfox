// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Checkbox, RadioGroup, RadioGroupItem, Switch } from "./choice.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const MODE = t("appearance.setting.mode");
const LIGHT = t("appearance.mode.light");
const DARK = t("appearance.mode.dark");
const SYSTEM = t("appearance.mode.system");
const SCOPE = t("scope.bookkeeping");

describe("RadioGroup", () => {
  it("says aria-checked on each item, and moves and chooses with the arrow keys", async () => {
    const changed = vi.fn();
    await render(
      <RadioGroup aria-label={MODE} defaultValue="light" onValueChange={changed} className="flex">
        <RadioGroupItem value="light" aria-label={LIGHT} />
        <RadioGroupItem value="dark" aria-label={DARK} className="size-5" />
        <RadioGroupItem value="system" aria-label={SYSTEM} />
      </RadioGroup>,
    );
    await expect.element(page.getByRole("radiogroup", { name: MODE })).toHaveClass("cn-radio-group", "flex");
    const light = page.getByRole("radio", { name: LIGHT });
    const dark = page.getByRole("radio", { name: DARK });
    await expect.element(light).toHaveAttribute("aria-checked", "true");
    await expect.element(dark).toHaveAttribute("aria-checked", "false");
    await expect.element(dark).toHaveClass("cn-radio-group-item", "size-5");
    await userEvent.tab();
    await expect.element(light).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(dark).toHaveAttribute("aria-checked", "true");
    await expect.element(light).toHaveAttribute("aria-checked", "false");
    expect(changed).toHaveBeenLastCalledWith("dark", expect.anything());
    await page.getByRole("radio", { name: SYSTEM }).click();
    expect(changed).toHaveBeenLastCalledWith("system", expect.anything());
  });
});

describe("Checkbox", () => {
  it("says aria-checked, and changes on a click", async () => {
    await render(
      <label>
        <Checkbox className="size-5" />
        {SCOPE}
      </label>,
    );
    const box = page.getByRole("checkbox", { name: SCOPE });
    await expect.element(box).toHaveAttribute("aria-checked", "false");
    await expect.element(box).toHaveClass("cn-checkbox", "size-5");
    await box.click();
    await expect.element(box).toHaveAttribute("aria-checked", "true");
  });
});

describe("Switch", () => {
  it("is a switch named by its label, says aria-checked, and turns with a click and with Space", async () => {
    const turned = vi.fn();
    await render(
      <label>
        {SCOPE}
        <Switch defaultChecked nativeButton render={<button type="button" />} onCheckedChange={turned} className="ml-2" />
      </label>,
    );
    const toggle = page.getByRole("switch", { name: SCOPE });
    await expect.element(toggle).toHaveAttribute("aria-checked", "true");
    await expect.element(toggle).toHaveClass("cn-switch", "ml-2");
    await toggle.click();
    await expect.element(toggle).toHaveAttribute("aria-checked", "false");
    expect(turned).toHaveBeenLastCalledWith(false, expect.anything());
    await userEvent.keyboard(" ");
    await expect.element(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("shows the focus ring of every control: 2 px in --ring, 2 px from its edge, from the keyboard (plan 2.15)", async () => {
    await render(<Switch nativeButton render={<button type="button" />} aria-label={SCOPE} />);
    await userEvent.tab();
    const style = getComputedStyle(page.getByRole("switch", { name: SCOPE }).element());
    // The switch moves its colours and its ring with a transition, which ends at the ring.
    await expect.poll(() => [style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual(["solid", "2px", "2px"]);
  });
});
