// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxGroup, ComboboxInput, ComboboxItem, ComboboxLabel, ComboboxList, ComboboxSeparator } from "./combobox.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const SEARCH = t("scope.companies");
const ALL = t("appearance.row-tint.all");
const NONE = t("appearance.radius.none");
const COMPANIES = ["Kilvant AB", "Zorbex Handel AB", "Kilvant Bygg AB"];

describe("Combobox", () => {
  it("lists what the search finds, moves with the arrow keys and chooses with Enter", async () => {
    const chosen = vi.fn();
    await render(
      <Combobox items={COMPANIES} onValueChange={chosen}>
        <ComboboxInput aria-label={SEARCH} className="w-80" />
        <ComboboxContent>
          <ComboboxEmpty>{NONE}</ComboboxEmpty>
          <ComboboxGroup>
            <ComboboxLabel>{ALL}</ComboboxLabel>
            <ComboboxList>
              {(item: string) => (
                <ComboboxItem key={item} value={item}>
                  {item}
                </ComboboxItem>
              )}
            </ComboboxList>
          </ComboboxGroup>
          <ComboboxSeparator />
        </ComboboxContent>
      </Combobox>,
    );
    const input = page.getByRole("combobox", { name: SEARCH });
    await expect.element(input).toHaveClass("cn-combobox-input", "w-80");
    await userEvent.type(input, "Kilvant");
    await expect.poll(() => page.getByRole("option").elements().map((option) => option.textContent)).toEqual(["Kilvant AB", "Kilvant Bygg AB"]);
    await expect.element(page.getByRole("group", { name: ALL })).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(chosen).toHaveBeenLastCalledWith("Kilvant Bygg AB", expect.anything());
    await expect.element(input).toHaveValue("Kilvant Bygg AB");
  });

  it("has an opaque list, so its texts keep their contrast over the sidebar of every menu colour that it opens over (theming.md)", async () => {
    await render(
      <Combobox items={COMPANIES}>
        <ComboboxInput aria-label={SEARCH} />
        <ComboboxContent aria-label={ALL}>
          <ComboboxList>
            {(item: string) => (
              <ComboboxItem key={item} value={item}>
                {item}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>,
    );
    await userEvent.type(page.getByRole("combobox", { name: SEARCH }), "Kilvant");
    const list = page.getByRole("option", { name: "Kilvant AB" }).element().closest("[data-slot=combobox-content]");
    const style = list === null ? undefined : getComputedStyle(list);
    expect([style?.backgroundColor, style?.opacity]).toEqual(["oklch(1 0 0)", "1"]);
  });

  it("says when the search finds nothing", async () => {
    await render(
      <Combobox items={COMPANIES}>
        <ComboboxInput aria-label={SEARCH} />
        <ComboboxContent className="w-96" side="top" align="end">
          <ComboboxEmpty>{NONE}</ComboboxEmpty>
          <ComboboxList>
            {(item: string) => (
              <ComboboxItem key={item} value={item}>
                {item}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>,
    );
    await userEvent.type(page.getByRole("combobox", { name: SEARCH }), "Qx");
    await expect.element(page.getByText(NONE)).toBeVisible();
  });
});
