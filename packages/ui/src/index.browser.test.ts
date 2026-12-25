// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import * as ui from "./index.ts";

describe("packages/ui", () => {
  it("offers the components, the class helper and the theme runtime", () => {
    for (const name of [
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
      "Table",
      "TableBody",
      "TableCell",
      "TableHead",
      "TableHeader",
      "TableRow",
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
