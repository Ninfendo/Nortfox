// SPDX-License-Identifier: AGPL-3.0-only

// What has the focus stands inside the window once a dialog has closed over
// Personuppgifter, or a code was refused (issue #148, X6; docs/design/
// screens/profile.md, The verification dialog): the row's "Ändra", which the
// notice and a long value have pushed down, the code field with its error and
// its buttons, and the number that was added. So does "Språk", the last row,
// once its choice is saved. Base UI gives the focus back without scrolling,
// and a control that has the focus already is not scrolled to again, so the
// page does it. The windows are those of phones and small screens, and the
// font the browser's own and twice as large. The people are made up.

import type { Operations, Profile } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, NO_METHODS, deferred, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { CODE, PASSWORD, WRONG_CODE, button, field, notice, open, password, personServer, profileOf, row, valueOf, verify } from "../../../test/personal-rows.ts";
import { RING, inWindow, placeAt, placeLow } from "../../../test/in-window.ts";
import { renderApp } from "../../../test/render-app.tsx";
import { tapWithAStillFinger } from "../../../test/still-press.ts";
import { focusText } from "../shared/in-view.ts";

const PIN = "19900101-2385";
const WITH_BANKID: Partial<Operations> = { getLoginMethods: () => Promise.resolve({ ...NO_METHODS, bankId: true }) };

const dialogs = () => page.getByRole("dialog").elements();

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
    placeLow(change.element());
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

  it.each([
    { how: "higher than the window", more: undefined },
    { how: "higher than the dialog alone", more: 10 },
    { how: "lower than the dialog", more: 200 },
  ])("why the server gave no answer, over the fields, from its start: a look that is $how", async ({ more }) => {
    // Lower than the look, which has no icon in a window this narrow (offline-bar.tsx).
    await page.viewport(360, 400);
    await setDefaultFontSize(32);
    const { client, updateMe } = personServer();
    updateMe.mockImplementation(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    const look = () => dialogs()[0]?.querySelector("form > [tabindex='-1']");
    const fails = async () => {
      await userEvent.click(button("Spara"));
      await expect.element(password()).toHaveFocus();
      await userEvent.fill(password(), PASSWORD);
      low(button("Verifiera").element());
      await userEvent.click(button("Verifiera"));
      await expect.poll(look).toBeTruthy();
      await expect.poll(() => document.activeElement).toBe(look());
    };
    await fails();
    if (more !== undefined) {
      // The look is as high as the font makes it, and the window is now as high as the row says.
      const high = look()?.getBoundingClientRect().height ?? 0;
      await userEvent.keyboard("{Escape}");
      await expect.poll(dialogs).toEqual([]);
      await page.viewport(360, Math.ceil(high) + more);
      await fails();
    }
    const box = dialogs()[0] ?? document.body;
    const { top, height } = look()?.getBoundingClientRect() ?? { top: -Infinity, height: 0 };
    expect([height > window.innerHeight, height > box.clientHeight]).toEqual([more === undefined, more !== 200]);
    expect(top).toBeGreaterThanOrEqual(box.getBoundingClientRect().top);
    expect(top).toBeLessThan(box.getBoundingClientRect().bottom - 100);
    expect(inDialog(look())).toBe(more === 200);
  });

  it.each([
    ["whose end shows", 120],
    ["whose middle shows", 10],
    ["over what shows", 1000],
  ])("a text %s, higher than its dialog and lower than the window, shows from its start", (_, scrolled) => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.style.cssText = "position: fixed; top: 0; width: 200px; height: 200px; overflow-y: auto";
    const text = document.createElement("p");
    text.tabIndex = -1;
    text.style.cssText = "height: 220px; margin-bottom: 1000px";
    dialog.append(text);
    document.body.append(dialog);
    onTestFinished(() => {
      dialog.remove();
    });
    dialog.scrollTop = scrolled;
    expect(dialog.scrollTop).toBe(scrolled);
    focusText(text);
    expect(document.activeElement).toBe(text);
    expect(text.getBoundingClientRect().top).toBe(0);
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

describe("Språk, the last row, stands inside the window with the focus once its language is saved, when the notice comes over the page and the texts change their length", () => {
  const select = (name: string) => page.getByRole("combobox", { name, exact: true });
  const said = () => page.getByRole("status").filter({ hasText: "The language is English." });
  /** Turns off what Chromium does to keep the page still under the reader, which Safari does not do. */
  const withoutAnchoring = () => {
    document.documentElement.style.overflowAnchor = "none";
    onTestFinished(() => {
      document.documentElement.style.overflowAnchor = "";
    });
  };
  /** Brings the control as low in the window as the browser leaves it when Tab comes to it. */
  const low = (control: Element) => {
    placeAt(control, window.innerHeight - control.getBoundingClientRect().height - 2 * RING);
  };

  /** Gives the control the focus and chooses English with the keys, each once the one before has moved the focus. */
  const chooseWithKeys = async (control: HTMLElement) => {
    const option = (name: string) => page.getByRole("option", { name, exact: true });
    control.focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    await expect.element(option("Svenska")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(option("Engelska")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
  };

  afterEach(() => {
    document.documentElement.lang = "sv";
  });

  it.each([
    { width: 1280, height: 720, font: 32 },
    { width: 1366, height: 650, font: 16 },
    { width: 768, height: 600, font: 16 },
  ])("chosen with the keys: $width x $height, a font of $font px", async ({ width, height, font }) => {
    await page.viewport(width, height);
    await setDefaultFontSize(font);
    await shown(personServer().client(WITH_BANKID));
    await expect.element(button("Lägg till personnummer")).toBeInTheDocument();
    const control = select("Språk").element() as HTMLElement;
    low(control);
    await chooseWithKeys(control);
    await expect.element(said()).toBeInTheDocument();
    await focusShows(() => control);
  });

  it.each([
    { width: 320, height: 568 },
    { width: 375, height: 667 },
    { width: 390, height: 664 },
  ])("chosen with a finger, in a browser that lets the page move under the reader: $width x $height", async ({ width, height }) => {
    withoutAnchoring();
    await page.viewport(width, height);
    await shown(personServer().client());
    const control = select("Språk").element();
    low(control);
    await tapWithAStillFinger(control);
    const option = page.getByRole("option", { name: "Engelska", exact: true });
    await expect.element(option).toBeVisible();
    await tapWithAStillFinger(option.element());
    await expect.element(said()).toBeInTheDocument();
    await focusShows(() => control);
  });

  /** A server whose answer to the change of the language the test gives. */
  async function slow() {
    withoutAnchoring();
    await page.viewport(320, 568);
    const server = personServer();
    const answer = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => answer.promise);
    await shown(server.client());
    const control = select("Språk").element() as HTMLElement;
    low(control);
    await chooseWithKeys(control);
    await expect.poll(() => page.getByRole("listbox").elements()).toEqual([]);
    expect(server.updateMe).toHaveBeenCalledTimes(1);
    await expect.poll(() => document.activeElement).toBe(control);
    const english = () => {
      answer.resolve(profileOf({ ...server.me(), user: { ...SESSION.user, language: "en" } }));
    };
    return { control, english };
  }

  it("saved long after the list has closed", async () => {
    const { control, english } = await slow();
    low(control);
    english();
    await expect.element(said()).toBeInTheDocument();
    await focusShows(() => control);
  });

  it("saved while the person has the list open again, once they have closed it", async () => {
    const { control, english } = await slow();
    low(control);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => page.getByRole("listbox").elements()).toHaveLength(1);
    english();
    await expect.poll(() => document.querySelector("header [role=status]:not(:empty)")?.textContent).toContain("The language is English.");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("listbox").elements()).toEqual([]);
    await focusShows(() => control);
  });

  it("the page stands still for a person who has gone to another row meanwhile, and has scrolled on from there", async () => {
    const { control, english } = await slow();
    await open("Ändra namn");
    await expect.element(field("Förnamn")).toHaveFocus();
    window.scrollTo(0, 0);
    expect([inWindow(control), inWindow(field("Förnamn").element().closest("form"))]).toEqual([false, false]);
    const before = window.scrollY;
    english();
    await expect.element(said()).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.activeElement).toBe(field("First name").element());
    expect(window.scrollY).toBe(before);
  });
});
