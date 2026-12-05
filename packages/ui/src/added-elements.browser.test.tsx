// SPDX-License-Identifier: AGPL-3.0-only

// Only theme/apply.ts makes an element that loads a file (plan 2.12). ESLint
// reads only the code as written, so it lets through a tag's name that is
// built at run time. The browser tests' setup (test/setup.ts) watches the
// page, and after each test it fails the test when a <link>, <style> or
// <script> was added, or a frame or a shadow root, which the watch does not
// see into. These probes build each tag's name at run time, as lint cannot
// read it, and show that the setup finds the element. The probes of an
// element that lands after a test's check are in late-elements.browser.test.tsx.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { beforeEach, describe, expect, it } from "vitest";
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

/** A stylesheet <link> and a <style>, as HTML. */
const LINK_AND_STYLE = `<${LINK} rel="stylesheet" href="${EMPTY_SHEET}"><${STYLE}></${STYLE}>`;

/** The links that theme/apply.ts puts in the page's head. */
const LOOK_LINKS = "link[data-nortfox-style], link[data-nortfox-font]";

// Each test starts with no look's links in the head, also the setup's, so
// applyLook adds its links in each test that calls it, whatever ran before.
// The watch has started then, and a link taken away is not an addition.
beforeEach(() => {
  for (const link of document.head.querySelectorAll(LOOK_LINKS)) {
    link.remove();
  }
});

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
    }).toThrow(
      /^1 element that packages\/ui does not make was added in this test, or after the check of the test before it: <style><\/style>\. Only packages\/ui\/src\/theme\/apply\.ts makes a <link>, <style> or <script>/,
    );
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

/** A host whose open shadow root a portal renders a <link> into, as a widget that keeps its styles to itself might. */
function ShadowPortalProbe() {
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  const Tag = LINK as "link";
  return (
    <div
      ref={(host) => {
        if (host !== null && host.shadowRoot === null) {
          setRoot(host.attachShadow({ mode: "open" }));
        }
      }}
    >
      {root !== null && createPortal(<Tag rel="stylesheet" href={EMPTY_SHEET} />, root)}
    </div>
  );
}

describe("a portal into a shadow root", () => {
  it("fails the test: the shadow root counts as added, since the watch does not see into it", async () => {
    const { container } = await render(<ShadowPortalProbe />);
    const host = container.firstElementChild;
    // The link is there, in the shadow root, out of the page's own tree.
    expect(host?.shadowRoot?.querySelector(LINK)).toBeInstanceOf(HTMLLinkElement);
    const added = addedElements();
    expect(added).toHaveLength(1);
    expect(added[0]).toBe(host);
  });

  it("says that the element holds a shadow root", async () => {
    await render(<ShadowPortalProbe />);
    expect(() => {
      checkAddedElements();
    }).toThrow(/^1 element that packages\/ui does not make was added in this test, .*: a shadow root on <div>.*packages\/ui makes no frame and no shadow root/);
  });
});

/** A host whose closed shadow root an effect fills with a <link> and a <style>; it gives the root to the test. */
function ShadowAppendProbe({ onRoot }: { readonly onRoot: (root: ShadowRoot) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (host.current !== null) {
      const root = host.current.attachShadow({ mode: "closed" });
      root.innerHTML = LINK_AND_STYLE;
      onRoot(root);
    }
  }, [onRoot]);
  return <div ref={host} />;
}

describe("an element appended to a shadow root", () => {
  it("fails the test, also when the root is closed", async () => {
    const roots: ShadowRoot[] = [];
    const { container } = await render(
      <ShadowAppendProbe
        onRoot={(root) => {
          roots.push(root);
        }}
      />,
    );
    expect(roots[0]?.querySelectorAll(`${LINK}, ${STYLE}`)).toHaveLength(2);
    const added = addedElements();
    expect(added).toHaveLength(1);
    expect(added[0]).toBe(container.firstElementChild);
  });
});

describe("a shadow root that HTML declares", () => {
  /** HTML that declares a closed shadow root with a <link> and a <style> in it. */
  const declared = `<div><template shadowrootmode="closed">${LINK_AND_STYLE}</template></div>`;

  /** The <div> that a test renders, whose children React does not hold, so a test may change them. */
  async function target(): Promise<Element> {
    const { container } = await render(<div />);
    const div = container.firstElementChild;
    if (div === null) {
      throw new Error("The test rendered no <div>.");
    }
    return div;
  }

  it.each([
    [
      "an element's setHTMLUnsafe",
      (element: Element) => {
        element.setHTMLUnsafe(declared);
      },
    ],
    [
      "Document.parseHTMLUnsafe",
      (element: Element) => {
        element.append(...Document.parseHTMLUnsafe(declared).body.childNodes);
      },
    ],
  ])("fails the test when it comes through %s", async (_how, put) => {
    const div = await target();
    put(div);
    // The HTML gave a shadow root: no <template> is left in the page's tree.
    expect(div.querySelector("div")).not.toBeNull();
    expect(div.querySelector("template")).toBeNull();
    const added = addedElements();
    expect(added.map((element) => [element.localName, element.getAttribute("shadowrootmode")])).toEqual([["template", "closed"]]);
  });

  it("lets HTML through that declares no shadow root", async () => {
    const div = await target();
    div.setHTMLUnsafe("<p><template><span></span></template></p>");
    expect(div.querySelector("template")).not.toBeNull();
    expect(addedElements()).toEqual([]);
  });
});

/** A frame whose document an effect puts a <link> and a <style> in; it gives the frame to the test. */
function FrameAppendProbe({ onFrame }: { readonly onFrame: (frame: HTMLIFrameElement) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const head = frame.current?.contentDocument?.head;
    if (frame.current !== null && head !== undefined) {
      head.innerHTML = LINK_AND_STYLE;
      onFrame(frame.current);
    }
  }, [onFrame]);
  return <iframe ref={frame} />;
}

describe("an element appended to a frame's document", () => {
  it("fails the test: the frame counts as added, since the watch does not see into its document", async () => {
    const frames: HTMLIFrameElement[] = [];
    await render(
      <FrameAppendProbe
        onFrame={(frame) => {
          frames.push(frame);
        }}
      />,
    );
    expect(frames[0]?.contentDocument?.head.querySelectorAll(`${LINK}, ${STYLE}`)).toHaveLength(2);
    const added = addedElements();
    expect(added).toHaveLength(1);
    expect(added[0]).toBe(frames[0]);
  });

  it.each(["iframe", "frame", "object", "embed"])("finds an <%s>, which holds a document of its own", async (tag) => {
    const Tag = tag as "iframe";
    await render(<Tag />);
    expect(addedElements().map((element) => element.localName)).toEqual([tag]);
  });
});

/**
 * A component whose effect puts a box with an element in it on the page,
 * made from HTML, so that a <script> runs, and takes the element out of the
 * box at once, before the watch reads the box.
 */
function TakenOutProbe({ html }: { readonly html: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = document.createRange().createContextualFragment(`<div>${html}</div>`).firstElementChild;
    if (host.current !== null && box !== null) {
      host.current.append(box);
      box.firstElementChild?.remove();
    }
  }, [html]);
  return <div ref={host} />;
}

describe("an element that is put on the page inside a box and taken out at once", () => {
  it.each([
    [LINK, `<${LINK} rel="stylesheet" href="${EMPTY_SHEET}">`],
    [STYLE, `<${STYLE}></${STYLE}>`],
  ])("is found: a <%s>", async (tag, html) => {
    const { container } = await render(<TakenOutProbe html={html} />);
    // The box is on the page, and the element no longer in it.
    const box = container.firstElementChild?.firstElementChild;
    expect(box?.isConnected).toBe(true);
    expect(box?.children).toHaveLength(0);
    expect(addedElements().map((element) => element.localName)).toEqual([tag]);
  });

  it("is found: a <script>, which ran", async () => {
    let ran = 0;
    const count = () => {
      ran += 1;
    };
    document.addEventListener("nortfox-probe-ran", count);
    await render(<TakenOutProbe html={`<${SCRIPT}>document.dispatchEvent(new Event("nortfox-probe-ran"));</${SCRIPT}>`} />);
    document.removeEventListener("nortfox-probe-ran", count);
    expect(ran).toBe(1);
    const added = addedElements();
    expect(added.map((element) => element.localName)).toEqual([SCRIPT]);
    expect(added[0]?.isConnected).toBe(false);
  });
});

describe("the tests of theme/apply.ts let its own links through", () => {
  allowLookLinks();

  it("lets the links of a look through", async () => {
    expect(document.head.querySelectorAll(LOOK_LINKS)).toHaveLength(0);
    await applyLook(look);
    // The look added its style's link and its fonts' links in this test, and the setup let them through.
    const links = [...document.head.querySelectorAll(LOOK_LINKS)].map((link) => [
      link.getAttribute("data-nortfox-style") ?? link.getAttribute("data-nortfox-font"),
      link.getAttribute("href"),
    ]);
    expect(links.sort()).toEqual([
      ["", STYLE_FILES.lyra],
      ["inter", FONTS.inter.css],
      ["oxanium", FONTS.oxanium.css],
    ]);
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

  it("still finds a frame and a shadow root", async () => {
    await render(<ShadowPortalProbe />);
    await render(<iframe />);
    expect(addedElements().map((element) => element.localName).sort()).toEqual(["div", "iframe"]);
  });
});
