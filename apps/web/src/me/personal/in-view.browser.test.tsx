// SPDX-License-Identifier: AGPL-3.0-only

// What has the focus stands inside the window once a dialog has closed over
// Personuppgifter, or a code was refused (issue #148, X6; docs/design/
// screens/profile.md, The verification dialog): the row's "Ändra", which the
// notice and a long value have pushed down, the code field with its error and
// its buttons, and the number that was added. Base UI gives the focus back
// without scrolling, and a field that has the focus already is not scrolled
// to again, so the page does it. The windows are those of phones, and the
// font the browser's own and twice as large. The people are made up.

import type { Operations } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, NO_METHODS, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { CODE, PASSWORD, WRONG_CODE, button, field, notice, open, password, personServer, row, valueOf, verify } from "../../../test/personal-rows.ts";
import { renderApp } from "../../../test/render-app.tsx";

const PIN = "19900101-2385";
const WITH_BANKID: Partial<Operations> = { getLoginMethods: () => Promise.resolve({ ...NO_METHODS, bankId: true }) };
/** The focus ring's 2 px, 2 px from the control (docs/design/rules.md, section 9). */
const RING = 4;

const dialogs = () => page.getByRole("dialog").elements();
/** Whether the element stands whole in the window, with room for `around` px over and under it. */
function inWindow(element: Element | null | undefined, around = 0): boolean {
  const { top, bottom } = element?.getBoundingClientRect() ?? { top: -Infinity, bottom: Infinity };
  return top >= around && bottom <= window.innerHeight - around;
}
/** Scrolls the page until the element's top stands `top` px from the window's top, or as near as the page can. */
function placeAt(element: Element, top: number): void {
  window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - top);
}

async function shown(client: Operations) {
  await renderApp(client, "/me");
  await expect.poll(() => row("Mobilnummer")).toBeDefined();
}

/** Once the dialog has gone: the focus is on the control, and it stands in the window, with its ring. */
async function focusShows(control: () => Element | null) {
  await expect.poll(dialogs).toEqual([]);
  await expect.poll(() => document.activeElement).toBe(control());
  await expect.poll(() => inWindow(control(), RING)).toBe(true);
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  await setDefaultFontSize(16);
  await page.viewport(1280, 800);
  vi.restoreAllMocks();
});

describe("after a saved change, Ändra has the focus inside the window", () => {
  it.each([
    { width: 360, height: 740, font: 16 },
    { width: 320, height: 568, font: 16 },
    { width: 768, height: 700, font: 24 },
  ])("a mobile number that a person gives with the keys, which the notice pushes down: $width x $height, a font of $font px", async ({ width, height, font }) => {
    await page.viewport(width, height);
    await setDefaultFontSize(font);
    await shown(personServer().client());
    // As low in the window as the browser leaves it.
    const change = button("Ändra mobilnummer");
    placeAt(change.element(), height - change.element().getBoundingClientRect().height - RING);
    (change.element() as HTMLElement).focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    await expect.element(field("Mobilnummer")).toHaveFocus();
    await userEvent.fill(field("Mobilnummer"), "070-174 06 07");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(notice("Mobilnumret är sparat.")).toBeInTheDocument();
    await focusShows(() => change.element());
  });

  it.each([
    { width: 320, height: 568, font: 16 },
    { width: 360, height: 640, font: 16 },
    { width: 320, height: 568, font: 32 },
    { width: 768, height: 700, font: 32 },
  ])("a name of 100 characters in one word: $width x $height, a font of $font px", async ({ width, height, font }) => {
    await page.viewport(width, height);
    await setDefaultFontSize(font);
    await shown(personServer().client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Åsa".padEnd(100, "sa"));
    await userEvent.fill(field("Efternamn"), "Ek");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => valueOf("Namn")).toMatch(/ Ek$/u);
    await focusShows(() => button("Ändra namn").element());
  });

  it("the page stands still when the control is in the window already", async () => {
    await page.viewport(360, 740);
    await shown(personServer().client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    const before = window.scrollY;
    await userEvent.keyboard("{Escape}");
    await focusShows(() => button("Spara").element());
    expect(window.scrollY).toBe(before);
  });
});

describe("a value that the server or the page refuses shows why inside the window", () => {
  it("the server's own refusal of a value, whose field has the focus once the dialog has closed", async () => {
    await page.viewport(320, 568);
    const { client, updateMe } = personServer();
    updateMe.mockImplementationOnce(() => Promise.reject(refusal(400, "bad-format", "Made-up detail.", { errors: [{ pointer: "/mobile", code: "bad-format", detail: "Made-up detail." }] })));
    await shown(client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "made-up");
    placeAt(field("Mobilnummer").element(), 568 - 45);
    await userEvent.keyboard("{Enter}");
    await verify();
    const said = () => row("Mobilnummer")?.querySelector("[role=alert]");
    await expect.poll(() => said()?.textContent).toBe("Ange ett mobilnummer på högst 50 tecken, på en rad.");
    await focusShows(() => field("Mobilnummer").element());
    await expect.poll(() => inWindow(said())).toBe(true);
  });

  it("an empty field, which has the focus already", async () => {
    await page.viewport(320, 568);
    await shown(personServer(SESSION, { mobile: "070-174 06 07" }).client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "");
    placeAt(field("Mobilnummer").element(), 568 - 45);
    await userEvent.keyboard("{Enter}");
    await expect.element(field("Mobilnummer")).toHaveAccessibleDescription("Ange ett mobilnummer på högst 50 tecken, på en rad.");
    await expect.element(field("Mobilnummer")).toHaveFocus();
    await expect.poll(() => inWindow(row("Mobilnummer")?.querySelector("[role=alert]"))).toBe(true);
  });
});

describe("what a dialog says of its fields shows, also in a dialog that is higher than the window and scrolls", () => {
  /** Whether the element stands whole in the part of the dialog that shows. */
  const inDialog = (element: Element | null | undefined, around = 0) => {
    const box = dialogs()[0]?.getBoundingClientRect() ?? { top: 0, bottom: 0 };
    const { top, bottom } = element?.getBoundingClientRect() ?? { top: -Infinity, bottom: Infinity };
    return top >= box.top + around && bottom <= box.bottom - around;
  };
  const said = (text: string) => [...document.querySelectorAll("[role=dialog] [role=alert]")].find((one) => one.textContent === text);
  /** Scrolls the dialog until the field stands at its lower edge. */
  const low = (element: Element) => {
    const box = dialogs()[0];
    box?.scrollBy(0, element.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom + RING);
  };
  const WINDOWS = [
    { width: 320, height: 568 },
    { width: 360, height: 640 },
  ];

  it.each(WINDOWS)("Lösenord: $width x $height, a font of 32 px", async ({ width, height }) => {
    await page.viewport(width, height);
    await setDefaultFontSize(32);
    const { client, updateMe } = personServer();
    updateMe.mockImplementation(() => Promise.reject(refusal(422, "verification-failed", "Made-up detail.", { pointer: "/verification" })));
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    for (const [typed, why] of [
      ["", "Ange ditt lösenord."],
      [PASSWORD, "Lösenordet stämmer inte."],
    ] as const) {
      await userEvent.fill(password(), typed);
      low(password().element());
      await userEvent.keyboard("{Enter}");
      await expect.element(password()).toHaveAccessibleDescription(why);
      await expect.element(password()).toHaveFocus();
      await expect.poll(() => [inDialog(said(why)), inDialog(password().element(), RING)]).toEqual([true, true]);
    }
  });

  it.each(WINDOWS)("Personnummer: $width x $height, a font of 32 px", async ({ width, height }) => {
    await page.viewport(width, height);
    await setDefaultFontSize(32);
    const { client, addPersonalIdentityNumber } = personServer();
    addPersonalIdentityNumber.mockImplementation(() => Promise.reject(refusal(400, "bad-format", "Made-up detail.", { errors: [{ pointer: "/personalIdentityNumber", code: "invalid-personal-identity-number", detail: "Made-up detail." }] })));
    await shown(client(WITH_BANKID));
    await userEvent.click(button("Lägg till personnummer"));
    const pin = field("Personnummer");
    await expect.element(pin).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    for (const typed of ["9001012385", PIN]) {
      await userEvent.fill(pin, typed);
      low(pin.element());
      await userEvent.keyboard("{Enter}");
      const why = () => pin.element().closest("[data-slot=field]")?.querySelector("[role=alert]");
      await expect.poll(() => why()?.textContent).toMatch(typed === PIN ? /^Personnumret är inte giltigt/u : /^Ange personnumret/u);
      await expect.element(pin).toHaveFocus();
      await expect.poll(() => [inDialog(why()), inDialog(pin.element(), RING)]).toEqual([true, true]);
    }
  });
});

describe("the code step of a new e-mail address stands inside the window", () => {
  const code = () => field("Verifieringskod");
  const form = () => code().element().closest("form");
  const said = () => form()?.querySelector("[role=alert]");

  it.each([
    { width: 320, height: 568, font: 16 },
    { width: 375, height: 667, font: 16 },
    { width: 390, height: 664, font: 16 },
    { width: 360, height: 640, font: 32 },
  ])("its field with the focus after the password, and its text after a code that is too short or wrong: $width x $height, a font of $font px", async ({ width, height, font }) => {
    await page.viewport(width, height);
    await setDefaultFontSize(font);
    await shown(personServer().client());
    const change = button("Ändra personlig e-post");
    placeAt(change.element(), height - change.element().getBoundingClientRect().height - RING);
    await userEvent.click(change);
    await userEvent.fill(field("Personlig e-post"), "elin.ny@example.org");
    await userEvent.keyboard("{Enter}");
    await verify();
    await focusShows(() => code().element());
    // The whole step where the window has room for it, with its text over the field and its buttons under it.
    if (font === 16) {
      expect(inWindow(form())).toBe(true);
    }
    for (const [typed, why] of [
      ["41730", "Ange koden med sex siffror."],
      [WRONG_CODE, "Koden stämmer inte."],
    ] as const) {
      await userEvent.fill(code(), typed);
      // The field as low as it can be, with its text under the window.
      placeAt(code().element(), height - code().element().getBoundingClientRect().height - RING);
      await userEvent.keyboard("{Enter}");
      await expect.element(code()).toHaveAccessibleDescription(why);
      await expect.element(code()).toHaveFocus();
      await expect.poll(() => [inWindow(said()), inWindow(code().element(), RING)]).toEqual([true, true]);
      if (font === 16) {
        expect(inWindow(form())).toBe(true);
      }
    }
    await userEvent.fill(code(), CODE);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => valueOf("Personlig e-post")).toBe("elin.ny@example.org");
    await focusShows(() => change.element());
  });

  it("a wrong code moves nothing for a person who has gone to another row", async () => {
    await page.viewport(320, 568);
    const server = personServer(SESSION, { emailChange: { email: "elin.ny@example.org", expiresAt: "2026-12-30T10:20:00.000Z" } });
    await shown(server.client());
    let refuse: () => void = () => undefined;
    server.confirmPersonalEmail.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          refuse = () => {
            reject(refusal(422, "verification-failed", "Made-up detail.", { pointer: "/code" }));
          };
        }),
    );
    await userEvent.fill(code(), WRONG_CODE);
    await userEvent.keyboard("{Enter}");
    await open("Ändra namn");
    await expect.element(field("Förnamn")).toHaveFocus();
    placeAt(field("Förnamn").element(), 20);
    const before = window.scrollY;
    refuse();
    await expect.poll(() => said()?.textContent).toBe("Koden stämmer inte.");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(field("Förnamn")).toHaveFocus();
    expect(window.scrollY).toBe(before);
  });
});

describe("a personnummer that is added", () => {
  it.each([
    { width: 320, height: 568 },
    { width: 360, height: 640 },
  ])("its value has the focus inside the window, also when its button stood at the window's top: $width x $height", async ({ width, height }) => {
    await page.viewport(width, height);
    await shown(personServer().client(WITH_BANKID));
    const add = button("Lägg till personnummer");
    await expect.element(add).toBeVisible();
    placeAt(add.element(), RING);
    await userEvent.click(add);
    await expect.element(field("Personnummer")).toHaveFocus();
    await userEvent.fill(field("Personnummer"), PIN);
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(notice("Personnumret är tillagt.")).toBeInTheDocument();
    await focusShows(() => row("Personnummer")?.querySelector("[tabindex]") ?? null);
  });
});
