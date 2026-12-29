// SPDX-License-Identifier: AGPL-3.0-only

// The second half of a double press on the pages of /me (issue #148, U1 and
// U2; docs/design/screens/profile.md, section 1). A press often opens or
// closes a row or a dialog, so another control may stand under the finger
// as the second press comes: "Ta bort mobilnummer" under "Ändra", or
// nothing, which takes the focus from the field. That press does nothing. A
// person who presses the same control twice, or another one, has it at once.
// Enter that is held too long is one press as well, however often the
// keyboard repeats it: each press moves the focus to a control that Enter
// works on too. The people are made up.

import type { Operations } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { watchedElement } from "../../../test/in-memory.ts";
import { button, cancel, dialog, field, open, password, personServer, row, save, valueOf } from "../../../test/personal-rows.ts";
import { renderApp } from "../../../test/render-app.tsx";
import { clickAt, doubleClickAt, holdKey, placeIn, tapAt, tapWithAStillFinger, type Place } from "../../../test/still-press.ts";

const MOBILE = "070-174 06 07";
const OTHER_MOBILE = "070-174 06 08";
const REMOVE = "Ta bort mobilnummer";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Longer than a dialog takes to open or to close, for what must not come, and than the time in which a press may be the second half of another. */
const aWhile = () => wait(800);
const dialogs = () => page.getByRole("dialog").elements();
/** The field of the page that has the focus, by its label, or what has it instead. */
const focused = () => {
  const at = document.activeElement;
  return at instanceof HTMLInputElement ? at.labels?.[0]?.textContent : (at?.getAttribute("aria-label") ?? at?.textContent);
};

/**
 * Two presses, the second one `apart` ms after the first, however long the
 * page takes with the first one. Their events tell of just that time: on a
 * computer with much to do the second one is sent later than that, and would
 * be a press of its own.
 */
async function twoPresses(apart: number, first: (at: number) => Promise<void>, second: (at: number) => Promise<void>) {
  // When the first press was, and how long after it the second one.
  const times: number[] = [];
  const note = (event: PointerEvent) => times.push(event.timeStamp - (times[0] ?? 0));
  window.addEventListener("pointerdown", note, true);
  const at = Date.now();
  const pressed = first(at);
  await wait(apart);
  await Promise.all([pressed, second(at + apart)]);
  window.removeEventListener("pointerdown", note, true);
  // Within 5 ms: the browser sets its clock right now and then, and the time between the two is then off by as much.
  expect(times).toEqual([expect.any(Number), expect.closeTo(apart, -1)]);
}

/** Two taps of a finger, the second one `apart` ms after the first. */
const twoTaps = (place: Place, apart: number, second: Place = place) =>
  twoPresses(
    apart,
    (at) => tapAt(place, at),
    (at) => tapAt(second, at),
  );

/** Shows Personuppgifter in a window of the given size, and brings `control` to its middle, where a page would scroll to it. */
async function shown(client: Operations, { width, height, font = 16 }: { readonly width: number; readonly height: number; readonly font?: number }) {
  await page.viewport(width, height);
  await setDefaultFontSize(font);
  await renderApp(client, "/me");
  await expect.poll(() => row("Mobilnummer")).toBeDefined();
}
const inTheMiddle = (name: string) => {
  const control = button(name).element();
  control.scrollIntoView({ block: "center" });
  return control;
};

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  await setDefaultFontSize(16);
  await page.viewport(1280, 800);
  vi.restoreAllMocks();
});

const PHONES = [
  { width: 360, height: 740 },
  { width: 390, height: 844 },
];

describe("a double press on Ändra", () => {
  it.each(PHONES.flatMap((size) => [120, 350].flatMap((apart) => [0.55, 0.75, 0.95].map((down) => ({ ...size, apart, down })))))(
    "opens Mobilnummer and asks nothing: two taps $apart ms apart, $down down the button, in a window of $width px",
    async ({ apart, down, ...size }) => {
      const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
      await shown(client(), size);
      const place = placeIn(inTheMiddle("Ändra mobilnummer"), down);
      await twoTaps(place, apart);
      await aWhile();
      expect(dialogs()).toEqual([]);
      await expect.element(field("Mobilnummer")).toHaveFocus();
      expect(updateMe).not.toHaveBeenCalled();
    },
  );

  it("does so also when the second tap falls beside the first one", async () => {
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), { width: 360, height: 740 });
    const { x, y } = placeIn(inTheMiddle("Ändra mobilnummer"), 0.6);
    await twoTaps({ x, y }, 120, { x: x + 14, y: y + 14 });
    await aWhile();
    expect(dialogs()).toEqual([]);
    await expect.element(field("Mobilnummer")).toHaveFocus();
  });

  // The browser may count two slow presses as two single ones, and the person may have set their double-click to 900 ms.
  it.each([
    { what: "two single clicks 350 ms apart", apart: 350, beside: 0, count: 1 },
    { what: "two single clicks 350 ms apart, the second one beside the first", apart: 350, beside: 14, count: 1 },
    { what: "a double-click whose halves are 850 ms apart", apart: 850, beside: 0, count: 2 },
  ] as const)("does so by the time and the place, or by the browser's own count: $what", async ({ apart, beside, count }) => {
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), { width: 360, height: 740 });
    const { x, y } = placeIn(inTheMiddle("Ändra mobilnummer"), 0.6);
    await twoPresses(
      apart,
      (at) => clickAt({ x, y }, 1, at),
      (at) => clickAt({ x: x + beside, y: y + beside }, count, at),
    );
    await aWhile();
    expect(dialogs()).toEqual([]);
    await expect.element(field("Mobilnummer")).toHaveFocus();
  });

  it("does so also when nothing keeps the first tap's button any more: the page holds it weakly", async () => {
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), { width: 360, height: 740 });
    const place = placeIn(inTheMiddle("Ändra mobilnummer"), 0.75);
    const kept = watchedElement(() => button("Ändra mobilnummer").element());
    const at = Date.now();
    await tapAt(place, at);
    await expect.element(field("Mobilnummer")).toHaveFocus();
    await expect.poll(kept).toBe(false);
    // Its event tells of a time right after the first one's.
    await tapAt(place, at + 350);
    await aWhile();
    expect(dialogs()).toEqual([]);
    await expect.element(field("Mobilnummer")).toHaveFocus();
  });

  // Each row is a case of its own, since each waits for what must not come.
  it.each(
    [
      { width: 360, height: 740, font: 16 },
      { width: 1280, height: 800, font: 24 },
      { width: 768, height: 1024, font: 32 },
    ].flatMap((size) =>
      [
        { name: "Ändra namn", label: "Förnamn" },
        { name: "Ändra personlig e-post", label: "Personlig e-post" },
        { name: "Ändra mobilnummer", label: "Mobilnummer" },
      ].map((one) => ({ ...size, ...one })),
    ),
  )("leaves the focus in the first field of the row, where what is typed goes: $name, a mouse, $width px, a font of $font px", async ({ name, label, ...size }) => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), size);
    for (const down of [0.3, 0.8]) {
      await doubleClickAt(placeIn(inTheMiddle(name), down));
      await aWhile();
      expect([down, dialogs().length, focused()]).toEqual([down, 0, label]);
      await userEvent.keyboard("9");
      await expect.poll(() => (field(label).element() as HTMLInputElement).value).toContain("9");
      await userEvent.keyboard("{Escape}");
      await expect.element(button(name)).toHaveFocus();
    }
    expect(updateMe).not.toHaveBeenCalled();
  });
});

describe("a double press on what closes a row or a dialog", () => {
  it.each(
    [
      { width: 360, height: 740 },
      { width: 1280, height: 800 },
    ].flatMap((size) => ["Ändra namn", "Ändra personlig e-post", "Ändra mobilnummer"].flatMap((name) => ["Avbryt", "Spara"].map((closes) => ({ ...size, name, closes })))),
  )("Avbryt, and Spara with an unchanged value, leave the focus on Ändra, and the other rows closed: $name, $closes, $width px", async ({ name, closes, ...size }) => {
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), size);
    await userEvent.click(inTheMiddle(name));
    await expect.poll(() => document.querySelectorAll("#content form").length).toBe(1);
    await aWhile();
    await doubleClickAt(placeIn(inTheMiddle(closes)));
    await aWhile();
    expect([document.querySelectorAll("#content form").length, focused()]).toEqual([0, name]);
  });

  it.each(PHONES)("Avbryt of the dialog leaves the row under it open, with what was typed: $width px", async (size) => {
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), size);
    document.body.style.paddingBlock = "800px";
    onTestFinished(() => {
      document.body.style.paddingBlock = "";
    });
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    const own = () => [...(row("Mobilnummer")?.querySelectorAll("button") ?? [])].find((one) => one.textContent === "Avbryt") as HTMLElement;
    const ask = async () => {
      await userEvent.keyboard("{Enter}");
      await expect.element(password()).toHaveFocus();
      await aWhile();
      return placeIn(cancel().element());
    };
    const { y } = await ask();
    await userEvent.keyboard("{Escape}");
    await expect.poll(dialogs).toEqual([]);
    // The row's own "Avbryt" stands right under the dialog's.
    window.scrollBy(0, placeIn(own()).y - y);
    await ask();
    const place = placeIn(own());
    expect(Math.abs(place.y - y)).toBeLessThan(2);
    // The dialog has gone by the second tap.
    await twoTaps(place, 350);
    await aWhile();
    expect(dialogs()).toEqual([]);
    expect(own()).toBeDefined();
    await expect.element(field("Mobilnummer")).toHaveValue(OTHER_MOBILE);
  });

  it("Verifiera with a wrong password leaves the dialog open, though its text moves Avbryt to where the finger is", async () => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    updateMe.mockImplementation(() => Promise.reject(refusal(422, "verification-failed", "Made-up detail.", { pointer: "/verification" })));
    await shown(client(), { width: 360, height: 740 });
    await open("Ändra mobilnummer");
    await userEvent.click(button(REMOVE));
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), "another-made-up-password");
    await aWhile();
    await twoTaps(placeIn(button("Verifiera").element(), 0.05), 250);
    await aWhile();
    await expect.element(dialog()).toBeVisible();
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
  });
});

it("a dialog that closes at a press on its button leaves the tab's memory with what was typed in it, before the person presses anything more", async () => {
  await shown(personServer(SESSION, { mobile: MOBILE }).client(), { width: 1280, height: 800 });
  await open("Ändra mobilnummer");
  await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
  await userEvent.keyboard("{Enter}");
  await expect.poll(focused).toBe("Lösenord");
  await userEvent.keyboard("made-up-password-of-elin");
  const kept = watchedElement(() => password().element());
  expect(await kept()).toBe(true);
  await clickAt(placeIn(button("Verifiera").element()));
  await expect.poll(dialogs).toEqual([]);
  await expect.poll(() => valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
  await expect.poll(kept).toBe(false);
});

describe("a press that is no second half", () => {
  /** Opens Mobilnummer with a tap on "Ändra", where "Ta bort mobilnummer" stands right after. */
  async function tapped() {
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), { width: 360, height: 740 });
    const place = placeIn(inTheMiddle("Ändra mobilnummer"), 0.9);
    await tapAt(place);
    await expect.element(field("Mobilnummer")).toHaveFocus();
    return place;
  }

  it("counts at the same place once the time of a double press is over", async () => {
    const place = await tapped();
    await aWhile();
    await tapAt(place);
    await expect.element(dialog()).toBeVisible();
  });

  it("counts at the same place after a key: the person has seen what came", async () => {
    const place = await tapped();
    await userEvent.keyboard("{ArrowLeft}");
    await tapAt(place);
    await expect.element(dialog()).toBeVisible();
  });

  it("counts at the same place after what was typed on a screen's keyboard, which tells of no key", async () => {
    const place = await tapped();
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await tapAt(place);
    await expect.element(dialog()).toBeVisible();
  });

  it("counts at once on a control that stands elsewhere", async () => {
    await tapped();
    await tapWithAStillFinger(cancel().element());
    await expect.poll(() => valueOf("Mobilnummer")).toBe(MOBILE);
  });

  it("counts at once on the control that was pressed, which stands where it stood", async () => {
    await tapped();
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.click(save());
    await expect.element(password()).toHaveFocus();
    await aWhile();
    await doubleClickAt(placeIn(button("Visa lösenord").element()));
    // Shown and hidden again.
    await expect.element(button("Visa lösenord")).toBeVisible();
    await expect.element(password()).toHaveAttribute("type", "password");
  });

  it("counts at once on an option of a list that opened over its button", async () => {
    const { client, updateMe } = personServer(SESSION);
    await shown(client(), { width: 360, height: 740 });
    const language = page.getByRole("combobox", { name: "Språk", exact: true });
    language.element().scrollIntoView({ block: "center" });
    await tapWithAStillFinger(language.element());
    const option = page.getByRole("option", { name: "Engelska", exact: true });
    await expect.element(option).toBeVisible();
    await userEvent.click(option);
    await expect.poll(() => updateMe.mock.calls.map(([body]) => body)).toEqual([{ language: "en" }]);
    await expect.poll(() => document.documentElement.lang).toBe("en");
    document.documentElement.lang = "sv";
  });

  it("counts at once on an option that stands over the button of its list", async () => {
    const { client, updateMe } = personServer(SESSION);
    await shown(client(), { width: 1280, height: 800 });
    const language = page.getByRole("combobox", { name: "Språk", exact: true }).element();
    language.scrollIntoView({ block: "center" });
    const at = placeIn(language, 0.95);
    await clickAt(at);
    const option = page.getByRole("option", { name: "Engelska", exact: true });
    await expect.element(option).toBeVisible();
    const over = placeIn(option.element(), 0.2);
    expect(Math.hypot(over.x - at.x, over.y - at.y)).toBeLessThan(32);
    await clickAt(over);
    await expect.poll(() => updateMe.mock.calls.map(([body]) => body)).toEqual([{ language: "en" }]);
    await expect.poll(() => document.documentElement.lang).toBe("en");
    document.documentElement.lang = "sv";
  });

  it.each(["a key", "a key, in a browser that gives its click the button's place"])("counts when %s pressed the control before it", async (what) => {
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), { width: 360, height: 740 });
    const change = inTheMiddle("Ändra mobilnummer") as HTMLElement;
    const place = placeIn(change, 0.9);
    change.focus();
    if (what === "a key") {
      await userEvent.keyboard("{Enter}");
    } else {
      const { x, y, width, height } = change.getBoundingClientRect();
      change.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0, clientX: x + width / 2, clientY: y + height / 2 }));
    }
    await expect.element(field("Mobilnummer")).toHaveFocus();
    await tapAt(place);
    await expect.element(dialog()).toBeVisible();
  });
});

describe("Enter that is held too long", () => {
  /** Each place that gets the focus from now on, as `focused` names it. */
  function moves() {
    const seen: (string | null | undefined)[] = [];
    const note = () => seen.push(focused());
    document.addEventListener("focusin", note);
    onTestFinished(() => {
      document.removeEventListener("focusin", note);
    });
    return seen;
  }

  /** Presses Enter, and keeps it down until the keyboard has repeated it some times, once `then` says that the page has done what the press asked. */
  async function hold(then: () => Promise<void>) {
    await holdKey("Enter", "down");
    await then();
    // An odd number: a row that opens and closes with each would end as it was before the press.
    for (let repeats = 0; repeats < 5; repeats += 1) {
      await holdKey("Enter", "repeat");
      await wait(30);
    }
    await holdKey("Enter", "up");
    await wait(250);
  }

  it.each([
    { name: "Ändra namn", label: "Förnamn" },
    { name: "Ändra personlig e-post", label: "Personlig e-post" },
    { name: "Ändra mobilnummer", label: "Mobilnummer" },
  ])("on $name opens the row once, with the focus in its first field", async ({ name, label }) => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), { width: 1280, height: 800 });
    (button(name).element() as HTMLElement).focus();
    const seen = moves();
    await hold(() => expect.element(field(label)).toHaveFocus());
    expect(seen).toEqual([label]);
    await expect.element(field(label)).toHaveFocus();
    expect([dialogs(), updateMe.mock.calls]).toEqual([[], []]);
  });

  it("in a field with a new value opens the dialog, which does not say yet that the password is missing", async () => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), { width: 1280, height: 800 });
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await hold(() => expect.element(password()).toHaveFocus());
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).not.toHaveAccessibleDescription();
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("in Lösenord saves once, and leaves the row closed, with the focus on Ändra", async () => {
    const { client, updateMe } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), { width: 1280, height: 800 });
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), "made-up-password-of-elin");
    const seen = moves();
    await hold(() => expect.element(button("Ändra mobilnummer")).toHaveFocus());
    expect(seen).toEqual(["Ändra mobilnummer"]);
    expect(valueOf("Mobilnummer")).toBe(OTHER_MOBILE);
    expect(updateMe).toHaveBeenCalledTimes(1);
  });

  it("on Språk opens its list once, and chooses nothing there", async () => {
    const { client, updateMe } = personServer(SESSION);
    await shown(client(), { width: 1280, height: 800 });
    const language = page.getByRole("combobox", { name: "Språk", exact: true });
    (language.element() as HTMLElement).focus();
    const option = page.getByRole("option", { name: "Svenska", exact: true });
    const seen = moves();
    await hold(() => expect.element(option).toHaveFocus());
    await expect.element(option).toHaveFocus();
    expect(seen).toEqual(["Svenska"]);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("is over once the key comes up: the next Enter counts, and so does a letter that is held in a field", async () => {
    const { client } = personServer(SESSION, { mobile: MOBILE });
    await shown(client(), { width: 1280, height: 800 });
    (button("Ändra mobilnummer").element() as HTMLElement).focus();
    await hold(() => expect.element(field("Mobilnummer")).toHaveFocus());
    await userEvent.fill(field("Mobilnummer"), "");
    await holdKey("KeyW", "down");
    await holdKey("KeyW", "repeat");
    await holdKey("KeyW", "repeat");
    await holdKey("KeyW", "up");
    await expect.element(field("Mobilnummer")).toHaveValue("www");
    await holdKey("Enter", "down");
    await holdKey("Enter", "up");
    await expect.element(password()).toHaveFocus();
  });
});
