// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Checkbox, RadioGroup, RadioGroupItem } from "./choice.tsx";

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
