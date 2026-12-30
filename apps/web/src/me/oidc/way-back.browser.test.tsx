// SPDX-License-Identifier: AGPL-3.0-only

// The way back from the link page (issue #148, The link page). What it says
// and what takes the focus is tested where the person sees it, with the page
// itself (link-page.browser.test.tsx).

import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { useWayBack } from "./way-back.tsx";

it("needs a WayBackProvider, which keeps it above the link page and the sections", async () => {
  function Probe() {
    let error = "";
    try {
      useWayBack();
    } catch (thrown) {
      error = String(thrown);
    }
    return <output data-error={error} />;
  }
  const shown = await render(<Probe />);
  expect(shown.container.querySelector("output")?.getAttribute("data-error")).toBe("Error: useWayBack needs a WayBackProvider.");
});
