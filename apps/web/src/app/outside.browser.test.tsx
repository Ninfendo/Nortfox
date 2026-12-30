// SPDX-License-Identifier: AGPL-3.0-only

// The frame of the pages outside the app (docs/design/screens/login.md,
// section 1) takes its look from the web app's own classes. Tailwind builds
// them only because styles.css names the web app's sources with @source
// (plan 2.2): packages/ui's theme scans packages/ui alone. So these tests
// fail when that line goes: the word NortFox loses its space above, the
// column and the card go, and the skip link stays hidden when it has focus.
// A page outside the frame has the first style file alone. Every test loads
// the second too (test/setup.ts), which has the classes of the whole app
// (signed-in.css), so these tests switch it off.

import { sv, translator } from "@nortfox/i18n";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { OutsidePage } from "./outside.tsx";

const { t } = translator("sv", sv);

/** Switches the second style file off until the test has ended: the page has the first alone, as each page outside the frame has. */
function firstFileAlone(): void {
  const second = document.querySelector<HTMLStyleElement>('style[data-vite-dev-id$="/apps/web/src/signed-in.css"]')?.sheet;
  if (!second) {
    throw new Error("The test's page does not have the second style file.");
  }
  second.disabled = true;
  onTestFinished(() => {
    second.disabled = false;
  });
}

/** The frame, with an empty block as its content. */
async function renderFrame(width: number, height: number) {
  await page.viewport(width, height);
  await render(
    <OutsidePage>
      <div data-content />
    </OutsidePage>,
  );
  const main = document.querySelector("main");
  const card = main?.firstElementChild;
  const name = page.getByText(t("app.name")).element();
  if (main === null || !(card instanceof HTMLElement)) {
    throw new Error("The frame has no main element with a card in it.");
  }
  return { main: getComputedStyle(main), card: getComputedStyle(card), name: getComputedStyle(name) };
}

describe("the web app's CSS", () => {
  it("leaves out of both style files a class that only a test names, of the web app or of packages/ui, which would cost each load of them its bytes", async () => {
    // The second is the width of a box in packages/ui's amount-field.browser.test.tsx. The third is of the frame below.
    const screen = await render(
      <>
        <div data-testid="web" className="w-[4321px]" />
        <div data-testid="ui" className="w-[640px]" />
        <div data-testid="page" className="max-w-[400px]" />
      </>,
    );
    const box = (id: string) => getComputedStyle(screen.getByTestId(id).element());
    expect(box("web").width).not.toBe("4321px");
    expect(box("ui").width).not.toBe("640px");
    firstFileAlone();
    expect(box("page").maxWidth).toBe("400px");
  });
});

describe("the frame of the pages outside the app", () => {
  beforeEach(firstFileAlone);

  it("puts space above the word NortFox, and fills the width of a phone with no card", async () => {
    const { main, card, name } = await renderFrame(360, 640);
    expect(name.paddingTop).toBe("24px");
    expect(main.maxWidth).toBe("none");
    expect(card.borderTopWidth).toBe("0px");
  });

  it("shows one column of 400 px with a card on a wide screen", async () => {
    const { main, card, name } = await renderFrame(1280, 800);
    expect(name.paddingTop).toBe("40px");
    expect(main.maxWidth).toBe("400px");
    expect(card.borderTopWidth).toBe("1px");
    expect(card.paddingTop).toBe("32px");
  });

  it("shows no card at 599 px", async () => {
    const { main, card, name } = await renderFrame(599, 800);
    expect(name.paddingTop).toBe("24px");
    expect(main.maxWidth).toBe("none");
    expect(card.borderTopWidth).toBe("0px");
    expect(card.paddingTop).toBe("0px");
  });

  it("shows the column of 400 px with its card from 600 px", async () => {
    const { main, card, name } = await renderFrame(600, 800);
    expect(name.paddingTop).toBe("40px");
    expect(main.maxWidth).toBe("400px");
    expect(card.borderTopWidth).toBe("1px");
    expect(card.paddingTop).toBe("32px");
  });

  it.each([
    [600, 552],
    [620, 572],
    [640, 592],
    [687, 639],
    [688, 640],
    [1280, 640],
  ])("keeps at least 24 px on each side of the company picker's card, at most 640 px wide, at %i px, where it is %i px wide (login.md, section 1)", async (width, cardWidth) => {
    await page.viewport(width, 800);
    await render(
      <OutsidePage wide>
        <div data-content />
      </OutsidePage>,
    );
    const card = document.querySelector("main")?.firstElementChild;
    if (!(card instanceof HTMLElement)) {
      throw new Error("The frame has no card.");
    }
    const box = card.getBoundingClientRect();
    expect(getComputedStyle(card).borderTopWidth).toBe("1px");
    expect(box.width).toBe(cardWidth);
    expect(box.left).toBe((width - cardWidth) / 2);
    expect(document.documentElement.clientWidth - box.right).toBe((width - cardWidth) / 2);
  });

  it.each([
    [599, 567],
    [600, 520],
    [1280, 520],
  ])("gives the consent page its column of 520 px from 600 px: at %i px it is %i px wide (login.md, section 1)", async (width, cardWidth) => {
    await page.viewport(width, 800);
    await render(
      <OutsidePage consent>
        <div data-content />
      </OutsidePage>,
    );
    const card = document.querySelector("main")?.firstElementChild;
    if (!(card instanceof HTMLElement)) {
      throw new Error("The frame has no card.");
    }
    expect(card.getBoundingClientRect().width).toBe(cardWidth);
    expect(getComputedStyle(card).borderTopWidth).toBe(width < 600 ? "0px" : "1px");
  });

  it("shows the skip link when it has focus, as the first Tab stop", async () => {
    await renderFrame(1280, 800);
    const skip = page.getByRole("link", { name: t("outside.skip") }).element();
    expect(skip.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    await userEvent.tab();
    expect(document.activeElement).toBe(skip);
    expect(skip.getBoundingClientRect().width).toBeGreaterThan(1);
    expect(getComputedStyle(skip).position).toBe("absolute");
  });
});
