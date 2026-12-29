// SPDX-License-Identifier: AGPL-3.0-only

// Tvåstegsverifiering, the second card of Säkerhet (issue #148, S2 and its
// halves of V1, V2 and X3; docs/design/screens/profile.md, section 2). The
// radio group shows the person's choice, "Spara" is unavailable until it
// changes, and only the password verifies the change. Once it is saved the
// card shows what the server has, also while getMe is read again and when
// that read fails. The people and the passwords are made up.

import type { Me, Operations, Session } from "@nortfox/client";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, SESSION_IN_B, SESSION_IN_COMPANY, deferred, meIn, refusal } from "../../../test/fake-client.ts";
import { held } from "../../../test/held.ts";
import { RING, inWindow, placeLow } from "../../../test/in-window.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { PASSWORD, cancel, dialog, notice, password, save, verify } from "../../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, anotherTabTells } from "../../../test/profile.ts";
import { renderAppInHistory } from "../../../test/render-app.tsx";
import { card, comesBack, leavesProfile, securityServer, showSecurity } from "../../../test/security-cards.ts";
import { forgetNotes } from "./notes.ts";

const { t } = ME_TEXTS.sv;

const CARD = "Tvåstegsverifiering";
const NEW_DEVICE = "På nya enheter och var 90:e dag på en känd enhet";
const EVERY_LOGIN = "Vid varje inloggning";
const UNCHANGED = "Inget är ändrat.";
const DONE = "Tvåstegsverifieringen är sparad.";
const UNSURE = "Det är inte säkert att valet är sparat.";
const DETAIL = "Made-up detail of the server.";

/** The person's choice before a test changes it. */
type Choice = NonNullable<Me["twoStep"]>;
const asEveryLogin: Partial<Me> = { twoStep: "every_login" };

const group = () => page.getByRole("radiogroup", { name: "Fråga efter koden från appen", exact: true });
const radio = (name: string) => group().getByRole("radio", { name, exact: true });
/** The choices that the group shows as chosen, by their words. */
const chosen = () => [...document.querySelectorAll("[role=radio][aria-checked=true]")].map((one) => one.closest("label")?.textContent);
/** What the card's own status says, under "Spara". */
const status = (text: string) => card(CARD).getByRole("status").filter({ hasText: text });
/** The tip over a control, which says why it is unavailable. */
const tip = () => document.querySelector("[data-slot=reason-tip]")?.textContent;
/** Why "Spara" is unavailable, or nothing when it is not. */
const reason = () => {
  const button = [...document.querySelectorAll("#content button")].find((one) => one.textContent === "Spara");
  return button?.getAttribute("aria-disabled") === "true" ? document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent : undefined;
};
const focus = (control: { readonly element: () => Element }) => {
  (control.element() as HTMLElement).focus();
};
/** What every status of the page says. */
const allStatuses = () => page.getByRole("status").elements().map((one) => one.textContent).join("");
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 100));
const wrong = () => refusal(422, "verification-failed", DETAIL, { pointer: "/verification" });

/** Chooses, and opens the dialog with "Spara". */
async function asks(name: string) {
  await userEvent.click(radio(name));
  await userEvent.click(save());
  await expect.element(password()).toHaveFocus();
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  forgetNotes();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  document.documentElement.lang = "sv";
});

describe("the card", () => {
  it.each<readonly [Choice, string]>([
    ["new_device_90_days", NEW_DEVICE],
    ["every_login", EVERY_LOGIN],
  ])("shows the person's choice from getMe, the line about the other sessions, and Spara, unavailable with its reason until the choice changes: %s", async (twoStep, name) => {
    await showSecurity(securityServer(SESSION, { twoStep }).client());
    await expect.element(card(CARD).getByRole("heading", { level: 3, name: CARD, exact: true })).toBeVisible();
    expect(group().getByRole("radio").elements().map((one) => one.closest("label")?.textContent)).toEqual([NEW_DEVICE, EVERY_LOGIN]);
    expect(chosen()).toEqual([name]);
    await expect.element(card(CARD).getByText("Dina andra inloggningar avslutas när du sparar.", { exact: true })).toBeVisible();
    await expect.element(save()).toHaveAccessibleDescription(UNCHANGED);
    expect(reason()).toBe(UNCHANGED);
    const other = name === NEW_DEVICE ? EVERY_LOGIN : NEW_DEVICE;
    await userEvent.click(radio(other));
    expect(chosen()).toEqual([other]);
    expect(reason()).toBeUndefined();
    await userEvent.click(radio(name));
    expect(reason()).toBe(UNCHANGED);
  });

  it("the cards stand in the issue's order", async () => {
    await showSecurity(securityServer().client());
    expect(page.getByRole("heading", { level: 3 }).elements().map((one) => one.textContent)).toEqual(["Byt lösenord", CARD, "Autentiseringsapp", "Återställning"]);
  });

  it("the choice is one Tab stop, and the arrows move in it and choose", async () => {
    await showSecurity(securityServer().client());
    focus(card("Byt lösenord").getByRole("button", { name: "Byt lösenord", exact: true }));
    await userEvent.tab();
    await expect.element(radio(NEW_DEVICE)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(radio(EVERY_LOGIN)).toHaveFocus();
    expect(chosen()).toEqual([EVERY_LOGIN]);
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(radio(NEW_DEVICE)).toHaveFocus();
    expect(chosen()).toEqual([NEW_DEVICE]);
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(radio(EVERY_LOGIN)).toHaveFocus();
    // Spara keeps its place in the order also when it is unavailable.
    await userEvent.tab();
    await expect.element(save()).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect.element(radio(EVERY_LOGIN)).toHaveFocus();
  });

  it("with no choice in getMe's answer neither shows as chosen, and Spara waits for one", async () => {
    const { client, me, updateTwoStep } = securityServer();
    const { twoStep, ...without } = me();
    expect(twoStep).toBe("new_device_90_days");
    await showSecurity(client({ getMe: () => Promise.resolve(without) }));
    await expect.element(group()).toBeVisible();
    expect(chosen()).toEqual([]);
    expect(reason()).toBe(UNCHANGED);
    await asks(NEW_DEVICE);
    await verify();
    await expect.element(notice(DONE)).toBeVisible();
    expect(updateTwoStep.mock.calls.map(([body]) => body)).toEqual([{ twoStep: "new_device_90_days", verification: { password: PASSWORD } }]);
  });

  it("offline, Spara says Kräver anslutning, whether or not the choice has changed", async () => {
    await showSecurity(securityServer().client());
    goOffline();
    await expect.poll(reason).toBe("Kräver anslutning");
    await userEvent.click(radio(EVERY_LOGIN));
    expect(reason()).toBe("Kräver anslutning");
    goOnline();
    await expect.poll(reason).toBeUndefined();
  });
});

describe("a changed choice", () => {
  it("asks for the password alone, and then the success is announced, the focus is on Spara, which waits for the next change, and the page has read getMe again", async () => {
    const { client, updateTwoStep, getMe } = securityServer();
    const app = await showSecurity(client());
    await asks(EVERY_LOGIN);
    const reads = getMe.mock.calls.length;
    await expect.element(dialog().getByText("Ange ditt lösenord för att spara ändringen.", { exact: true })).toBeVisible();
    expect([...document.querySelectorAll("[role=dialog] input")].map((one) => one.getAttribute("autocomplete"))).toEqual(["current-password"]);
    expect(dialog().getByRole("button").elements().map((one) => one.getAttribute("aria-label") ?? one.textContent)).toEqual(["Visa lösenord", "Avbryt", "Verifiera"]);
    expect(updateTwoStep).not.toHaveBeenCalled();
    await verify();
    await expect.element(notice(DONE)).toBeVisible();
    expect(updateTwoStep.mock.calls.map(([body]) => body)).toEqual([{ twoStep: "every_login", verification: { password: PASSWORD } }]);
    await expect.element(save()).toHaveFocus();
    expect(chosen()).toEqual([EVERY_LOGIN]);
    expect(reason()).toBe(UNCHANGED);
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
    expect(app.location()).toBe("/me/security");
  });

  it.each([
    { width: 320, height: 640 },
    { width: 390, height: 664 },
    { width: 768, height: 900 },
    { width: 1280, height: 720 },
    { width: 1280, height: 800 },
  ])("once it is saved, the card says so under Spara, which has the focus, both in the window, and no tip says that nothing is changed: $width x $height", async ({ width, height }) => {
    await page.viewport(width, height);
    await showSecurity(securityServer().client());
    await userEvent.click(radio(EVERY_LOGIN));
    placeLow(save().element());
    await userEvent.click(save());
    await verify();
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(save()).toHaveFocus();
    await expect.poll(() => inWindow(save().element(), RING)).toBe(true);
    expect(inWindow(status(DONE).element())).toBe(true);
    expect(notice(DONE).elements()).toHaveLength(1);
    // Its description says it still, for a screen reader.
    expect(reason()).toBe(UNCHANGED);
    expect(tip()).toBeUndefined();
    // Offline is another reason, and its tip shows.
    goOffline();
    await expect.poll(tip).toBe("Kräver anslutning");
    goOnline();
    await expect.poll(tip).toBeUndefined();
  });

  it("what the card says of it is over once the person makes another choice, and the tip then says again that nothing is changed", async () => {
    await showSecurity(securityServer().client());
    await asks(EVERY_LOGIN);
    await verify();
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await userEvent.click(radio(NEW_DEVICE));
    await expect.element(status(DONE)).not.toBeInTheDocument();
    await userEvent.click(radio(EVERY_LOGIN));
    expect(reason()).toBe(UNCHANGED);
    await userEvent.hover(save());
    await expect.poll(tip).toBe(UNCHANGED);
    await userEvent.unhover(save());
  });

  it("that gets no answer may be saved, so the dialog does not say that it is not; Försök igen settles it", async () => {
    const { client, updateTwoStep } = securityServer();
    updateTwoStep.mockRejectedValueOnce(dropped());
    await showSecurity(client());
    await asks(EVERY_LOGIN);
    await verify();
    await expect.element(dialog().getByRole("alert").getByText("Servern svarade inte som väntat. Det är inte säkert att valet är sparat.", { exact: true })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: t("outside.retry"), exact: true }));
    await expect.element(status(DONE)).toBeVisible();
    expect(new Set(updateTwoStep.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(1);
  });

  it("whose answer goes with the connection may be saved, and the dialog says so with no look of a failure", async () => {
    const { client, updateTwoStep } = securityServer();
    updateTwoStep.mockImplementationOnce(() => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    });
    await showSecurity(client());
    await asks(EVERY_LOGIN);
    await verify();
    await expect.element(dialog().getByRole("status")).toHaveTextContent("Det är inte säkert att valet är sparat.");
    expect(dialog().getByRole("alert").elements()).toEqual([]);
  });

  it("offers no BankID in a session from a BankID login, and says why (V2's half)", async () => {
    await showSecurity(securityServer({ ...SESSION, method: "bankid" }).client());
    await asks(EVERY_LOGIN);
    await expect.element(password()).toHaveAccessibleDescription("Den här ändringen kräver ditt lösenord.");
    expect(dialog().element().textContent).not.toContain("BankID");
  });

  it("a wrong password shows on Lösenord, nothing changes, and the right one then sends the same change with its key (V1's half)", async () => {
    const { client, updateTwoStep } = securityServer();
    updateTwoStep.mockRejectedValueOnce(wrong());
    await showSecurity(client());
    await asks(EVERY_LOGIN);
    await verify("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    expect(notice(DONE).elements()).toEqual([]);
    await verify();
    await expect.element(notice(DONE)).toBeVisible();
    const [first, second] = updateTwoStep.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey);
    expect(second).toBe(first);
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["Avbryt", () => userEvent.click(cancel())],
    ["Esc", () => userEvent.keyboard("{Escape}")],
  ])("%s saves nothing, leaves the choice as the person made it, and gives the focus back to Spara", async (_, closes) => {
    const { client, updateTwoStep } = securityServer();
    await showSecurity(client());
    await asks(EVERY_LOGIN);
    await closes();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(save()).toHaveFocus();
    expect(chosen()).toEqual([EVERY_LOGIN]);
    expect(reason()).toBeUndefined();
    expect(updateTwoStep).not.toHaveBeenCalled();
  });

  it("gives the focus to Spara also where a pressed button got none, as in Safari and in Firefox on macOS", async () => {
    await showSecurity(securityServer().client());
    await userEvent.click(radio(EVERY_LOGIN));
    await expect.element(radio(EVERY_LOGIN)).toHaveFocus();
    (save().element() as HTMLElement).click();
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(save()).toHaveFocus();
  });

  it("is saved all the same when the dialog closed while it ran: the notice says so, and the card shows what is saved, whatever the person chose since", async () => {
    const { client, becomes, me } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ updateTwoStep: (_, options) => out.call(options) }));
    await asks(EVERY_LOGIN);
    await verify();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await userEvent.click(radio(NEW_DEVICE));
    expect(reason()).toBe(UNCHANGED);
    becomes({ ...me(), ...asEveryLogin });
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    expect(chosen()).toEqual([EVERY_LOGIN]);
    expect(reason()).toBe(UNCHANGED);
  });

  it("is told of in another section too, and shows on the next visit to Säkerhet", async () => {
    const { client, becomes, me } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ updateTwoStep: (_, options) => out.call(options) }));
    await asks(EVERY_LOGIN);
    await verify();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await page.getByRole("link", { name: "Om NortFox ID", exact: true }).click();
    await expect.element(page.getByRole("heading", { level: 2, name: "Om NortFox ID", exact: true })).toHaveFocus();
    becomes({ ...me(), ...asEveryLogin });
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
    await expect.element(group()).toBeVisible();
    await expect.poll(chosen).toEqual([EVERY_LOGIN]);
    expect(reason()).toBe(UNCHANGED);
  });
});

describe("a person who gives up on a choice whose answer is lost", () => {
  /** The server hears of the choice, and its answer is lost. It saves the choice, or not, and getMe waits until `tells` lets it answer. */
  function losesAnswer(saves: boolean, session: Session = SESSION) {
    const server = securityServer(session);
    server.updateTwoStep.mockImplementationOnce(() => {
      if (saves) {
        server.becomes({ ...server.me(), ...asEveryLogin });
      }
      return Promise.reject(dropped());
    });
    const reads: (() => void)[] = [];
    const holdsReads = () => {
      server.getMe.mockImplementation(() => new Promise((resolve) => {
        reads.push(() => {
          resolve(server.me());
        });
      }));
    };
    return {
      ...server,
      holdsReads,
      /** Answers the reads of getMe that wait, and those that come. */
      tells: () => {
        server.getMe.mockImplementation(() => Promise.resolve(server.me()));
        for (const read of reads.splice(0)) {
          read();
        }
      },
    };
  }
  const lost = () => page.getByRole("button", { name: t("outside.retry"), exact: true });
  const ways = [
    ["Avbryt", () => userEvent.click(cancel()), 1280, 800],
    ["Esc", () => userEvent.keyboard("{Escape}"), 1280, 800],
    ["Avbryt", () => userEvent.click(cancel()), 320, 640],
    ["Esc", () => userEvent.keyboard("{Escape}"), 320, 640],
  ] as const satisfies readonly (readonly [string, () => Promise<void>, number, number])[];

  it.each(ways)("with %s reads under Spara that it may be saved, and that it is as soon as getMe tells, and no tip says that nothing is changed", async (_, closes, width, height) => {
    await page.viewport(width, height);
    const server = losesAnswer(true);
    await showSecurity(server.client());
    await asks(EVERY_LOGIN);
    server.holdsReads();
    await verify();
    await expect.element(lost()).toBeVisible();
    await closes();
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(status(UNSURE)).toHaveAttribute("aria-live", "polite");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(save()).toHaveFocus();
    await expect.poll(() => inWindow(save().element(), RING)).toBe(true);
    expect(inWindow(status(UNSURE).element())).toBe(true);
    server.tells();
    await expect.element(status(DONE)).toBeVisible();
    expect(allStatuses()).toBe(DONE);
    expect(chosen()).toEqual([EVERY_LOGIN]);
    await expect.element(save()).toHaveFocus();
    await expect.poll(() => inWindow(save().element(), RING)).toBe(true);
    expect(inWindow(status(DONE).element())).toBe(true);
    // Its description says it still, for a screen reader.
    expect(reason()).toBe(UNCHANGED);
    await aWhile();
    expect(tip()).toBeUndefined();
    // It is over with the next choice, as after any saved one.
    await userEvent.click(radio(NEW_DEVICE));
    expect(allStatuses()).toBe("");
    await userEvent.click(radio(EVERY_LOGIN));
    expect(allStatuses()).toBe("");
  });

  it("that the server has not saved reads that it may be, until an answer tells: also once a second dialog is closed with nothing sent, but not while one is open or while the other choice shows", async () => {
    const server = losesAnswer(false);
    await showSecurity(server.client());
    await asks(EVERY_LOGIN);
    await verify();
    await expect.element(lost()).toBeVisible();
    await userEvent.click(cancel());
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await aWhile();
    expect(allStatuses()).toBe(UNSURE);
    // Spara sends it again.
    expect(reason()).toBeUndefined();
    await userEvent.click(save());
    await expect.element(password()).toHaveFocus();
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    await userEvent.keyboard("{Escape}");
    await expect.element(status(UNSURE)).toBeVisible();
    await userEvent.click(radio(NEW_DEVICE));
    expect(allStatuses()).toBe("");
    await userEvent.click(radio(EVERY_LOGIN));
    await expect.element(status(UNSURE)).toBeVisible();
    await userEvent.click(save());
    await verify();
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(allStatuses()).toBe(DONE);
    await userEvent.click(radio(NEW_DEVICE));
    await userEvent.click(radio(EVERY_LOGIN));
    expect(allStatuses()).toBe("");
  });

  it("and who makes the other choice before getMe tells that the lost one is saved can save that one, and reads that the lost one is saved once they go back to it", async () => {
    const server = losesAnswer(true);
    await showSecurity(server.client());
    await asks(EVERY_LOGIN);
    server.holdsReads();
    await verify();
    await expect.element(lost()).toBeVisible();
    await userEvent.click(cancel());
    await expect.element(dialog()).not.toBeInTheDocument();
    await userEvent.click(radio(NEW_DEVICE));
    server.tells();
    await expect.poll(reason).toBeUndefined();
    expect(allStatuses()).toBe("");
    expect(chosen()).toEqual([NEW_DEVICE]);
    await userEvent.click(radio(EVERY_LOGIN));
    await expect.element(status(DONE)).toBeVisible();
    expect(reason()).toBe(UNCHANGED);
    // What another tab saves since shows: the card has no choice of its own left.
    server.becomes({ ...server.me(), twoStep: "new_device_90_days" });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(chosen).toEqual([NEW_DEVICE]);
  });

  it("and who then saves the other choice reads nothing more of the lost one, also while another tab's news has emptied getMe's answer", async () => {
    const server = losesAnswer(true, SESSION_IN_COMPANY);
    await showSecurity(server.client());
    await asks(EVERY_LOGIN);
    server.holdsReads();
    await verify();
    await expect.element(lost()).toBeVisible();
    await userEvent.click(cancel());
    await expect.element(dialog()).not.toBeInTheDocument();
    await userEvent.click(radio(NEW_DEVICE));
    server.tells();
    await expect.poll(reason).toBeUndefined();
    await userEvent.click(save());
    await expect.element(password()).toHaveFocus();
    server.holdsReads();
    const reads = server.getMe.mock.calls.length;
    server.getSession.mockImplementation(() => Promise.resolve(SESSION_IN_B));
    anotherTabTells("company");
    await expect.poll(() => server.getMe.mock.calls.length).toBe(reads + 1);
    await verify();
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await userEvent.click(radio(EVERY_LOGIN));
    await aWhile();
    expect(allStatuses()).toBe("");
    expect(reason()).toBeUndefined();
  });

  it("while it still runs reads the same once it is lost, for the choice that was sent alone", async () => {
    const server = securityServer();
    const out = held<undefined>();
    await showSecurity(server.client({ updateTwoStep: (_, options) => out.call(options) }));
    await asks(EVERY_LOGIN);
    await verify();
    await expect.poll(() => out.keys).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(allStatuses()).toBe("");
    await userEvent.click(radio(NEW_DEVICE));
    out.answer().reject(dropped());
    await aWhile();
    expect(allStatuses()).toBe("");
    await userEvent.click(radio(EVERY_LOGIN));
    await expect.element(status(UNSURE)).toBeVisible();
    server.becomes({ ...server.me(), ...asEveryLogin });
    window.dispatchEvent(new Event("focus"));
    await expect.element(status(DONE)).toBeVisible();
  });

  it("by going to another section is told there, and the card shows what is saved on the next visit", async () => {
    const server = losesAnswer(true);
    await renderAppInHistory(server.client(), "/me/about");
    await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
    await asks(EVERY_LOGIN);
    await verify();
    await expect.element(lost()).toBeVisible();
    history.back();
    await expect.element(page.getByRole("heading", { level: 2, name: "Om NortFox ID", exact: true })).toBeVisible();
    await expect.element(notice(UNSURE)).toBeVisible();
    expect(allStatuses()).toBe(UNSURE);
    await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
    await expect.poll(chosen).toEqual([EVERY_LOGIN]);
    expect(allStatuses()).toBe("");
  });
});

describe("a person who has left Hantera NortFox ID while the choice is saved", () => {
  /** The choice is on its way as the person leaves. The server saves it, whatever becomes of the answer. */
  async function leaves() {
    const server = securityServer();
    const answer = deferred<undefined>();
    server.updateTwoStep.mockImplementationOnce(async () => {
      try {
        await answer.promise;
      } finally {
        server.becomes({ ...server.me(), ...asEveryLogin });
      }
    });
    await showSecurity(server.client(BESIDE_THE_PROFILE));
    await asks(EVERY_LOGIN);
    await verify();
    await expect.poll(() => server.updateTwoStep.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await leavesProfile();
    return answer;
  }

  it.each(["before", "after"] as const)("reads in the card that it is, once they are back: the answer comes %s that", async (order) => {
    const answer = await leaves();
    if (order === "before") {
      answer.resolve(undefined);
      await aWhile();
    }
    await comesBack();
    if (order === "after") {
      expect(allStatuses()).toBe("");
      answer.resolve(undefined);
    }
    await expect.element(status(DONE)).toBeVisible();
    expect(allStatuses()).toBe(DONE);
    await expect.poll(chosen).toEqual([EVERY_LOGIN]);
  });

  it("reads nothing of an answer that never came: the card shows what is saved", async () => {
    const answer = await leaves();
    answer.reject(dropped());
    await aWhile();
    await comesBack();
    await expect.poll(chosen).toEqual([EVERY_LOGIN]);
    expect(allStatuses()).toBe("");
  });
});

describe("the page after a saved choice (plan 2.5)", () => {
  it("shows it, with Spara unavailable, while getMe is read again and when that read fails", async () => {
    const { client, getMe } = securityServer();
    await showSecurity(client());
    await asks(EVERY_LOGIN);
    const again = deferred<Me>();
    getMe.mockImplementationOnce(() => again.promise);
    await verify();
    await expect.element(notice(DONE)).toBeVisible();
    expect(chosen()).toEqual([EVERY_LOGIN]);
    expect(reason()).toBe(UNCHANGED);
    again.reject(refusal(500, "internal-error", DETAIL));
    await expect.element(page.getByRole("alert").filter({ hasText: t("me.page.old") })).toBeVisible();
    expect(chosen()).toEqual([EVERY_LOGIN]);
    expect(reason()).toBe(UNCHANGED);
  });

  it("an answer of getMe that began before the change does not bring the old choice back", async () => {
    const { client, getMe, me } = securityServer();
    await showSecurity(client());
    await asks(EVERY_LOGIN);
    const before = me();
    const early = deferred<Me>();
    getMe.mockImplementationOnce(() => early.promise);
    const reads = getMe.mock.calls.length;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
    await verify();
    await expect.element(notice(DONE)).toBeVisible();
    early.resolve(before);
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(chosen()).toEqual([EVERY_LOGIN]);
    expect(reason()).toBe(UNCHANGED);
  });

  it("a choice that is saved while another tab's news has emptied getMe's answer shows at once, and the new company's cache then has it from the server", async () => {
    const mounted = vi.spyOn(QueryClient.prototype, "mount");
    let session: Session = SESSION_IN_COMPANY;
    const { client, getMe, me } = securityServer(SESSION_IN_COMPANY);
    await showSecurity(client({ getSession: () => Promise.resolve(session) }));
    await asks(EVERY_LOGIN);
    const early = deferred<Me>();
    const late = deferred<Me>();
    const reads = getMe.mock.calls.length;
    getMe.mockImplementationOnce(() => early.promise).mockImplementationOnce(() => late.promise);
    session = SESSION_IN_B;
    anotherTabTells("company");
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
    await verify();
    await expect.element(notice(DONE)).toBeVisible();
    expect(chosen()).toEqual([EVERY_LOGIN]);
    expect(reason()).toBe(UNCHANGED);
    // The read that began before the change is cut short, and what it then tells is not believed.
    early.resolve({ ...meIn(SESSION_IN_B, []), twoStep: "new_device_90_days" });
    await expect.poll(() => getMe.mock.calls.length).toBeGreaterThan(reads + 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(chosen()).toEqual([EVERY_LOGIN]);
    late.resolve({ ...meIn(SESSION_IN_B, []), twoStep: me().twoStep ?? "new_device_90_days" });
    const caches = () => mounted.mock.contexts.filter((one) => one instanceof QueryClient).map((one) => one.getQueryData<Me>(["me"]));
    await expect.poll(() => caches().at(-1)?.company?.name).toBe("Testbolaget My AB");
    expect(caches().at(-1)?.twoStep).toBe("every_login");
    expect(chosen()).toEqual([EVERY_LOGIN]);
  });

  it("a choice that another tab saves shows in an untouched card, and leaves the choice that the person has begun", async () => {
    const { client, becomes, me } = securityServer();
    await showSecurity(client());
    becomes({ ...me(), ...asEveryLogin });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(chosen).toEqual([EVERY_LOGIN]);
    expect(reason()).toBe(UNCHANGED);
    await userEvent.click(radio(NEW_DEVICE));
    window.dispatchEvent(new Event("focus"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(chosen()).toEqual([NEW_DEVICE]);
    expect(reason()).toBeUndefined();
  });

  it("a company chosen in another tab leaves the choice that the person has begun", async () => {
    let session: Session = SESSION_IN_COMPANY;
    const getSession: Operations["getSession"] = () => Promise.resolve(session);
    await showSecurity(securityServer().client({ getSession }));
    await userEvent.click(radio(EVERY_LOGIN));
    session = SESSION_IN_B;
    anotherTabTells("company");
    await expect.element(page.getByRole("link", { name: "Tillbaka till Testbolaget My AB", exact: true })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(chosen()).toEqual([EVERY_LOGIN]);
    expect(reason()).toBeUndefined();
  });
});
