// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import * as ui from "./index.ts";

describe("packages/ui", () => {
  it("offers the components, the class helper and the theme runtime", () => {
    for (const name of [
      "Amount",
      "AmountField",
      "NumberFormProvider",
      "useNumberForm",
      "Button",
      "Spinner",
      "Input",
      "Field",
      "Popover",
      "Combobox",
      "Menu",
      "Dialog",
      "SheetContent",
      "RadioGroup",
      "RadioOption",
      "RadioTile",
      "RadioSwatch",
      "Checkbox",
      "Switch",
      "MenuRadioGroup",
      "MenuRadioItem",
      "Tooltip",
      "Separator",
      "Skeleton",
      "Badge",
      "Initials",
      "Alert",
      "ScrollArea",
      "Select",
      "SelectContent",
      "SelectItem",
      "SelectTrigger",
      "SelectValue",
      "SidebarProvider",
      "UiProvider",
      "cn",
      "applyLook",
      "STYLE_FILES",
      "FONTS",
      "fontStack",
    ]) {
      expect(ui, name).toHaveProperty(name);
    }
  });
});
