// SPDX-License-Identifier: AGPL-3.0-only

// The border of a field in each of shadcn's eight styles (docs/design/
// README.md, rules 2 and 5; docs/design/theming.md, Styles; #228). It is
// --input, which the engine holds at 3:1 on the page, on a card and in a
// popover (packages/engine/src/appearance/contrast.ts). Some of the styles
// draw no border, so theme/styles/ gives them one. With an error it is
// --destructive-ink, whole, in dark too, where the styles' own red at half
// is under 3:1 (docs/design/rules.md, section 3).

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { allowLookLinks } from "../../test/added-elements.ts";
import { AmountField } from "../amount-field.tsx";
import { NumberFormProvider } from "../amount.tsx";
import { applyLook, STYLE_FILES, type StyleName } from "../theme/apply.ts";
import { Checkbox, RadioGroup, RadioGroupItem } from "./choice.tsx";
import { Combobox, ComboboxInput } from "./combobox.tsx";
import { Input } from "./field.tsx";
import { UiProvider } from "./provider.tsx";
import { Select, SelectTrigger, SelectValue } from "./select.tsx";

// These tests put looks on the page, so the setup lets theme/apply.ts's own links through.
allowLookLinks();

// A text of the catalogue, as a screen's is.
const { t } = translator("sv", sv);
const LABEL = t("user-menu.language");

// Made-up values that differ, so the border tells which one it has.
const TOKENS = [
  { name: "--background", value: "#ffffff" },
  { name: "--foreground", value: "#101010" },
  { name: "--input", value: "#00a000" },
  { name: "--ring", value: "#0000c0" },
  { name: "--primary", value: "#c000c0" },
  { name: "--destructive", value: "#c00000" },
  { name: "--destructive-ink", value: "#a05000" },
];

/** One of each control that a person fills in, with the element that draws its border under a test id or a slot. */
function Fields({ invalid }: { readonly invalid?: true }) {
  return (
    <UiProvider>
      <NumberFormProvider value="space-comma">
        <i data-testid="border" style={{ color: "var(--input)" }} />
        <i data-testid="error" style={{ color: "var(--destructive-ink)" }} />
        <Input data-testid="input" aria-label={LABEL} aria-invalid={invalid} />
        <Combobox items={[LABEL]}>
          <ComboboxInput data-testid="combobox" aria-label={LABEL} aria-invalid={invalid} />
        </Combobox>
        <AmountField aria-label={LABEL} value={123_450n} currency="SEK" onValueChange={vi.fn()} errorText={() => LABEL} aria-invalid={invalid} />
        <Select items={{ sv: LABEL }} value="sv" onValueChange={vi.fn()}>
          <SelectTrigger data-testid="select" aria-label={LABEL} aria-invalid={invalid}>
            <SelectValue />
          </SelectTrigger>
        </Select>
        <textarea data-testid="textarea" className="cn-textarea" aria-label={LABEL} aria-invalid={invalid} />
        <Checkbox data-testid="checkbox" aria-label={LABEL} aria-invalid={invalid} />
        <Checkbox data-testid="checked" aria-label={LABEL} defaultChecked />
        <RadioGroup aria-label={LABEL} defaultValue="b">
          <RadioGroupItem data-testid="radio" value="a" aria-label={LABEL} aria-invalid={invalid} />
          <RadioGroupItem data-testid="chosen" value="b" aria-label={LABEL} />
        </RadioGroup>
      </NumberFormProvider>
    </UiProvider>
  );
}

const FIELDS = ["input", "combobox", "select", "textarea", "checkbox", "radio"] as const;

/** Each field's element that draws its border, by its name. */
const bordered = (): [string, Element][] => [...FIELDS.map((name): [string, Element] => [name, page.getByTestId(name).element()]), ["amount", document.querySelector("[data-slot=input-group]") ?? document.body]];

/** What --input computes to on the page now, and --destructive-ink. */
const inputColour = (): string => getComputedStyle(page.getByTestId("border").element()).color;
const errorColour = (): string => getComputedStyle(page.getByTestId("error").element()).color;

/** The lower edge of an element's border, which every style draws, in the test's own words. */
function lowerEdge(element: Element): { readonly px: number; readonly colour: string } {
  const { borderBottomWidth, borderBottomStyle, borderBottomColor } = getComputedStyle(element);
  return { px: borderBottomStyle === "solid" ? Number.parseFloat(borderBottomWidth) : 0, colour: borderBottomColor };
}

const looks = (Object.keys(STYLE_FILES) as StyleName[]).flatMap((style) => (["light", "dark"] as const).map((mode) => ({ style, mode })));

describe("the border of a field", () => {
  it.each(looks)("is --input in the style $style, $mode", async ({ style, mode }) => {
    await applyLook({ style, mode, tokens: TOKENS, fonts: { body: "inter", heading: "inter", numbers: "inter" } });
    await render(<Fields />);
    const input = { px: 1, colour: inputColour() };
    expect(Object.fromEntries(bordered().map(([name, element]) => [name, lowerEdge(element)]))).toEqual(Object.fromEntries([...FIELDS, "amount"].map((name) => [name, input])));
  });

  it.each(looks)("is --destructive-ink with an error, also while it has focus, in the style $style, $mode", async ({ style, mode }) => {
    await applyLook({ style, mode, tokens: TOKENS, fonts: { body: "inter", heading: "inter", numbers: "inter" } });
    await render(<Fields invalid />);
    const error = { px: 1, colour: errorColour() };
    const errors = Object.fromEntries([...FIELDS, "amount"].map((name) => [name, error]));
    expect(Object.fromEntries(bordered().map(([name, element]) => [name, lowerEdge(element)]))).toEqual(errors);
    const focused: [string, unknown][] = [];
    for (const [name, element] of bordered()) {
      const control = name === "amount" ? element.querySelector("input") : element;
      (control as HTMLElement).focus({ focusVisible: true });
      // The border's colour moves over 150 ms in most styles.
      await Promise.all(element.getAnimations().map((one) => one.finished));
      focused.push([name, lowerEdge(element)]);
    }
    expect(Object.fromEntries(focused)).toEqual(errors);
  });

  it.each(looks)("gives way to the one of a choice and of focus in the style $style, $mode", async ({ style, mode }) => {
    await applyLook({ style, mode, tokens: TOKENS, fonts: { body: "inter", heading: "inter", numbers: "inter" } });
    await render(<Fields />);
    const input = inputColour();
    expect(lowerEdge(page.getByTestId("checked").element()).colour, "a checked checkbox").not.toBe(input);
    expect(lowerEdge(page.getByTestId("chosen").element()).colour, "a chosen radio").not.toBe(input);
    for (const [name, element] of bordered()) {
      const control = name === "amount" ? element.querySelector("input") : element;
      (control as HTMLElement).focus({ focusVisible: true });
      await expect.poll(() => lowerEdge(element).colour, { message: `${name} with focus` }).not.toBe(input);
    }
  });
});
