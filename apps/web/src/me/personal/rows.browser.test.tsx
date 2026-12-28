// SPDX-License-Identifier: AGPL-3.0-only

// The rows of Personuppgifter that the person changes (issue #148, U1, U2
// and U9; docs/design/screens/profile.md, section 1): "Ändra" turns a row
// into its fields, Enter and "Spara" ask for the password in the
// verification dialog, Esc and "Avbryt" close the row, and an unchanged
// value just closes it. The row then shows what the server answered, a
// notice says so, and the focus is back on "Ändra". Namn has two fields,
// which are empty for a person whose name was saved whole, and
// "Mobilnummer" can be taken away. After a change the page holds the
// answer's person with no new getSession, and the rest of getMe's answer as
// it was. Språk has a file of its own, and so has Personlig e-post. The
// people are made up, with the test values of
// scripts/fixtures/test-values.txt.

import type { Me, Operations, Profile, Session } from "@nortfox/client";
import type { Language } from "@nortfox/i18n";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, SESSION, SESSION_IN_COMPANY, WHOLE_NAME_ONLY, deferred, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import {
  EXPIRES_AT,
  PASSWORD,
  WRONG_CODE,
  button,
  cancel,
  changeEnded,
  changed,
  dialog,
  field,
  notice,
  open,
  password,
  personServer,
  profileOf,
  row,
  save,
  valueOf,
  verify,
} from "../../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, anotherTabTells } from "../../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../../test/render-app.tsx";
import { chooseInUserMenu, userMenuButton } from "../../../test/user-menu.ts";

const { t } = ME_TEXTS.sv;

const MOBILE = "070-174 06 07";
const OTHER_MOBILE = "070-174 06 08";
/** The person of SESSION with the whole name alone. */
const WHOLE_NAME: Session = { ...SESSION, user: WHOLE_NAME_ONLY };
/** The texts of the two fields when they hold nothing, and when the server takes them for no name. */
const NO_FIRST = "Ange ditt förnamn.";
const NO_LAST = "Ange ditt efternamn.";
const NOT_FIRST = "Ange ett förnamn på högst 100 tecken, på en rad.";
const NOT_LAST = "Ange ett efternamn på högst 100 tecken, på en rad.";

const value = (label: string) => (field(label).element() as HTMLInputElement).value;
/** Shows Personuppgifter, once its rows are there. */
async function shown(client: Operations, path = "/me") {
  const app = await renderApp(client, path);
  await expect.poll(() => document.querySelectorAll("#content dl > div").length).toBe(5);
  return app;
}
/** A 400 at the given fields. */
const notValid = (...pointers: string[]) => refusal(400, "bad-format", "Made-up detail of bad-format.", { errors: pointers.map((pointer) => ({ pointer, code: "bad-format", detail: "Made-up detail." })) });
/** Whether `one` stands beside `other`, on its right. */
const beside = (one: Element, other: Element) => one.getBoundingClientRect().left >= other.getBoundingClientRect().right;

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  await setDefaultFontSize(16);
  await page.viewport(1280, 800);
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  document.documentElement.lang = "sv";
});

describe("a row that the person changes", () => {
  it("Ändra opens the row, Enter saves, Esc cancels, and an unchanged value just closes it", async () => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    // Opened with its value and the focus in the field, with no "Ändra" of its own.
    await open("Ändra mobilnummer");
    await expect.element(field("Mobilnummer")).toHaveFocus();
    expect(value("Mobilnummer")).toBe(MOBILE);
    expect(button("Ändra mobilnummer").elements()).toEqual([]);
    // Esc drops what was typed.
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => valueOf("Mobilnummer")).toBe(MOBILE);
    await open("Ändra mobilnummer");
    expect(value("Mobilnummer")).toBe(MOBILE);
    // An unchanged value, also with spaces around it, closes the row with no dialog.
    await userEvent.fill(field("Mobilnummer"), ` ${MOBILE} `);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => valueOf("Mobilnummer")).toBe(MOBILE);
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(updateMe).not.toHaveBeenCalled();
    // Enter saves another one, with its proof.
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), ` ${OTHER_MOBILE} `);
    await userEvent.keyboard("{Enter}");
    await expect.element(dialog()).toBeVisible();
    expect(updateMe).not.toHaveBeenCalled();
    await verify();
    await expect.poll(() => valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
    expect(updateMe).toHaveBeenCalledTimes(1);
    expect(updateMe.mock.calls[0]?.[0]).toEqual({ mobile: OTHER_MOBILE, verification: { password: PASSWORD } });
  });

  it("Spara asks for the password, and Avbryt closes the row as Esc does", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.click(save());
    await expect.element(dialog()).toBeVisible();
    // "Avbryt" of the dialog leaves the row as it stands, and its own closes it.
    await userEvent.click(cancel());
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    expect(value("Förnamn")).toBe("Elina");
    await userEvent.click(cancel());
    await expect.poll(() => valueOf("Namn")).toBe(SESSION.user.name);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it.each([
    { width: 1280, height: 800 },
    { width: 360, height: 740 },
  ])("a double-click on Spara opens the dialog, whose password the person then types, in a window of $width px", async ({ width, height }) => {
    await page.viewport(width, height);
    const { client, updateMe } = personServer();
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.dblClick(save());
    // The second press fell beside the dialog, and by now a dialog that it closed is gone.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await expect.element(dialog()).toBeVisible();
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard(`${PASSWORD}{Enter}`);
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    expect(updateMe).toHaveBeenCalledTimes(1);
  });

  it("Esc closes the dialog alone, and leaves the row and what was typed", async () => {
    const { client } = personServer();
    await shown(client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    expect(value("Mobilnummer")).toBe(OTHER_MOBILE);
  });

  it("the Esc that ends the browser's own way of writing a letter leaves the row open", async () => {
    const { client } = personServer();
    await shown(client());
    await open("Ändra namn");
    field("Förnamn").element().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect.element(field("Förnamn")).toBeVisible();
    field("Förnamn").element().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect.poll(() => valueOf("Namn")).toBe(SESSION.user.name);
  });

  it("the names start with the visible word, and end with the row's in lower case", async () => {
    const { client } = personServer();
    await shown(client());
    const names = [...document.querySelectorAll("#content dl button:not([role=combobox])")].map((one) => [one.textContent, one.getAttribute("aria-label")]);
    expect(names).toEqual([
      ["Ändra", "Ändra namn"],
      ["Ändra", "Ändra personlig e-post"],
      ["Ändra", "Ändra mobilnummer"],
    ]);
  });

  it("shows its words in English to a person whose language is English", async () => {
    const session: Session = { ...SESSION, user: { ...SESSION.user, language: "en" } };
    const { client } = personServer(session, { mobile: MOBILE });
    await shown(client());
    await userEvent.click(button("Change mobile number"));
    await expect.element(field("Mobile number")).toHaveFocus();
    const shownButtons = [...(row("Mobile number")?.querySelectorAll("button") ?? [])].map((one) => one.textContent);
    expect(shownButtons).toEqual(["Remove mobile number", "Cancel", "Save"]);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(button("Change name"));
    await userEvent.fill(field("First name"), "Elina");
    await userEvent.keyboard("{Enter}");
    await userEvent.fill(field("Password"), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(notice("The name is saved.")).toBeVisible();
  });

  it("the notices say what each change did, in the page's one status", async () => {
    const { client } = personServer();
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    expect(notice("Namnet är sparat.").elements()).toEqual([]);
    await open("Ändra mobilnummer");
    await userEvent.click(button("Ta bort mobilnummer"));
    await verify();
    await expect.element(notice("Mobilnumret är borttaget.")).toBeVisible();
  });

  it("the focus is back on Ändra: after a save, after Esc, after Avbryt and after an unchanged value", async () => {
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    const change = button("Ändra mobilnummer");
    await open("Ändra mobilnummer");
    await userEvent.keyboard("{Escape}");
    await expect.element(change).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(field("Mobilnummer")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(change).toHaveFocus();
    await open("Ändra mobilnummer");
    await userEvent.click(cancel());
    await expect.element(change).toHaveFocus();
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
    await expect.element(change).toHaveFocus();
  });

  it("the focus is back on the control that opened the dialog when the dialog closes: Spara, or Ta bort mobilnummer", async () => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    await userEvent.click(button("Ta bort mobilnummer"));
    await expect.element(password()).toHaveFocus();
    await userEvent.click(cancel());
    await expect.element(button("Ta bort mobilnummer")).toHaveFocus();
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("each row opens for itself, and a second one leaves the first with what was typed", async () => {
    const { client } = personServer();
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.click(button("Ändra mobilnummer"));
    await expect.element(field("Mobilnummer")).toHaveFocus();
    expect(value("Förnamn")).toBe("Elina");
    await userEvent.keyboard("{Escape}");
    await expect.element(button("Ändra mobilnummer")).toHaveFocus();
    expect(value("Förnamn")).toBe("Elina");
  });

  it("offline, Ändra, Spara and Ta bort mobilnummer say Kräver anslutning, and Avbryt still closes the row", async () => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    goOffline();
    for (const name of ["Ändra namn", "Spara", "Ta bort mobilnummer"]) {
      await expect.element(button(name)).toHaveAttribute("aria-disabled", "true");
      await expect.element(button(name)).toHaveAccessibleDescription("Kräver anslutning");
    }
    // Enter sends nothing either, and what was typed stays.
    (field("Mobilnummer").element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(value("Mobilnummer")).toBe(OTHER_MOBILE);
    await userEvent.click(cancel());
    await expect.poll(() => valueOf("Mobilnummer")).toBe(MOBILE);
    goOnline();
    await expect.element(button("Ändra mobilnummer")).not.toHaveAttribute("aria-disabled");
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("no card for a profile picture shows: the two headings, the five rows, and no picture", async () => {
    const { client } = personServer();
    await shown(client());
    expect(page.getByRole("heading", { level: 3 }).elements().map((one) => one.textContent)).toEqual(["Personuppgifter", "Kontoinställningar"]);
    const labels = [...document.querySelectorAll("#content dl > div > dt")].map((one) => one.textContent);
    expect(labels).toEqual(["Personnummer", "Namn", "Personlig e-post", "Mobilnummer", "Språk"]);
    expect(document.querySelectorAll("#content img, #content input[type=file]")).toHaveLength(0);
    expect(document.querySelector("#content")?.textContent).not.toMatch(/bild/iu);
  });

  it("the password goes with its call, and stands nowhere once the change is saved (plan 2.17)", async () => {
    const { client } = personServer();
    await renderAppInHistory(client(), "/me");
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await expectNowhere(PASSWORD);
    expect(document.documentElement.outerHTML).not.toContain(PASSWORD);
    expect([...document.querySelectorAll("input")].map((one) => one.value)).not.toContain(PASSWORD);
  });
});

describe("Namn (U9)", () => {
  it("two fields, given-name and family-name, filled when both names are known", async () => {
    const { client } = personServer();
    await shown(client());
    // The row shows the whole name.
    expect(valueOf("Namn")).toBe("Elin Sten Kilvant");
    await open("Ändra namn");
    await expect.element(field("Förnamn")).toHaveFocus();
    expect([value("Förnamn"), value("Efternamn")]).toEqual(["Elin", "Sten Kilvant"]);
    await expect.element(field("Förnamn")).toHaveAttribute("autocomplete", "given-name");
    await expect.element(field("Efternamn")).toHaveAttribute("autocomplete", "family-name");
    await expect.element(field("Förnamn")).toHaveAttribute("maxlength", "100");
    await expect.element(field("Efternamn")).toHaveAttribute("maxlength", "100");
    expect(row("Namn")?.querySelectorAll("input")).toHaveLength(2);
    // The form has the name of the button that opened it.
    await expect.element(page.getByRole("form", { name: "Ändra namn", exact: true })).toBeVisible();
  });

  it("both empty for a person with the whole name alone, and nothing is guessed", async () => {
    const { client, updateMe } = personServer(WHOLE_NAME);
    await shown(client());
    expect(valueOf("Namn")).toBe("Elin Sten Kilvant");
    await open("Ändra namn");
    expect([value("Förnamn"), value("Efternamn")]).toEqual(["", ""]);
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("an unchanged pair closes the row, also an empty one, and spaces around a name are no change", async () => {
    const { client, updateMe } = personServer();
    const app = await shown(client());
    await open("Ändra namn");
    await userEvent.click(save());
    await expect.poll(() => valueOf("Namn")).toBe("Elin Sten Kilvant");
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "  Elin ");
    await userEvent.fill(field("Efternamn"), " Sten Kilvant  ");
    await userEvent.click(save());
    await expect.poll(() => valueOf("Namn")).toBe("Elin Sten Kilvant");
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(updateMe).not.toHaveBeenCalled();
    await app.shown.unmount();
    const whole = personServer(WHOLE_NAME);
    await shown(whole.client());
    await open("Ändra namn");
    await userEvent.fill(field("Efternamn"), "   ");
    await userEvent.click(save());
    await expect.poll(() => valueOf("Namn")).toBe("Elin Sten Kilvant");
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(whole.updateMe).not.toHaveBeenCalled();
  });

  it.each([
    { first: "", last: "Sten", texts: [NO_FIRST], focus: "Förnamn" },
    { first: "Elina", last: "   ", texts: [NO_LAST], focus: "Efternamn" },
    { first: "  ", last: "", texts: [NO_FIRST, NO_LAST], focus: "Förnamn" },
  ])("an empty field, and one with only spaces, shows its text and takes the focus, the first of two, and no dialog opens: $first|$last", async ({ first, last, texts, focus }) => {
    const { client, updateMe } = personServer();
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), first);
    await userEvent.fill(field("Efternamn"), last);
    await userEvent.click(save());
    await expect.element(field(focus)).toHaveFocus();
    expect(page.getByRole("alert").elements().map((one) => one.textContent)).toEqual(texts);
    for (const [label, text] of [["Förnamn", NO_FIRST], ["Efternamn", NO_LAST]] as const) {
      const wrong = texts.includes(text);
      await expect.element(field(label)).toHaveAttribute("aria-invalid", String(wrong));
      if (wrong) {
        await expect.element(field(label)).toHaveAccessibleDescription(text);
      }
    }
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(updateMe).not.toHaveBeenCalled();
    // Filled in, the texts go and the dialog opens.
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.fill(field("Efternamn"), "Sten");
    await userEvent.keyboard("{Enter}");
    await expect.element(dialog()).toBeVisible();
    expect(page.getByText(texts[0] ?? "", { exact: true }).elements()).toEqual([]);
  });

  it("both names go trimmed, in one updateMe, also when one alone has changed", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "  Elina  ");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    expect(updateMe).toHaveBeenCalledTimes(1);
    expect(updateMe.mock.calls[0]?.[0]).toEqual({ firstName: "Elina", lastName: "Sten Kilvant", verification: { password: PASSWORD } });
  });

  it("a person with the whole name alone gives both names, and the row then opens with them", async () => {
    const { client } = personServer(WHOLE_NAME);
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elin");
    await userEvent.fill(field("Efternamn"), "Sten Kilvant");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await open("Ändra namn");
    expect([value("Förnamn"), value("Efternamn")]).toEqual(["Elin", "Sten Kilvant"]);
  });

  it.each([
    { pointers: ["/firstName"], texts: [NOT_FIRST], focus: "Förnamn" },
    { pointers: ["/lastName"], texts: [NOT_LAST], focus: "Efternamn" },
    { pointers: ["/lastName", "/firstName"], texts: [NOT_FIRST, NOT_LAST], focus: "Förnamn" },
  ])("a 400 at /firstName or /lastName closes the dialog and shows on its field: $pointers", async ({ pointers, texts, focus }) => {
    const { client, updateMe } = personServer();
    updateMe.mockImplementationOnce(() => Promise.reject(notValid(...pointers)));
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await expect.element(field(focus)).toHaveFocus();
    expect(page.getByRole("alert").elements().map((one) => one.textContent)).toEqual(texts);
    await expect.element(field(focus)).toHaveAccessibleDescription(texts[0]);
    expect(value("Förnamn")).toBe("Elina");
    // The next try, with another name, saves it.
    await userEvent.fill(field("Förnamn"), "Ellen");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => valueOf("Namn")).toBe("Ellen Sten Kilvant");
  });

  it.each([
    // The browser's font size, the window's width, and whether the card has room for the two beside each other.
    [16, 360, false],
    [16, 767, false],
    [16, 768, true],
    [16, 1280, true],
    [20, 1280, true],
    [24, 1280, false],
    [32, 1280, false],
  ])("the two fields stand beside each other, and under each other below 768 px, and with a large font: %i px, in a window of %i px", async (font, width, side) => {
    await setDefaultFontSize(font);
    await page.viewport(width, 800);
    const { client } = personServer();
    await shown(client());
    await open("Ändra namn");
    const [first, last] = [field("Förnamn").element(), field("Efternamn").element()];
    expect(beside(last, first)).toBe(side);
    expect(last.getBoundingClientRect().top >= first.getBoundingClientRect().bottom).toBe(!side);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });
});

describe("Mobilnummer (U2)", () => {
  it("a field for a number, empty when none is set, with no Ta bort mobilnummer then", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    expect(valueOf("Mobilnummer")).toBe("Inte tillagt");
    await open("Ändra mobilnummer");
    expect(value("Mobilnummer")).toBe("");
    await expect.element(field("Mobilnummer")).toHaveAttribute("type", "tel");
    await expect.element(field("Mobilnummer")).toHaveAttribute("autocomplete", "tel");
    await expect.element(field("Mobilnummer")).toHaveAttribute("maxlength", "50");
    expect(button("Ta bort mobilnummer").elements()).toEqual([]);
    // Still empty, it just closes.
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => valueOf("Mobilnummer")).toBe("Inte tillagt");
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("an emptied field shows its text and opens no dialog: the number goes with Ta bort mobilnummer", async () => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "  ");
    await userEvent.click(save());
    await expect.element(field("Mobilnummer")).toHaveFocus();
    await expect.element(field("Mobilnummer")).toHaveAccessibleDescription("Ange ett mobilnummer på högst 50 tecken, på en rad.");
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it.each([`${MOBILE} `, ` ${MOBILE}`])("a number that was saved with a space first or last, as the recovery screen may save one, is unchanged as it stands, and without the space: %j", async (saved) => {
    const { client, updateMe } = personServer(SESSION, { mobile: saved });
    await shown(client());
    for (const typed of [undefined, MOBILE]) {
      await open("Ändra mobilnummer");
      if (typed !== undefined) {
        await userEvent.fill(field("Mobilnummer"), typed);
      }
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => valueOf("Mobilnummer")).toBe(saved);
      expect(page.getByRole("dialog").elements()).toEqual([]);
    }
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("Ta bort mobilnummer takes the emptied field's text away, and its dialog gives the focus back to it, not to the field", async () => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "");
    await userEvent.click(save());
    await expect.element(field("Mobilnummer")).toHaveAttribute("aria-invalid", "true");
    await userEvent.click(button("Ta bort mobilnummer"));
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(button("Ta bort mobilnummer")).toHaveFocus();
    await expect.element(field("Mobilnummer")).toHaveAttribute("aria-invalid", "false");
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("a 400 at /mobile closes the dialog and shows on the field", async () => {
    const { client, updateMe } = personServer();
    updateMe.mockImplementationOnce(() => Promise.reject(notValid("/mobile")));
    await shown(client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await expect.element(field("Mobilnummer")).toHaveFocus();
    await expect.element(field("Mobilnummer")).toHaveAccessibleDescription("Ange ett mobilnummer på högst 50 tecken, på en rad.");
  });

  it("Ta bort mobilnummer sends mobile null with its verification, whatever was typed", async () => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.click(button("Ta bort mobilnummer"));
    await expect.element(dialog()).toBeVisible();
    expect(updateMe).not.toHaveBeenCalled();
    await verify();
    await expect.poll(() => valueOf("Mobilnummer")).toBe("Inte tillagt");
    expect(updateMe).toHaveBeenCalledTimes(1);
    expect(updateMe.mock.calls[0]?.[0]).toEqual({ mobile: null, verification: { password: PASSWORD } });
    await expect.element(button("Ändra mobilnummer")).toHaveFocus();
  });

  it.each([
    [320, 16],
    [360, 16],
    [320, 24],
    [320, 32],
    [768, 32],
  ])("the open row stays in the window, at %i px with a browser font of %i px", async (width, font) => {
    await setDefaultFontSize(font);
    await page.viewport(width, 740);
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    await open("Ändra mobilnummer");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const one of row("Mobilnummer")?.querySelectorAll("button, input") ?? []) {
      const { left, right } = one.getBoundingClientRect();
      expect([left >= 0, right <= width], one.textContent).toEqual([true, true]);
    }
    // The words of a button that is too wide for one line break inside it.
    const removal = button("Ta bort mobilnummer").element();
    expect([removal.scrollWidth <= removal.clientWidth, removal.scrollHeight <= removal.clientHeight]).toEqual([true, true]);
  });

  it("Avbryt and Spara stay together, on a line under Ta bort mobilnummer where the row has no room for the three", async () => {
    await page.viewport(360, 740);
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    await open("Ändra mobilnummer");
    const tops = [button("Ta bort mobilnummer"), cancel(), save()].map((one) => one.element().getBoundingClientRect().top);
    expect(tops[1]).toBe(tops[2]);
    expect(tops[1]).toBeGreaterThan(tops[0] ?? Infinity);
    await page.viewport(1280, 800);
    const wide = [button("Ta bort mobilnummer"), cancel(), save()].map((one) => one.element().getBoundingClientRect().top);
    expect(new Set(wide).size).toBe(1);
  });

  it.each([320, 360, 767])("the value and Ändra stack at %i px, and stand beside each other from 768 px", async (width) => {
    await page.viewport(width, 740);
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client());
    const [shownValue, change] = [row("Mobilnummer")?.querySelector("dd") ?? document.body, button("Ändra mobilnummer").element()];
    expect(change.getBoundingClientRect().top).toBeGreaterThanOrEqual(shownValue.getBoundingClientRect().bottom);
    await page.viewport(1280, 800);
    expect(beside(change, shownValue)).toBe(true);
  });
});

describe("the page after a change (plan 2.5)", () => {
  const links: Me["oidcLinks"] = [{ provider: "google", name: "Google", kind: "google", accountLabel: "elin@example.com", linkedAt: "2026-12-01T08:00:00.000Z" }];

  it("after Ta bort mobilnummer the row shows no number, and the cache keeps oidcLinks, the company and the permissions", async () => {
    const { client, getMe } = personServer(SESSION_IN_COMPANY, { mobile: MOBILE, oidcLinks: links, permissions: ["settings:read"] });
    // The page's data cache is the one that its provider mounted last.
    const mounted = vi.spyOn(QueryClient.prototype, "mount");
    await shown(client());
    const cache = mounted.mock.contexts.at(-1) as QueryClient | undefined;
    await expect.poll(() => valueOf("Mobilnummer")).toBe(MOBILE);
    await open("Ändra mobilnummer");
    await userEvent.click(button("Ta bort mobilnummer"));
    await verify();
    await expect.poll(() => valueOf("Mobilnummer")).toBe("Inte tillagt");
    expect(cache?.getQueryData<Me>(["me"])).toEqual({ user: SESSION.user, twoStep: "new_device_90_days", company: COMPANY, permissions: ["settings:read"], oidcLinks: links });
    expect(getMe).toHaveBeenCalledTimes(1);
  });

  it("after a name change the session holds the answer's person, the greeting has the new first name and no getSession goes", async () => {
    const { client, getSession } = personServer(SESSION_IN_COMPANY);
    await renderApp(client(BESIDE_THE_PROFILE), "/");
    await expect.element(userMenuButton()).toBeVisible();
    await chooseInUserMenu(t("user-menu.nortfox-id"));
    await expect.element(page.getByText("Välkommen Elin", { exact: true })).toBeVisible();
    const before = getSession.mock.calls.length;
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(page.getByText("Välkommen Elina", { exact: true })).toBeVisible();
    // The user menu shows the new name at once.
    await userEvent.click(page.getByRole("link", { name: "Tillbaka till Testbolaget Lambda AB", exact: true }));
    await expect.element(userMenuButton("Elina Sten Kilvant")).toBeVisible();
    expect(getSession).toHaveBeenCalledTimes(before);
  });

  it("an answer of getMe that began before the change does not bring the old name back", async () => {
    const server = personServer();
    await shown(server.client());
    const before = server.me();
    const old = deferred<Me>();
    server.getMe.mockImplementationOnce(() => old.promise);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    old.resolve(before);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(valueOf("Namn")).toBe("Elina Sten Kilvant");
  });

  it("a change that ends while another tab's news has emptied getMe's answer reads it again, and the section does not wait for ever", async () => {
    const server = personServer(SESSION_IN_COMPANY, { mobile: MOBILE });
    const change = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => change.promise);
    await shown(server.client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    const emptied = deferred<Me>();
    server.getMe.mockImplementationOnce(() => emptied.promise);
    anotherTabTells("company");
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    server.becomes(changed(server.me(), { mobile: OTHER_MOBILE }));
    change.resolve(profileOf(server.me()));
    await expect.poll(() => valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
    // The read that the change cut short is made again, and one more tells whether the news had more than the answer.
    await expect.poll(() => server.getMe.mock.calls.length).toBe(4);
    await expect.poll(() => document.querySelector("#content [data-slot=refreshing]")).toBeNull();
    expect(server.getMe).toHaveBeenCalledTimes(4);
  });

  it("a change that is sent while another tab's news has emptied getMe's answer shows over what the section shows meanwhile", async () => {
    const server = personServer(SESSION_IN_COMPANY, { mobile: MOBILE });
    await shown(server.client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    const never = deferred<Me>();
    server.getMe.mockImplementation(() => never.promise);
    anotherTabTells("company");
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    await verify();
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    await expect.poll(() => valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
    expect(server.updateMe).toHaveBeenCalledTimes(1);
  });

  it("a change whose dialog closed while it ran is saved all the same: the notice says so, and the open row closes", async () => {
    const server = personServer();
    const change = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => change.promise);
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    server.becomes(changed(server.me(), { firstName: "Elina", lastName: "Sten Kilvant" }));
    change.resolve(profileOf(server.me()));
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    // The focus stood in the row, whose controls went.
    await expect.element(button("Ändra namn")).toHaveFocus();
  });

  it("what was typed after such a dialog closed stays, and is then compared with what was saved", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    const change = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => change.promise);
    await shown(server.client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await userEvent.fill(field("Mobilnummer"), MOBILE);
    server.becomes(changed(server.me(), { mobile: OTHER_MOBILE }));
    change.resolve(profileOf(server.me()));
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    expect(value("Mobilnummer")).toBe(MOBILE);
    // The old number is a change now, so it asks for the password.
    await userEvent.click(save());
    await expect.element(dialog()).toBeVisible();
  });

  it("a row opened again while its change runs has the saved name once it is saved, and Spara with nothing typed just closes it", async () => {
    const server = personServer();
    const change = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => change.promise);
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    await userEvent.click(cancel());
    await open("Ändra namn");
    expect(value("Förnamn")).toBe("Elin");
    // The last name is typed anew, and stays.
    await userEvent.fill(field("Efternamn"), "Ek");
    server.becomes(changed(server.me(), { firstName: "Elina", lastName: "Sten Kilvant" }));
    change.resolve(profileOf(server.me()));
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await expect.element(field("Förnamn")).toHaveValue("Elina");
    expect(value("Efternamn")).toBe("Ek");
    await userEvent.fill(field("Efternamn"), "Sten Kilvant");
    await userEvent.click(save());
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(server.updateMe).toHaveBeenCalledTimes(1);
  });

  it("a dialog opened again for the values that are saved meanwhile closes, with the focus on Ändra, and the change is made once", async () => {
    const server = personServer();
    const change = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => change.promise);
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    // The same name again, also when it is typed again.
    await userEvent.fill(field("Förnamn"), " Elina ");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    server.becomes(changed(server.me(), { firstName: "Elina", lastName: "Sten Kilvant" }));
    change.resolve(profileOf(server.me()));
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    expect(valueOf("Namn")).toBe("Elina Sten Kilvant");
    await expect.element(button("Ändra namn")).toHaveFocus();
    expect(document.documentElement.outerHTML).not.toContain(PASSWORD);
    expect(server.updateMe).toHaveBeenCalledTimes(1);
  });

  it("a dialog that asks for another change than the one saved meanwhile stays, and then makes its own", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    const change = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => change.promise);
    await shown(server.client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    await userEvent.click(button("Ta bort mobilnummer"));
    await expect.element(password()).toHaveFocus();
    server.becomes(changed(server.me(), { mobile: OTHER_MOBILE }));
    change.resolve(profileOf(server.me()));
    await expect.poll(() => document.querySelector("header [role=status]:not(:empty)")?.textContent).toBe("Mobilnumret är sparat.");
    await expect.element(password()).toHaveFocus();
    await verify();
    await expect.poll(() => valueOf("Mobilnummer")).toBe("Inte tillagt");
    await expect.element(button("Ändra mobilnummer")).toHaveFocus();
    expect(server.updateMe.mock.calls.map(([body]) => body.mobile)).toEqual([OTHER_MOBILE, null]);
  });

  it("a change that got no answer is read again when the person gives up on it, since it may be saved: the row and the greeting show what the server has", async () => {
    const server = personServer();
    server.updateMe.mockImplementation((body) => {
      server.becomes(changed(server.me(), body));
      return Promise.reject(dropped());
    });
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(button(t("outside.retry"))).toBeVisible();
    expect(server.getMe).toHaveBeenCalledTimes(1);
    const sessions = server.getSession.mock.calls.length;
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(cancel());
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    await expect.element(page.getByText("Välkommen Elina", { exact: true })).toBeVisible();
    // Each is read once.
    expect([server.getMe.mock.calls.length, server.getSession.mock.calls.length]).toEqual([2, sessions + 1]);
  });

  /** Gives Namn a new first name whose change is made and whose answer is lost, up to the dialog's failure or, offline, to its button's reason. It is the page's change number `which`. */
  async function loseAnswer(server: ReturnType<typeof personServer>, which = 1, meanwhile: () => void = () => undefined) {
    server.updateMe.mockImplementationOnce((body) => {
      server.becomes(changed(server.me(), body));
      meanwhile();
      return Promise.reject(dropped());
    });
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(which);
  }
  const greeting = () => page.getByText(/^Välkommen /u).element().textContent;
  /** These reads of the server fail from now on, until the function that it gives is called. */
  function failReads(server: ReturnType<typeof personServer>, ...reads: readonly ("getMe" | "getSession")[]) {
    const failing = { now: true };
    for (const read of reads) {
      const mock = server[read] as Mock<() => Promise<unknown>>;
      const answers = mock.getMockImplementation();
      mock.mockImplementation(() => (failing.now ? Promise.reject(refusal(500, "internal-error", "Made-up detail.")) : (answers?.() ?? Promise.resolve(undefined))));
    }
    return () => {
      failing.now = false;
    };
  }

  it("a change whose answer was lost with the network shows in the row and the greeting once the browser is online again, also when the person gave up on it offline", async () => {
    const server = personServer();
    await shown(server.client());
    await loseAnswer(server, 1, () => {
      goOffline();
    });
    await expect.element(button("Verifiera")).toHaveAccessibleDescription("Kräver anslutning");
    server.getSession.mockImplementation(() => (navigator.onLine ? Promise.resolve({ ...SESSION, user: server.me().user }) : Promise.reject(dropped())));
    await userEvent.click(cancel());
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(cancel());
    await expect.poll(() => valueOf("Namn")).toBe("Elin Sten Kilvant");
    expect(greeting()).toBe("Välkommen Elin");
    goOnline();
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    await expect.poll(greeting).toBe("Välkommen Elina");
  });

  it("the picker's page shows what such a change gave too, when the person went there before the browser was online again", async () => {
    const server = personServer(SESSION);
    await shown(server.client(BESIDE_THE_PROFILE));
    await loseAnswer(server, 1, () => {
      goOffline();
    });
    server.getSession.mockImplementation(() => (navigator.onLine ? Promise.resolve({ ...SESSION, user: server.me().user }) : Promise.reject(dropped())));
    await userEvent.click(cancel());
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(page.getByRole("link", { name: "Tillbaka till Välj företag", exact: true }));
    await expect.element(page.getByText(`${SESSION.user.name}, ${SESSION.user.email}`, { exact: true })).toBeVisible();
    // Nothing on that page reads getMe.
    goOnline();
    await expect.element(page.getByText(`Elina Sten Kilvant, ${SESSION.user.email}`, { exact: true })).toBeVisible();
  });

  it("such a change shows in the greeting as in the row once Försök igen of the section gets an answer, when the server failed as the person gave up on it", async () => {
    const server = personServer();
    await shown(server.client());
    await loseAnswer(server);
    await expect.element(button(t("outside.retry"))).toBeVisible();
    const reads = server.getSession.mock.calls.length;
    const answerAgain = failReads(server, "getMe", "getSession");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(cancel());
    await expect.element(page.getByRole("alert").filter({ hasText: t("me.page.old") })).toBeVisible();
    await expect.poll(() => server.getSession.mock.calls.length).toBe(reads + 1);
    expect([valueOf("Namn"), greeting()]).toEqual(["Elin Sten Kilvant", "Välkommen Elin"]);
    answerAgain();
    await userEvent.click(button(t("outside.retry")));
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    await expect.poll(greeting).toBe("Välkommen Elina");
  });

  it("such a change shows in the greeting when the session alone could not be read, since getMe has the person too", async () => {
    const server = personServer();
    await shown(server.client());
    await loseAnswer(server);
    await expect.element(button(t("outside.retry"))).toBeVisible();
    failReads(server, "getSession");
    await userEvent.keyboard("{Escape}");
    await expect.poll(greeting).toBe("Välkommen Elina");
  });

  it("the old value typed again after such a change was saved is a change of its own, and asks for the password", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    server.updateMe.mockImplementationOnce((body) => {
      server.becomes(changed(server.me(), body));
      return Promise.reject(dropped());
    });
    await shown(server.client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(button(t("outside.retry"))).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    await expect.poll(() => document.querySelector("#content [data-slot=refreshing]")).toBeNull();
    // The row stands open still, and the person wants the old number back.
    await userEvent.fill(field("Mobilnummer"), MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    await expect.poll(() => valueOf("Mobilnummer")).toBe(MOBILE);
    expect(server.updateMe.mock.calls.map(([body]) => body.mobile)).toEqual([OTHER_MOBILE, MOBILE]);
    expect(server.me().mobile).toBe(MOBILE);
  });

  it("Försök igen, which brings the first try's answer back, leaves what another tab has changed since", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    // The server keeps the first answer of each key, and gives it again (docs/api.md).
    const answers = new Map<string, Profile>();
    server.updateMe.mockImplementation((body, { idempotencyKey }) => {
      const first = answers.get(idempotencyKey);
      if (first !== undefined) {
        return Promise.resolve(first);
      }
      server.becomes(changed(server.me(), body));
      answers.set(idempotencyKey, profileOf(server.me()));
      return Promise.reject(dropped());
    });
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(button(t("outside.retry"))).toBeVisible();
    // Another tab then gives another first name and another number, and the person comes back to this one.
    server.becomes(changed(server.me(), { firstName: "Ellen", lastName: "Sten Kilvant", mobile: OTHER_MOBILE }));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
    await userEvent.click(button(t("outside.retry")));
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await expect.poll(() => [valueOf("Namn"), valueOf("Mobilnummer")]).toEqual(["Ellen Sten Kilvant", OTHER_MOBILE]);
    await expect.element(page.getByText("Välkommen Ellen", { exact: true })).toBeVisible();
    expect(server.updateMe).toHaveBeenCalledTimes(2);
  });

  it("an answer that comes after another row's, and is from before that change, leaves the other row's new value", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    const late = deferred<Profile>();
    server.updateMe.mockImplementationOnce((body) => {
      server.becomes(changed(server.me(), body));
      return late.promise;
    });
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    // The server has saved the name, and its answer waits on the network.
    const saved = profileOf(server.me());
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    await userEvent.click(cancel());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    late.resolve(saved);
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await expect.poll(() => [valueOf("Namn"), valueOf("Mobilnummer")]).toEqual(["Elina Sten Kilvant", OTHER_MOBILE]);
    expect(server.updateMe).toHaveBeenCalledTimes(2);
  });

  /** Every name that the row and the greeting have shown from now on, for a value that must not come back, also not for a moment. */
  function namesShown() {
    const seen = new Set<string>();
    const look = () => {
      seen.add(`${valueOf("Namn") ?? "open"} / ${greeting()}`);
    };
    const observer = new MutationObserver(look);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    onTestFinished(() => {
      observer.disconnect();
    });
    look();
    return () => [...seen];
  }

  /** Changes the mobile number, which the server saves at once while its answer waits on the network, and closes the dialog and the row. Gives what brings the answer. */
  async function slowMobile(server: ReturnType<typeof personServer>) {
    const late = deferred<Profile>();
    server.updateMe.mockImplementationOnce((body) => {
      server.becomes(changed(server.me(), body));
      return late.promise;
    });
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    const saved = profileOf(server.me());
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(button("Ändra mobilnummer")).toHaveFocus();
    return () => {
      late.resolve(saved);
    };
  }

  const NEW_NAME = "Elina Sten Kilvant / Välkommen Elina";

  it.each([
    { reads: "answer", fail: [] },
    { reads: "fail", fail: ["getMe", "getSession"] },
  ] as const)("an answer from before what the page has read of another tab since then leaves that on the page, also when the reads after it $reads", async ({ fail }) => {
    const server = personServer(SESSION, { mobile: MOBILE });
    await shown(server.client());
    const answer = await slowMobile(server);
    // Another tab saves a new name, and the person comes back to this one.
    server.becomes(changed(server.me(), { firstName: "Elina", lastName: "Sten Kilvant" }));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => [valueOf("Namn"), greeting()]).toEqual(["Elina Sten Kilvant", "Välkommen Elina"]);
    failReads(server, ...fail);
    const names = namesShown();
    const reads = server.getMe.mock.calls.length;
    answer();
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    expect(valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
    // The page cannot know what else has changed, so it asks.
    await expect.poll(() => server.getMe.mock.calls.length).toBe(reads + 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(names()).toEqual([NEW_NAME]);
    expect(valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
  });

  it("an answer to a name from before what the page has read of another tab's last name leaves the whole name, and mixes no two", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    const late = deferred<Profile>();
    server.updateMe.mockImplementationOnce((body) => {
      server.becomes(changed(server.me(), body));
      return late.promise;
    });
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    const saved = profileOf(server.me());
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    await userEvent.click(cancel());
    // The other tab had the old first name.
    server.becomes(changed(server.me(), { firstName: "Elin", lastName: "Sten" }));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => [valueOf("Namn"), greeting()]).toEqual(["Elin Sten", "Välkommen Elin"]);
    failReads(server, "getMe", "getSession");
    const names = namesShown();
    late.resolve(saved);
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(names()).toEqual(["Elin Sten / Välkommen Elin"]);
  });

  it("an answer from before a change in this tab whose own answer was lost leaves the name that the page has read since", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    await shown(server.client());
    const answer = await slowMobile(server);
    await loseAnswer(server, 2);
    await expect.element(button(t("outside.retry"))).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(cancel());
    await expect.poll(() => [valueOf("Namn"), greeting()]).toEqual(["Elina Sten Kilvant", "Välkommen Elina"]);
    const names = namesShown();
    answer();
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(names()).toEqual([NEW_NAME]);
    expect(valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
  });

  it("an answer that comes while the page reads what such a change gave takes the place of no read: the new name shows once the server has answered", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    await shown(server.client());
    const answer = await slowMobile(server);
    await loseAnswer(server, 2);
    await expect.element(button(t("outside.retry"))).toBeVisible();
    const slow = deferred<undefined>();
    server.getMe.mockImplementationOnce(async () => {
      await slow.promise;
      return server.me();
    });
    const reads = server.getMe.mock.calls.length;
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => server.getMe.mock.calls.length).toBe(reads + 1);
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(cancel());
    answer();
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    slow.resolve(undefined);
    await expect.poll(() => [valueOf("Namn"), greeting()]).toEqual(["Elina Sten Kilvant", "Välkommen Elina"]);
    expect(valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
  });

  it("a read of getMe alone that an answer cuts short is made again: it may have been about to tell what another tab changed", async () => {
    const server = personServer(SESSION, { mobile: MOBILE, emailChange: { email: "elin.ny@example.org", expiresAt: EXPIRES_AT } });
    await shown(server.client());
    const answer = await slowMobile(server);
    // Another tab ends the change of the address, and a wrong code here reads getMe again.
    server.becomes(changeEnded(server.me(), "confirmed"));
    const slow = deferred<undefined>();
    server.getMe.mockImplementationOnce(async () => {
      await slow.promise;
      return server.me();
    });
    await userEvent.fill(field("Verifieringskod"), WRONG_CODE);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    answer();
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    slow.resolve(undefined);
    await expect.poll(() => valueOf("Personlig e-post")).toBe("elin.ny@example.org");
    expect(valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
  });

  it("the right password after a wrong one saves the name over the one that another tab gave in between", async () => {
    const server = personServer();
    server.updateMe.mockImplementationOnce(() => Promise.reject(refusal(422, "verification-failed", "Made-up detail.", { pointer: "/verification" })));
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.fill(field("Efternamn"), "Ek");
    await userEvent.keyboard("{Enter}");
    await verify("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    server.becomes(changed(server.me(), { firstName: "Ellen", lastName: "Sten Kilvant" }));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(greeting).toBe("Välkommen Ellen");
    await expect.poll(() => document.querySelector("#content [data-slot=refreshing]")).toBeNull();
    const reads = server.getMe.mock.calls.length;
    await verify();
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    expect([valueOf("Namn"), greeting()]).toEqual(["Elina Ek", "Välkommen Elina"]);
    // The refused try made nothing, so the answer is the server's own of this moment.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(server.getMe).toHaveBeenCalledTimes(reads);
  });

  it("a change that the server makes just after the person gave up on it shows too, once the page has read it a second time", async () => {
    const server = personServer();
    await shown(server.client());
    server.updateMe.mockImplementationOnce(() => Promise.reject(dropped()));
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(button(t("outside.retry"))).toBeVisible();
    const reads = server.getMe.mock.calls.length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    await userEvent.keyboard("{Escape}");
    await vi.advanceTimersByTimeAsync(1000);
    expect(server.getMe).toHaveBeenCalledTimes(reads + 1);
    server.becomes(changed(server.me(), { firstName: "Elina", lastName: "Sten Kilvant" }));
    await vi.advanceTimersByTimeAsync(4500);
    vi.useRealTimers();
    await expect.poll(greeting).toBe("Välkommen Elina");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(cancel());
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    expect(server.getMe).toHaveBeenCalledTimes(reads + 2);
  });

  it("a value that another tab changed while the row stands open leaves what the person types, and shows when the row closes", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    await shown(server.client());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "070-174 06 09");
    server.becomes(changed(server.me(), { mobile: OTHER_MOBILE }));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(value("Mobilnummer")).toBe("070-174 06 09");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
  });

  it("the dialog sends the fields as they show behind it: a last name that another tab saved meanwhile goes with the first name that the person typed", async () => {
    const server = personServer();
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), " Åsa ");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    server.becomes(changed(server.me(), { firstName: "Elin", lastName: "Annan" }));
    window.dispatchEvent(new Event("focus"));
    // The modal dialog hides the row from the accessibility tree, so its fields are read as they stand.
    const fields = () => [...(row("Namn")?.querySelectorAll("input") ?? [])].map((one) => one.value);
    await expect.poll(fields).toEqual([" Åsa ", "Annan"]);
    await verify();
    await expect.poll(() => valueOf("Namn")).toBe("Åsa Annan");
    expect(server.updateMe.mock.calls.map(([body]) => body)).toEqual([{ firstName: "Åsa", lastName: "Annan", verification: { password: PASSWORD } }]);
    expect(server.me().user.name).toBe("Åsa Annan");
  });

  it("a first name that is saved while a second dialog asks for a last name stays saved", async () => {
    const server = personServer();
    const change = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => change.promise);
    await shown(server.client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    await userEvent.click(cancel());
    await open("Ändra namn");
    await userEvent.fill(field("Efternamn"), "Ek");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    server.becomes(changed(server.me(), { firstName: "Elina", lastName: "Sten Kilvant" }));
    change.resolve(profileOf(server.me()));
    await expect.poll(() => document.querySelector("header [role=status]:not(:empty)")?.textContent).toBe("Namnet är sparat.");
    await verify();
    await expect.poll(() => valueOf("Namn")).toBe("Elina Ek");
    expect(server.updateMe.mock.calls.map(([{ firstName, lastName }]) => [firstName, lastName])).toEqual([
      ["Elina", "Sten Kilvant"],
      ["Elina", "Ek"],
    ]);
  });

  it("Ta bort mobilnummer takes the number away whatever another tab has made of it while the dialog stands open", async () => {
    const server = personServer(SESSION, { mobile: MOBILE });
    await shown(server.client());
    await open("Ändra mobilnummer");
    await userEvent.click(button("Ta bort mobilnummer"));
    await expect.element(password()).toHaveFocus();
    server.becomes(changed(server.me(), { mobile: OTHER_MOBILE }));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => row("Mobilnummer")?.querySelector("input")?.value).toBe(OTHER_MOBILE);
    await verify();
    await expect.poll(() => valueOf("Mobilnummer")).toBe("Inte tillagt");
    expect(server.updateMe.mock.calls.map(([body]) => body.mobile)).toEqual([null]);
  });
});

describe("the proof of a change", () => {
  it.each([
    { row: "Ändra namn", opens: () => userEvent.fill(field("Förnamn"), "Elina") },
    { row: "Ändra mobilnummer", opens: () => userEvent.fill(field("Mobilnummer"), OTHER_MOBILE) },
  ])("a wrong password shows on Lösenord, nothing changes, and the right one then saves with the same key: $row (V1's half)", async ({ row: name, opens }) => {
    const { client, updateMe, me } = personServer(SESSION, { mobile: MOBILE });
    const before = me();
    updateMe.mockImplementationOnce(() => Promise.reject(refusal(422, "verification-failed", "Made-up detail.", { pointer: "/verification" })));
    await shown(client());
    await open(name);
    await opens();
    await userEvent.keyboard("{Enter}");
    await verify("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    expect(me()).toEqual(before);
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    expect(updateMe).toHaveBeenCalledTimes(2);
    const keys = updateMe.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
    expect(me()).not.toEqual(before);
  });

  it.each<readonly [Language, number, number]>([
    ["sv", 320, 16],
    ["sv", 320, 32],
    ["en", 320, 32],
    ["sv", 360, 32],
    ["en", 360, 32],
    ["sv", 400, 32],
    ["sv", 768, 32],
  ])("no look of a change that was not made is wider than the dialog, in %s at %i px with a browser font of %i px", async (language, width, font) => {
    await setDefaultFontSize(font);
    await page.viewport(width, 740);
    const texts = ME_TEXTS[language];
    const { client, updateMe } = personServer({ ...SESSION, user: { ...SESSION.user, language } }, { mobile: MOBILE });
    await shown(client());
    // With a key: "Ta bort mobilnummer" may come right under a press on "Ändra", as with the second half of a double press (shared/second-press.ts).
    (button(texts.t("me.personal.change-row", { row: texts.t("me.personal.mobile").toLowerCase() })).element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(button(texts.t("me.personal.remove-mobile")));
    const typed = field(texts.t("login.password"));
    await expect.element(typed).toHaveFocus();
    /** Nothing in the dialog stands outside its form, and it scrolls no way but down. */
    const fits = (what: string) => {
      const popup = page.getByRole("dialog").element();
      const right = popup.querySelector("form")?.getBoundingClientRect().right ?? 0;
      const outside = [...popup.querySelectorAll("button, input, h2, p")].filter((one) => one.getBoundingClientRect().right > right + 0.5).map((one) => one.textContent);
      expect({ what, wider: popup.scrollWidth - popup.clientWidth, outside }).toEqual({ what, wider: 0, outside: [] });
    };
    fits("as it opens");
    await userEvent.keyboard("{Enter}");
    await expect.element(typed).toHaveAccessibleDescription(texts.t("me.verify.password-missing"));
    fits("with no password");
    await userEvent.fill(typed, PASSWORD);
    const looks = {
      "a wrong password": () => refusal(422, "verification-failed", "Made-up detail.", { pointer: "/verification" }),
      "mail-not-configured": () => refusal(422, "mail-not-configured", "Made-up detail."),
      "too-many-attempts": () => refusal(429, "too-many-attempts", "Made-up detail."),
      "server-busy": () => refusal(503, "server-busy", "Made-up detail."),
      "password-verification-required": () => refusal(422, "password-verification-required", "Made-up detail.", { pointer: "/verification" }),
      "a server that failed, with its error id": () => refusal(500, "internal-error", "Made-up detail.", { errorId: "0f1e2d3c-4b5a-4697-8877-665544332211" }),
    };
    for (const [what, look] of Object.entries(looks)) {
      updateMe.mockImplementationOnce(() => Promise.reject(look()));
      const before = updateMe.mock.calls.length;
      await userEvent.click(typed);
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => updateMe.mock.calls.length).toBe(before + 1);
      await expect.element(page.getByRole("dialog").getByRole("alert")).toBeVisible();
      fits(what);
    }
    // The words of the look's two buttons break inside them.
    for (const name of [texts.t("outside.retry"), texts.t("outside.copy-error-id")]) {
      const one = button(name).element();
      expect([one.scrollWidth <= one.clientWidth, one.scrollHeight <= one.clientHeight], name).toEqual([true, true]);
    }
  });

  it("in a session from a BankID login the name and the mobile number show no help text of the password alone, since BankID may verify them too", async () => {
    const { client } = personServer({ ...SESSION, method: "bankid" }, { mobile: MOBILE });
    await shown(client());
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).not.toHaveAccessibleDescription();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(button("Ändra mobilnummer"));
    await userEvent.click(button("Ta bort mobilnummer"));
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).not.toHaveAccessibleDescription();
  });
});
