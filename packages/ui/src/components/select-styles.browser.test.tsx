// SPDX-License-Identifier: AGPL-3.0-only

// The height of a closed Select in each of shadcn's eight styles
// (docs/design/theming.md, Styles). The control grows with a text that
// breaks (select.browser.test.tsx), so its classes may not give it another
// height with a text of one line. The style's own is read off a plain
// element with the style's class alone.

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { allowLookLinks } from "../../test/added-elements.ts";
import { applyLook, STYLE_FILES, type StyleName } from "../theme/apply.ts";
import { UiProvider } from "./provider.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select.tsx";

// These tests put looks on the page, so the setup lets theme/apply.ts's own links through.
allowLookLinks();

// A text of the catalogue, as a screen's is.
const { t } = translator("sv", sv);
const LABEL = t("user-menu.language");

describe("a closed Select with a text of one line", () => {
  it.each(Object.keys(STYLE_FILES) as StyleName[])("is as high as the style makes it: %s", async (style) => {
    await applyLook({ style, mode: "light", tokens: [], fonts: { body: "inter", heading: "inter", numbers: "inter" } });
    await render(
      <UiProvider>
        <button type="button" data-testid="plain" data-size="default" className="cn-select-trigger" />
        <Select items={{ sv: LABEL }} value="sv" onValueChange={vi.fn()}>
          <SelectTrigger aria-label={LABEL}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent aria-label={LABEL}>
            <SelectItem value="sv">{LABEL}</SelectItem>
          </SelectContent>
        </Select>
      </UiProvider>,
    );
    const height = (part: { readonly element: () => Element }) => part.element().getBoundingClientRect().height;
    const plain = height(page.getByTestId("plain"));
    expect(plain).toBeGreaterThanOrEqual(24);
    expect(height(page.getByRole("combobox", { name: LABEL }))).toBe(plain);
  });
});
