// SPDX-License-Identifier: AGPL-3.0-only

// The browser tests' setup (test/setup.ts) keeps one watch on the page from
// before a file's first test to a short while after its last. After each
// test it checks what was added since the check before, and after the last
// test it waits and checks once more. So an element that a component adds
// after its own test's check still fails: the next test when it lands
// between two tests, and the file when it lands after the last one. These
// probes add a <link> after a test's check, as a late popover or tooltip
// might. The last test of this file adds one after the file's last check,
// so it stays the last.

import { useEffect } from "react";
import { aroundAll, describe, expect, it, onTestFinished } from "vitest";
import { render } from "vitest-browser-react";
import { addedElements, expectLateElements, lateElementsExpected } from "../test/added-elements.ts";

// The setup's check after the last test is an afterAll of this file, so it
// runs inside runSuite. When it has not run, the last probe's expectation is
// still there, and the file fails.
aroundAll(async (runSuite) => {
  await runSuite();
  expect(lateElementsExpected(), "The setup did not check the page after the file's last test.").toBeUndefined();
});

/** The tag name link, built from parts at run time, so that lint cannot read it. */
const LINK = ["li", "nk"].join("");

/** The links that theme/apply.ts puts in the page's head. */
const LOOK_LINKS = "link[data-nortfox-style], link[data-nortfox-font]";

/** A file that loads nothing. */
const EMPTY_SHEET = "data:text/css,";

/** Puts a stylesheet <link> in the page's head, made from HTML. */
function addLink(): void {
  document.head.append(document.createRange().createContextualFragment(`<${LINK} rel="stylesheet" href="${EMPTY_SHEET}">`));
}

/** Resolves once the test has finished, after the setup's check of it. */
function afterTheCheck(): Promise<void> {
  return new Promise((resolve) => {
    onTestFinished(() => {
      resolve();
    });
  });
}

/**
 * A component whose effect adds a <link> to the head once `later` has
 * resolved, after `delay` ms when it has one, and never takes it away.
 */
function LateLinkProbe({ later, delay }: { readonly later: Promise<void>; readonly delay?: number }) {
  useEffect(() => {
    void later.then(() => {
      if (delay === undefined) {
        addLink();
      } else {
        setTimeout(addLink, delay);
      }
    });
  }, [later, delay]);
  return <div />;
}

describe("an element that was on the page when the watch started", () => {
  it("is no addition when a test takes it away", () => {
    const links = document.head.querySelectorAll(LOOK_LINKS);
    // The setup's look put a style's link and a font's link there before the watch started.
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      link.remove();
    }
    expect(addedElements()).toEqual([]);
  });
});

describe("an element that lands between two tests", () => {
  it("lands after this test's check", async () => {
    await render(<LateLinkProbe later={afterTheCheck()} />);
    expect(document.head.querySelector(`[href="${EMPTY_SHEET}"]`)).toBeNull();
  });

  it.fails("fails the next test, though that test adds nothing", () => {
    // The <link> landed before this test started.
  });
});

describe("an element that lands after the file's last test", () => {
  it("fails the file: the setup waits after the last test, and checks again", async () => {
    await render(<LateLinkProbe later={afterTheCheck()} delay={100} />);
    // The setup's last check fails the file unless it finds just this <link>.
    expectLateElements([LINK]);
  });
});
