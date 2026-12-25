// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Checkbox, RadioGroup, RadioGroupItem, RadioOption, RadioSwatch, RadioTile, Switch } from "./choice.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const MODE = t("appearance.setting.mode");
const LIGHT = t("appearance.mode.light");
const DARK = t("appearance.mode.dark");
const SYSTEM = t("appearance.mode.system");
const SCOPE = t("scope.bookkeeping");
const STYLE = t("appearance.setting.style");
const COLOUR = t("appearance.setting.accent");
const RED = t("appearance.colour.red");
const BLUE = t("appearance.colour.blue");
const RED_FILL = "oklch(0.577 0.245 27.325)";
const BLUE_FILL = "oklch(0.488 0.243 264.376)";

/** The part of a radio that holds a slot of its own. */
const partOf = (radio: Element, slot: string): Element => radio.querySelector(`[data-slot=${slot}]`) ?? radio;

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

describe("RadioOption", () => {
  it("is a radio with its name beside it, which a click on the name chooses too", async () => {
    const changed = vi.fn();
    await render(
      <RadioGroup aria-label={MODE} defaultValue="light" onValueChange={changed}>
        <RadioOption value="light">{LIGHT}</RadioOption>
        <RadioOption value="dark" className="col-span-2">
          {DARK}
        </RadioOption>
      </RadioGroup>,
    );
    const dark = page.getByRole("radio", { name: DARK });
    await expect.element(dark).toHaveAttribute("aria-checked", "false");
    expect(dark.element().closest("label")?.classList.contains("col-span-2")).toBe(true);
    await page.getByText(DARK).click();
    await expect.element(dark).toHaveAttribute("aria-checked", "true");
    expect(changed).toHaveBeenLastCalledWith("dark", expect.anything());
  });

  it("dims an option that cannot be chosen, and neither a click nor the arrow keys choose it", async () => {
    const changed = vi.fn();
    await render(
      <RadioGroup aria-label={MODE} defaultValue="light" onValueChange={changed}>
        <RadioOption value="light">{LIGHT}</RadioOption>
        <RadioOption value="dark" disabled>
          {DARK}
        </RadioOption>
        <RadioOption value="system">{SYSTEM}</RadioOption>
      </RadioGroup>,
    );
    const dark = page.getByRole("radio", { name: DARK });
    await expect.element(dark).toHaveAttribute("aria-disabled", "true");
    expect([LIGHT, DARK].map((name) => getComputedStyle(page.getByText(name).element()).opacity)).toEqual(["1", "0.5"]);
    // Playwright waits for a control that can be chosen: a person's click does not.
    await page.getByText(DARK).click({ force: true });
    expect(changed).not.toHaveBeenCalled();
    const light = page.getByRole("radio", { name: LIGHT }).element();
    (light as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(changed.mock.calls.map(([value]) => value as unknown)).toEqual(["system"]);
  });
});

describe("RadioTile", () => {
  it("is a radio drawn as a box, named by its text alone, with a check on the one chosen", async () => {
    const changed = vi.fn();
    await render(
      <RadioGroup aria-label={STYLE} defaultValue="light" onValueChange={changed} className="grid-cols-2">
        <RadioTile value="light" picture={<svg data-testid="light" />}>
          {LIGHT}
        </RadioTile>
        <RadioTile value="dark" picture={<svg data-testid="dark" />} className="col-span-1">
          {DARK}
        </RadioTile>
      </RadioGroup>,
    );
    const [light, dark] = [page.getByRole("radio", { name: LIGHT, exact: true }), page.getByRole("radio", { name: DARK, exact: true })];
    await expect.element(light).toHaveAttribute("aria-checked", "true");
    await expect.element(dark).toHaveClass("col-span-1");
    const checks = () => [light, dark].map((tile) => tile.element().querySelectorAll("[data-slot=radio-tile-check]").length);
    expect(checks()).toEqual([1, 0]);
    // The picture is for the eye alone, and a click on it chooses the tile.
    expect(page.getByTestId("dark").element().closest("[aria-hidden=true]")).not.toBeNull();
    await page.getByTestId("dark").click();
    await expect.element(dark).toHaveAttribute("aria-checked", "true");
    expect(checks()).toEqual([0, 1]);
    expect(changed).toHaveBeenLastCalledWith("dark", expect.anything());
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(light).toHaveAttribute("aria-checked", "true");
  });

  it("shows the focus ring of every control from the keyboard (plan 2.15)", async () => {
    await render(
      <RadioGroup aria-label={STYLE} defaultValue="light">
        <RadioTile value="light" picture={<svg />}>
          {LIGHT}
        </RadioTile>
      </RadioGroup>,
    );
    await userEvent.tab();
    const style = getComputedStyle(page.getByRole("radio", { name: LIGHT }).element());
    await expect.poll(() => [style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual(["solid", "2px", "2px"]);
  });
});

describe("RadioSwatch", () => {
  const swatches = (
    <RadioGroup aria-label={COLOUR} defaultValue="red" className="flex">
      <RadioSwatch value="red" name={RED} colours={[RED_FILL]} />
      <RadioSwatch value="blue" name={BLUE} colours={[BLUE_FILL, RED_FILL]} className="mx-1" />
    </RadioGroup>
  );

  it("is a radio drawn in its colours, side by side, whose name is the colour's, with a ring around the one chosen", async () => {
    await render(swatches);
    const [red, blue] = [page.getByRole("radio", { name: RED }), page.getByRole("radio", { name: BLUE })];
    await expect.element(red).toHaveAttribute("aria-label", RED);
    await expect.element(blue).toHaveClass("mx-1");
    const fills = (radio: typeof red) => [...partOf(radio.element(), "radio-swatch-fill").children].map((one) => getComputedStyle(one).backgroundColor);
    expect([fills(red), fills(blue)]).toEqual([[RED_FILL], [BLUE_FILL, RED_FILL]]);
    const ring = (radio: typeof red) => getComputedStyle(radio.element()).borderTopColor;
    expect([ring(red), ring(blue)]).toEqual(["oklch(0.2 0 0)", "rgba(0, 0, 0, 0)"]);
    await blue.click();
    await expect.poll(() => [ring(red), ring(blue)]).toEqual(["rgba(0, 0, 0, 0)", "oklch(0.2 0 0)"]);
    // At least 24 px each way, which a finger hits (WCAG 2.2, 2.5.8).
    const { width, height } = blue.element().getBoundingClientRect();
    expect([width, height]).toEqual([32, 32]);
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
