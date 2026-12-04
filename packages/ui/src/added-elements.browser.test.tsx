// SPDX-License-Identifier: AGPL-3.0-only

// Only theme/apply.ts makes an element that loads a file (plan 2.12). ESLint
// reads only the code as written, so it lets through a tag's name that is
// built at run time. The browser tests' setup (test/setup.ts) watches the
// page while each test runs, and fails a test in which a <link>, <style> or
// <script> is added. These probes build each tag's name at run time, as lint
// cannot read it, and show that the setup finds the element.

import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { addedElements, allowLookLinks, checkAddedElements } from "../test/added-elements.ts";
import { FONTS } from "./fonts/fonts.ts";
import { applyLook, STYLE_FILES } from "./theme/apply.ts";

/** A tag's name, built from parts at run time, so that lint cannot read it. */
const built = (...parts: string[]): string => parts.join("");

const LINK = built("li", "nk");
const STYLE = built("st", "yle");
const SCRIPT = built("scr", "ipt");

/** A file that loads nothing. */
const EMPTY_SHEET = "data:text/css,";

function LinkProbe({ marks = {}, href = EMPTY_SHEET }: { readonly marks?: Readonly<Record<string, string>>; readonly href?: string }) {
  const Tag = LINK as "link";
  return <Tag rel="stylesheet" href={href} {...marks} />;
}

function StyleProbe() {
  const Tag = STYLE as "style";
  return <Tag />;
}

function ScriptProbe() {
  const Tag = SCRIPT as "script";
  return <Tag />;
}

/** A stylesheet with a precedence, which React puts in the page's head. */
function HeadLinkProbe() {
  const Tag = LINK as "link";
  return <Tag rel="stylesheet" href={EMPTY_SHEET} precedence="probe" />;
}

/** A link inside another element. */
function NestedLinkProbe() {
  return (
    <div>
      <LinkProbe />
    </div>
  );
}

const look = { style: "lyra", mode: "light", tokens: [], fonts: { body: "oxanium", heading: "oxanium", numbers: "inter" } } as const;

describe("the setup fails a test in which an element that loads a file is added (plan 2.12)", () => {
  it.fails("fails the test of a component that builds the tag name link at run time", async () => {
    await render(<LinkProbe />);
  });

  it.fails("fails a test that puts a look on the page, outside the tests of theme/apply.ts", async () => {
    await applyLook(look);
  });

  it.each([
    [LINK, "in the body", LinkProbe, document.body],
    [STYLE, "in the body", StyleProbe, document.body],
    [SCRIPT, "in the body", ScriptProbe, document.body],
    [LINK, "in the head", HeadLinkProbe, document.head],
    [LINK, "inside another element", NestedLinkProbe, document.body],
  ])("finds the <%s> that a component adds %s, though lint lets it through", async (tag, _where, Probe, part) => {
    await render(<Probe />);
    const added = addedElements();
    // React puts a preload link before a stylesheet with a precedence: a link too.
    expect(new Set(added.map((element) => element.localName))).toEqual(new Set([tag]));
    expect(added.every((element) => part.contains(element))).toBe(true);
  });

  it("finds an element that a component adds and takes away again", async () => {
    const { unmount } = await render(<LinkProbe />);
    await unmount();
    const added = addedElements();
    expect(added.map((element) => element.localName)).toEqual([LINK]);
    expect(added[0]?.isConnected).toBe(false);
  });

  it("says which element was added, and which module makes one", async () => {
    await render(<StyleProbe />);
    expect(() => {
      checkAddedElements();
    }).toThrow(/added 1 element that loads a file or holds CSS or code: <style><\/style>\. Only packages\/ui\/src\/theme\/apply\.ts makes one/);
  });

  it("lets a component through that adds no such element", async () => {
    await render(
      <div>
        <span />
      </div>,
    );
    expect(addedElements()).toEqual([]);
  });
});

describe("the tests of theme/apply.ts let its own links through", () => {
  allowLookLinks();

  it("lets the links of a look through", async () => {
    await applyLook(look);
    expect(addedElements()).toEqual([]);
  });

  it.each([
    ["a link with no mark", {}, STYLE_FILES.vega],
    ["a style's mark with an address that no style has", { "data-nortfox-style": "" }, EMPTY_SHEET],
    ["a font's mark with the address of another font", { "data-nortfox-font": "inter" }, FONTS.lora.css],
    ["a font's mark that names no font", { "data-nortfox-font": "kilvant" }, FONTS.lora.css],
  ])("still finds %s", async (_case, marks, href) => {
    await render(<LinkProbe marks={marks} href={href} />);
    expect(addedElements().map((element) => element.localName)).toEqual([LINK]);
  });
});
