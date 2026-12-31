// SPDX-License-Identifier: AGPL-3.0-only

// Data och integritet (issue #148, R1 to R7; docs/design/screens/profile.md,
// section 4): what the section says of the deletion of a NortFox ID, in both
// languages, and the place that it has under the operator's privacy notice
// while that is read, once it has come and when it could not be read; the
// one dialog, what closes it, and what goes to the server with the password
// and with a BankID order; what the page does once the NortFox ID is
// deleted, also when the answer is late or never came; and the refusals,
// with the company's name. The server is made up, and so are the people, the
// companies and the addresses. e2e/delete.spec.ts deletes a NortFox ID on a
// server that runs.

import type { OperatorLinks, Session } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { orderId } from "../../../test/bankid.ts";
import { ORDER_FAILED, choice, choosesBankId, notVerified, secondPressPassed, signs, startsOrder, verificationServer } from "../../../test/bankid-verification.ts";
import { seeCaches } from "../../../test/cached.ts";
import { DELETE, PRIVACY, UNSURE, asksToDelete, confirm, deleteDialog, deletes, deletionServer, hasMemberships, lastAdministrator, loginButton, newsToOtherTabs, opener, pressesOutside, said, showsDeletion } from "../../../test/deletion.ts";
import { ANOTHER_IN_COMPANY, BOTH_LINKS, COMPANY, COMPANY_B, SESSION, SESSION_IN_COMPANY, SIGNED_OUT, companiesPage, deferred, madeUpCompanies, refusal } from "../../../test/fake-client.ts";
import { heldByReact } from "../../../test/in-memory.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { holdOrderClock } from "../../../test/order-clock.ts";
import { PASSWORD, button, password } from "../../../test/personal-rows.ts";
import { drawn } from "../../../test/privacy-notice.ts";
import { ME_TEXTS, anotherTabTells } from "../../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../../test/render-app.tsx";
import { swedishTexts } from "../../../test/swedish-texts.ts";
import { signedInOnPage } from "../../api/call.ts";

const { t } = ME_TEXTS.sv;
const SECOND = 1_000;
const DETAIL = "Made-up detail of the server.";
const ERROR_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const BANKID: Session = { ...SESSION_IN_COMPANY, method: "bankid" };

/** The section's and the dialog's texts, as the issue writes them. */
const WORDS = {
  sv: {
    title: DELETE,
    password: "Lösenord",
    cancel: "Avbryt",
    page: [
      ["H3", DELETE],
      ["P", "Det är viktigt att förstå vad som försvinner och inte försvinner om du raderar ditt NortFox ID."],
      ["P", "Observera: När ditt NortFox ID raderats kan du inte ångra den handlingen."],
      ["P", "Följande tas bort:"],
      ["LI", "Dina personuppgifter i NortFox ID - personnummer, e-post, mobilnummer"],
      ["LI", "Dina inloggningsuppgifter"],
      ["LI", "Din kontohistorik"],
      ["LI", "Dina API-nycklar och programs åtkomst"],
      ["P", "Följande påverkas inte:"],
      ["LI", "Information i NortFox kring ditt företag (bokföring, register och så vidare)"],
      ["LI", "Ditt namn i historiken, eftersom det är du som har gjort de registreringarna"],
      ["LI", "Företagens behandlingshistorik, med dina inloggningar där, personnummer och IP-adress när de användes, och dina behörigheter"],
      [
        "P",
        "Detta innebär alltså att om du raderar ditt NortFox ID så kan du inte längre logga in i NortFox och hantera dina företag. Tänk på att ditt NortFox ID kan vara knutet till flera företag, så detta innebär inte att du tar bort kopplingen till ett specifikt företag, utan hela din inloggning till NortFox. Du kommer att få möjlighet att bekräfta raderingen innan ditt NortFox ID faktiskt raderas om du går vidare.",
      ],
      ["BUTTON", DELETE],
    ],
    dialog:
      "Ditt NortFox ID raderas direkt och går inte att återställa. Du lämnar alla företag och loggas ut. Företagens behandlingshistorik finns också kvar, med dina inloggningar där, personnummer och IP-adress när de användes, och dina behörigheter. Den sparas så länge bokföringslagen kräver det, och företaget ansvarar för den.",
  },
  en: {
    title: "Delete NortFox ID",
    password: "Password",
    cancel: "Cancel",
    page: [
      ["H3", "Delete NortFox ID"],
      ["P", "It is important to understand what disappears and what does not if you delete your NortFox ID."],
      ["P", "Note: Once your NortFox ID has been deleted, you cannot undo it."],
      ["P", "The following is removed:"],
      ["LI", "Your personal information in NortFox ID - personal identity number, email, mobile number"],
      ["LI", "Your sign-in details"],
      ["LI", "Your account history"],
      ["LI", "Your API keys and the access of programs"],
      ["P", "The following is not affected:"],
      ["LI", "Information in NortFox about your company (bookkeeping, registers and so on)"],
      ["LI", "Your name in the history, since it was you who made those entries"],
      ["LI", "The companies' processing history, with your sign-ins there, your personal identity number and IP address when they were used, and your permissions"],
      [
        "P",
        "This means that if you delete your NortFox ID, you can no longer sign in to NortFox and manage your companies. Keep in mind that your NortFox ID may be tied to several companies, so this does not mean that you remove the link to one particular company, but your whole sign-in to NortFox. You will be able to confirm the deletion before your NortFox ID is actually deleted if you go on.",
      ],
      ["BUTTON", "Delete NortFox ID"],
    ],
    dialog:
      "Your NortFox ID is deleted at once and cannot be restored. You leave all companies and are signed out. The companies' processing history also remains, with your sign-ins there, your personal identity number and IP address when they were used, and your permissions. It is kept for as long as the Swedish Bookkeeping Act requires, and the company is responsible for it.",
  },
} as const;

const NOTICE = "Integritetsmeddelande";
const READ_FAILED = "Servern svarade inte som väntat. Det gick inte att se om det finns ett integritetsmeddelande.";
const LAST = {
  named: (company: string) => `Du är den sista systemadministratören i ${company}. Utse en till innan du raderar ditt NortFox ID. Finns ingen annan att utse kan den som driver installationen hjälpa dig.`,
  unnamed: "Du är den sista systemadministratören i ett av dina företag. Utse en till innan du raderar ditt NortFox ID. Finns ingen annan att utse kan den som driver installationen hjälpa dig.",
};
const HAS_MEMBERSHIPS = "Ditt NortFox ID är kvar, eftersom du har blivit användare i ett företag under tiden. Försök igen.";

const serverFailed = () => refusal(500, "internal-error", DETAIL, { errorId: ERROR_ID });
const heading = (level: number, name: string) => page.getByRole("heading", { level, name, exact: true });
const content = () => document.querySelector("#content");
const loading = () => document.querySelector("#content [data-slot=loading]");
const retry = () => button(t("outside.retry"));
const readFailed = () => page.getByRole("alert").filter({ hasText: READ_FAILED });
const menuLink = (name: string) => page.getByRole("navigation", { name: "Avsnitt", exact: true }).getByRole("link", { name, exact: true });
/** The buttons that delete something, by their look. */
const destructive = () => [...document.querySelectorAll(".cn-button-variant-destructive")].map((one) => one.textContent);
const closed = () => expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
/** The page is the signed-in one still: the login page has not come, given time to. */
async function staysSignedIn() {
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(loginButton().elements()).toEqual([]);
  expect(opener()).not.toBeNull();
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await page.viewport(1280, 800);
  document.documentElement.lang = "sv";
});

describe("what the section and the dialog say (R4)", () => {
  it.each(["sv", "en"] as const)("the page, with its two lists, and the dialog show the issue's texts: in %s", async (language) => {
    const words = WORDS[language];
    const session: Session = { ...SESSION_IN_COMPANY, user: { ...SESSION_IN_COMPANY.user, language } };
    await renderApp(deletionServer(session).client(), "/me/privacy");
    await expect.element(heading(3, words.title)).toBeVisible();
    const parts = [...(content()?.querySelectorAll("h3, p, li, button") ?? [])];
    expect(parts.map((one) => [one.tagName, one.textContent])).toEqual(words.page);
    // Nothing more stands there, such as a hint of a notice that is not set.
    expect(content()?.textContent).toBe([language === "sv" ? PRIVACY : "Data and privacy", ...words.page.map(([, text]) => text)].join(""));
    // The warning and the words over each list are bold, and nothing else of the text is.
    const bold = parts.filter((one) => one.tagName === "P" && Number(getComputedStyle(one.firstElementChild ?? one).fontWeight) >= 600);
    expect(bold.map((one) => one.textContent)).toEqual([words.page[2][1], words.page[3][1], words.page[8][1]]);
    // Each list has the words over it as its name, and a mark at each of its lines.
    const lists = [...(content()?.querySelectorAll("ul") ?? [])];
    expect(lists.map((list) => list.children.length)).toEqual([4, 3]);
    await expect.element(page.getByRole("list", { name: words.page[3][1], exact: true })).toBeVisible();
    await expect.element(page.getByRole("list", { name: words.page[8][1], exact: true })).toBeVisible();
    expect(lists.map((list) => getComputedStyle(list).listStyleType)).toEqual(["disc", "disc"]);

    await userEvent.click(page.getByRole("button", { name: words.title, exact: true }));
    const dialog = page.getByRole("dialog", { name: words.title, exact: true });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog).toHaveAccessibleDescription(words.dialog);
    const field = page.getByLabelText(words.password, { exact: true });
    await expect.element(field).toHaveFocus();
    await expect.element(field).toHaveAttribute("autocomplete", "current-password");
    expect(dialog.getByRole("button").elements().slice(-2).map((one) => one.textContent)).toEqual([words.cancel, words.title]);
    if (language === "en") {
      expect(swedishTexts()).toEqual([]);
    }
  });

  it("the dialog has its own text in a session from a BankID login too, and offers the choice with its own button named", async () => {
    await showsDeletion(deletionServer(BANKID).client());
    await asksToDelete();
    await expect.element(deleteDialog()).toHaveAccessibleDescription(WORDS.sv.dialog);
    await choosesBankId();
    await expect.element(choice.chosen(DELETE)).toBeVisible();
    await expect.element(deleteDialog()).toHaveAccessibleDescription(WORDS.sv.dialog);
  });
});

describe("the notice and the deletion (R7)", () => {
  it("with a notice its block stands above the deletion", async () => {
    const server = deletionServer();
    server.getOperatorLinks.mockResolvedValue(BOTH_LINKS);
    await showsDeletion(server.client());
    expect([...(content()?.querySelectorAll("h3") ?? [])].map((one) => one.textContent)).toEqual([NOTICE, DELETE]);
    const link = page.getByRole("link", { name: "Läs hela integritetsmeddelandet öppnas i en ny flik", exact: true });
    await expect.element(link).toHaveAttribute("href", BOTH_LINKS.privacyNotice);
    expect(link.element().getBoundingClientRect().bottom).toBeLessThan(heading(3, DELETE).element().getBoundingClientRect().top);
  });

  it.each([
    ["a notice", { privacyNotice: BOTH_LINKS.privacyNotice }],
    ["none", { terms: BOTH_LINKS.terms }],
  ] as const)("while the answer is held the place under the heading waits, and Radera NortFox ID does not move once it shows: with %s", async (_which, links) => {
    const server = deletionServer();
    const answer = deferred<OperatorLinks>();
    server.getOperatorLinks.mockReturnValue(answer.promise);
    await renderApp(server.client(), "/me/privacy");
    await expect.element(heading(2, PRIVACY)).toBeVisible();
    await drawn();
    await expect.poll(loading).not.toBeNull();
    expect(content()?.querySelectorAll("[aria-busy=true]")).toHaveLength(1);
    expect(opener()).toBeNull();
    expect(page.getByRole("heading", { level: 3 }).elements()).toEqual([]);
    // Where the button stands in each frame that shows it, from the first.
    const places = new Set<number>();
    let watches = true;
    const watch = () => {
      const button = opener();
      if (button !== null) {
        places.add(button.getBoundingClientRect().top);
      }
      if (watches) {
        requestAnimationFrame(watch);
      }
    };
    watch();
    answer.resolve(links);
    await expect.poll(opener).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 500));
    watches = false;
    expect([...places]).toHaveLength(1);
    expect(loading()).toBeNull();
    expect(content()?.querySelector("[aria-busy=true]")).toBeNull();
  });

  it("a failed read shows the deletion under the short text, with Försök igen, and both stay while it tries again; an answer puts the block there", async () => {
    const server = deletionServer();
    server.getOperatorLinks.mockRejectedValue(serverFailed());
    await showsDeletion(server.client());
    await expect.element(readFailed()).toBeVisible();
    await expect.element(button("Kopiera fel-ID")).toBeVisible();
    const shown = opener();
    expect(readFailed().element().getBoundingClientRect().bottom).toBeLessThan(heading(3, DELETE).element().getBoundingClientRect().top);
    expect(loading()).toBeNull();
    // It fails once more, and then answers.
    await userEvent.click(retry());
    await expect.poll(() => server.getOperatorLinks.mock.calls.length).toBe(2);
    await expect.element(readFailed()).toBeVisible();
    const answer = deferred<OperatorLinks>();
    server.getOperatorLinks.mockReturnValue(answer.promise);
    await userEvent.click(retry());
    await expect.element(retry()).toHaveAttribute("aria-busy", "true");
    await expect.element(readFailed()).toBeVisible();
    expect(opener()).toBe(shown);
    answer.resolve(BOTH_LINKS);
    await expect.element(heading(3, NOTICE)).toBeVisible();
    await expect.element(readFailed()).not.toBeInTheDocument();
    // The button that had the focus has gone.
    await expect.element(heading(2, PRIVACY)).toHaveFocus();
    expect(opener()).toBe(shown);
  });

  it("the open dialog stays, with what was typed, when the answer comes after a failure", async () => {
    const server = deletionServer();
    server.getOperatorLinks.mockRejectedValue(serverFailed());
    await showsDeletion(server.client());
    const answer = deferred<OperatorLinks>();
    server.getOperatorLinks.mockReturnValue(answer.promise);
    await userEvent.click(retry());
    await asksToDelete();
    await userEvent.fill(password(), PASSWORD);
    answer.resolve(BOTH_LINKS);
    await expect.poll(() => content()?.textContent).toContain(NOTICE);
    await expect.element(password()).toHaveValue(PASSWORD);
    await expect.element(password()).toHaveFocus();
  });

  it("the deletion works after a failed read", async () => {
    const server = deletionServer();
    server.getOperatorLinks.mockRejectedValue(serverFailed());
    await showsDeletion(server.client());
    await asksToDelete();
    await deletes();
    await expect.element(loginButton()).toBeVisible();
  });

  it("a read that failed on another section is made again on the way here, and its failure from before says nothing: the place waits", async () => {
    const server = deletionServer();
    server.getOperatorLinks.mockRejectedValue(serverFailed());
    await renderApp(server.client(), "/me/about");
    await expect.element(heading(2, "Om NortFox ID")).toBeVisible();
    await expect.poll(() => server.getOperatorLinks.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const answer = deferred<OperatorLinks>();
    server.getOperatorLinks.mockReturnValue(answer.promise);
    let flashed = false;
    const seen = new MutationObserver(() => {
      flashed ||= opener() !== null || readFailed().elements().length > 0;
    });
    seen.observe(document.body, { childList: true, subtree: true });
    await userEvent.click(menuLink(PRIVACY));
    await expect.element(heading(2, PRIVACY)).toHaveFocus();
    await expect.poll(() => server.getOperatorLinks.mock.calls.length).toBe(2);
    await expect.poll(loading).not.toBeNull();
    seen.disconnect();
    expect(flashed).toBe(false);
    answer.resolve(BOTH_LINKS);
    await expect.poll(opener).not.toBeNull();
    await expect.element(heading(3, NOTICE)).toBeVisible();
  });

  it("one that fails here too then says so, with the deletion", async () => {
    const server = deletionServer();
    server.getOperatorLinks.mockRejectedValue(serverFailed());
    await renderApp(server.client(), "/me/about");
    await expect.poll(() => server.getOperatorLinks.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await userEvent.click(menuLink(PRIVACY));
    await expect.element(readFailed()).toBeVisible();
    expect(opener()).not.toBeNull();
    expect(server.getOperatorLinks).toHaveBeenCalledTimes(2);
  });

  it("offline the place says Kräver anslutning, with no deletion, and both parts come once the browser is online", async () => {
    const server = deletionServer();
    const first = deferred<OperatorLinks>();
    server.getOperatorLinks.mockReturnValue(first.promise);
    await renderApp(server.client(), "/me/privacy");
    await expect.poll(() => server.getOperatorLinks.mock.calls.length).toBe(1);
    goOffline();
    first.reject(dropped());
    await expect.poll(() => content()?.querySelector("[role=status]")?.textContent).toBe("Kräver anslutning");
    expect(opener()).toBeNull();
    expect(page.getByRole("alert").elements()).toEqual([]);
    server.getOperatorLinks.mockResolvedValue(BOTH_LINKS);
    goOnline();
    await expect.poll(opener).not.toBeNull();
    await expect.element(heading(3, NOTICE)).toBeVisible();
    expect(content()?.querySelector("[role=status]")).toBeNull();
  });
});

describe("the one dialog (R1 and R2)", () => {
  it("only its confirm button is destructive: the button on the page is an outline button, which opens it and sends nothing", async () => {
    const server = deletionServer();
    await showsDeletion(server.client());
    expect(destructive()).toEqual([]);
    expect(opener()?.classList).toContain("cn-button-variant-outline");
    await asksToDelete();
    expect(page.getByRole("dialog").elements()).toHaveLength(1);
    expect(destructive()).toEqual([DELETE]);
    await expect.element(confirm()).toHaveClass("cn-button-variant-destructive");
    expect(server.deleteMe).not.toHaveBeenCalled();
  });

  /** What closes the dialog and deletes nothing. */
  const CLOSES: readonly (readonly [string, () => Promise<void>])[] = [
    [
      "Avbryt",
      async () => {
        await userEvent.click(deleteDialog().getByRole("button", { name: "Avbryt", exact: true }));
      },
    ],
    [
      "Esc",
      async () => {
        await userEvent.keyboard("{Escape}");
      },
    ],
    [
      "a press outside",
      async () => {
        await pressesOutside();
      },
    ],
  ];

  it.each(CLOSES)("%s closes it, sends nothing, drops what was typed and gives the focus back to the button", async (_which, closes) => {
    const server = deletionServer();
    await showsDeletion(server.client());
    await asksToDelete();
    await userEvent.fill(password(), PASSWORD);
    await secondPressPassed();
    await closes();
    await closed();
    await expect.poll(() => document.activeElement).toBe(opener());
    expect(heldByReact(PASSWORD)).toEqual([]);
    await expectNowhere(PASSWORD);
    expect(server.deleteMe).not.toHaveBeenCalled();
    // It opens again, empty.
    await asksToDelete();
    await expect.element(password()).toHaveValue("");
  });

  it("the second half of a double-click on the button on the page, which falls outside the dialog, does not close it", async () => {
    await showsDeletion(deletionServer().client());
    await userEvent.dblClick(page.elementLocator(opener() ?? document.body));
    await expect.element(password()).toHaveFocus();
    // It has had the time that it takes to close.
    await new Promise((resolve) => setTimeout(resolve, 400));
    await expect.element(deleteDialog()).toBeVisible();
    await expect.element(password()).toHaveFocus();
  });

  it("an empty password sends nothing, and a wrong one shows on its field and goes with the same key", async () => {
    const server = deletionServer();
    await showsDeletion(server.client());
    await asksToDelete();
    await userEvent.click(confirm());
    await expect.element(password()).toHaveAccessibleDescription("Ange ditt lösenord.");
    expect(server.deleteMe).not.toHaveBeenCalled();
    server.deleteMe.mockRejectedValueOnce(notVerified("/verification"));
    await deletes("made-up-wrong-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await expect.element(password()).toHaveFocus();
    await staysSignedIn();
    await deletes();
    await expect.element(loginButton()).toBeVisible();
    expect(server.bodies()).toEqual([
      { confirmation: true, verification: { password: "made-up-wrong-password" } },
      { confirmation: true, verification: { password: PASSWORD } },
    ]);
    expect(new Set(server.keys()).size).toBe(1);
  });

  it.each([
    [429, "too-many-attempts", "För många försök. Vänta en stund och försök igen."],
    [503, "server-busy", "Servern är upptagen just nu. Vänta en stund och försök igen."],
  ] as const)("a %i %s shows its own text in the warning look, and reads nothing", async (status, code, text) => {
    const server = deletionServer();
    await showsDeletion(server.client());
    await asksToDelete();
    server.deleteMe.mockRejectedValueOnce(refusal(status, code, DETAIL, {}, 7));
    await deletes();
    await expect.element(said()).toHaveTextContent(text);
    await expect.element(said()).toHaveAttribute("data-look", "warning");
    expect(server.getMe).not.toHaveBeenCalled();
    expect(server.listCompanies).not.toHaveBeenCalled();
    expect(server.getSession).toHaveBeenCalledTimes(1);
  });

  it("offline, the button on the page and the one in the dialog say Kräver anslutning (X3)", async () => {
    await showsDeletion(deletionServer().client());
    goOffline();
    const onPage = page.elementLocator(opener() ?? document.body);
    await expect.element(onPage).toHaveAttribute("aria-disabled", "true");
    await expect.element(onPage).toHaveAccessibleDescription("Kräver anslutning");
    await userEvent.click(onPage, { force: true });
    await closed();
    goOnline();
    await asksToDelete();
    goOffline();
    await expect.element(confirm()).toHaveAccessibleDescription("Kräver anslutning");
  });
});

describe("a NortFox ID that is deleted", () => {
  it("shows the login page with no notice, drops the cache, tells the other tabs, and leaves the password nowhere", async () => {
    const heard = newsToOtherTabs();
    const caches = seeCaches();
    const server = deletionServer();
    const app = await showsDeletion(server.client(), renderAppInHistory);
    await asksToDelete();
    await deletes();
    await expect.element(loginButton()).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(page.getByRole("status").elements().map((one) => one.textContent).join("")).toBe("");
    expect(page.getByRole("alert").elements()).toEqual([]);
    await expect.poll(() => heard).toEqual(["signed-out"]);
    expect(server.bodies()).toEqual([{ confirmation: true, verification: { password: PASSWORD } }]);
    expect(document.body.textContent).not.toContain("Elin");
    expect(heldByReact(PASSWORD)).toEqual([]);
    await expectNowhere(PASSWORD);
    await caches.expectNotCached(PASSWORD);
    // Nothing of the person is read again.
    expect(server.getSession).toHaveBeenCalledTimes(1);
    expect(server.getMe).not.toHaveBeenCalled();
  });

  it.each<readonly [string, (app: Awaited<ReturnType<typeof showsDeletion>>) => Promise<void>]>([
    [
      "Avbryt",
      async () => {
        await userEvent.click(deleteDialog().getByRole("button", { name: "Avbryt", exact: true }));
        await closed();
      },
    ],
    [
      "a press outside",
      async () => {
        await secondPressPassed();
        await pressesOutside();
        await closed();
      },
    ],
    [
      "a visit to another section",
      async () => {
        await userEvent.keyboard("{Escape}");
        await closed();
        await userEvent.click(menuLink("Om NortFox ID"));
        await expect.element(heading(2, "Om NortFox ID")).toBeVisible();
      },
    ],
  ])("after %s while it runs, too: the login page comes with the late answer", async (_which, leaves) => {
    const heard = newsToOtherTabs();
    const server = deletionServer();
    const app = await showsDeletion(server.client());
    const answer = deferred<undefined>();
    server.deleteMe.mockReturnValue(answer.promise);
    await asksToDelete();
    await deletes();
    await expect.element(confirm()).toHaveAttribute("aria-busy", "true");
    await leaves(app);
    expect(loginButton().elements()).toEqual([]);
    server.ends();
    answer.resolve(undefined);
    await expect.element(loginButton()).toBeVisible();
    await expect.poll(() => heard).toEqual(["signed-out"]);
  });

  it.each(["by another tab, in the meantime", "by a try whose answer got lost"])("%s: the 401 of a try shows the login page, and tells the other tabs", async (how) => {
    const heard = newsToOtherTabs();
    const server = deletionServer();
    await showsDeletion(server.client());
    await asksToDelete();
    if (how === "by a try whose answer got lost") {
      server.deleteMe.mockRejectedValueOnce(serverFailed());
      await deletes();
      await expect.element(retry()).toBeVisible();
      server.ends();
      await userEvent.click(retry());
      expect(new Set(server.keys()).size).toBe(1);
    } else {
      server.ends();
      await deletes();
    }
    await expect.element(loginButton()).toBeVisible();
    // Twice after a lost answer, whose dialog has the session read as it goes.
    await expect.poll(() => [...new Set(heard)]).toEqual(["signed-out"]);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it.each<readonly [string, (answer: ReturnType<typeof deferred<undefined>>) => void]>([
    [
      "a late 204",
      (answer) => {
        answer.resolve(undefined);
      },
    ],
    [
      "a late 401",
      (answer) => {
        answer.reject(SIGNED_OUT());
      },
    ],
  ])("%s leaves a person who has signed in since on this tab's own pages, and tells no tab", async (_which, ends) => {
    const heard = newsToOtherTabs();
    const server = deletionServer();
    await showsDeletion(server.client());
    const answer = deferred<undefined>();
    server.deleteMe.mockReturnValue(answer.promise);
    await asksToDelete();
    await deletes();
    await expect.poll(() => server.deleteMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await closed();
    signedInOnPage();
    ends(answer);
    await staysSignedIn();
    expect(heard).toEqual([]);
  });

  it("a late 204 leaves another person, who has signed in in another tab since", async () => {
    const heard = newsToOtherTabs();
    const server = deletionServer();
    await showsDeletion(server.client());
    const answer = deferred<undefined>();
    server.deleteMe.mockReturnValue(answer.promise);
    await asksToDelete();
    await deletes();
    await expect.poll(() => server.deleteMe.mock.calls.length).toBe(1);
    server.getSession.mockResolvedValue(ANOTHER_IN_COMPANY);
    anotherTabTells("signed-in");
    await expect.element(page.getByText("Välkommen Måns", { exact: true })).toBeVisible();
    await expect.poll(opener).not.toBeNull();
    answer.resolve(undefined);
    await staysSignedIn();
    expect(heard).not.toContain("signed-out");
  });
});

describe("a deletion that got no answer", () => {
  it("says that it is not certain, and Försök igen sends the same key", async () => {
    const server = deletionServer();
    await showsDeletion(server.client());
    await asksToDelete();
    server.deleteMe.mockRejectedValueOnce(serverFailed());
    await deletes();
    await expect.element(said().getByText(`Servern svarade inte som väntat. ${UNSURE}`, { exact: true })).toBeVisible();
    await expect.element(button("Kopiera fel-ID")).toBeVisible();
    await userEvent.click(retry());
    await expect.element(loginButton()).toBeVisible();
    expect(new Set(server.keys()).size).toBe(1);
  });

  it("says so also when the connection has gone with the answer, for as long as it is so", async () => {
    const server = deletionServer();
    await showsDeletion(server.client());
    await asksToDelete();
    const answer = deferred<undefined>();
    server.deleteMe.mockReturnValueOnce(answer.promise);
    await deletes();
    goOffline();
    answer.reject(dropped());
    await expect.poll(choice.said).toBe(UNSURE);
    await expect.element(said()).not.toBeInTheDocument();
    goOnline();
    server.deleteMe.mockRejectedValueOnce(notVerified("/verification"));
    await deletes();
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    // The server's own refusal of the same key tells that nothing was deleted.
    expect(choice.said()).toBe("");
  });

  it("and that the person closes: the session is read, and when it has ended the login page shows and the other tabs hear of it", async () => {
    const heard = newsToOtherTabs();
    const server = deletionServer();
    await showsDeletion(server.client());
    await asksToDelete();
    server.deleteMe.mockRejectedValueOnce(serverFailed());
    await deletes();
    await expect.element(retry()).toBeVisible();
    server.ends();
    await userEvent.keyboard("{Escape}");
    await expect.element(loginButton()).toBeVisible();
    await expect.poll(() => heard).toEqual(["signed-out"]);
  });

  it("and that the person closes: the page stays when the session lives", async () => {
    const server = deletionServer();
    await showsDeletion(server.client());
    await asksToDelete();
    server.deleteMe.mockRejectedValueOnce(serverFailed());
    await deletes();
    await expect.element(retry()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await closed();
    await expect.poll(() => server.getSession.mock.calls.length).toBeGreaterThan(1);
    await staysSignedIn();
  });
});

describe("with BankID (R3)", () => {
  /** Shows the section in a session from a BankID login, with its dialog open, over a server whose orders the test answers. */
  async function asksWithBankId() {
    const clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
    const order = verificationServer();
    const server = deletionServer(BANKID);
    await showsDeletion(server.client(order.operations));
    await asksToDelete();
    return { ...server, order, clock };
  }

  it("no order and no deleteMe go before the destructive button, and then deleteMe goes with the order's id only once it is complete", async () => {
    const { order, clock, bodies, deleteMe } = await asksWithBankId();
    await choosesBankId();
    await clock.pass(3 * SECOND);
    expect(order.calls).toEqual([]);
    expect(deleteMe).not.toHaveBeenCalled();
    await userEvent.click(confirm());
    await expect.element(choice.code()).toBeVisible();
    expect(order.starts.map(({ body }) => body)).toEqual([{ operation: "deleteMe", change: { confirmation: true }, kind: "other-device" }]);
    await clock.pass(2 * SECOND);
    expect(deleteMe).not.toHaveBeenCalled();
    signs(order);
    await clock.pass(SECOND);
    await expect.element(loginButton()).toBeVisible();
    expect(bodies()).toEqual([{ confirmation: true, verification: { bankIdOrderId: orderId(1) } }]);
    await expectNowhere(orderId(1));
    expect(heldByReact(orderId(1))).toEqual([]);
  });

  it.each<readonly [string, () => Promise<void>]>([
    [
      "Avbryt",
      async () => {
        await userEvent.click(deleteDialog().getByRole("button", { name: "Avbryt", exact: true }));
      },
    ],
    [
      "Esc",
      async () => {
        await userEvent.keyboard("{Escape}");
      },
    ],
    [
      "a press outside",
      async () => {
        await secondPressPassed();
        await pressesOutside();
      },
    ],
    [
      "a page that the browser leaves",
      () => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        return Promise.resolve();
      },
    ],
  ])("%s during an order closes the dialog, stops the asking and sends no deleteMe, also when the order is then complete", async (_which, leaves) => {
    const { order, clock, deleteMe } = await asksWithBankId();
    const collect = deferred<{ readonly status: "complete" }>();
    order.collect = () => collect.promise;
    await startsOrder(DELETE);
    await clock.pass(SECOND);
    expect(order.calls).toEqual(["start 1", "collect 1"]);
    await leaves();
    await closed();
    await expect.poll(() => document.activeElement).toBe(opener());
    collect.resolve({ status: "complete" });
    await clock.pass(5 * SECOND);
    expect(order.calls).toEqual(["start 1", "collect 1"]);
    expect(deleteMe).not.toHaveBeenCalled();
    await staysSignedIn();
  });

  it("an order that failed shows the one text, and the password then deletes", async () => {
    const { order, clock, bodies } = await asksWithBankId();
    order.collect = () => Promise.resolve({ status: "failed", hintCode: "userCancel" });
    await startsOrder(DELETE);
    await clock.pass(SECOND);
    await expect.element(said()).toHaveTextContent(ORDER_FAILED);
    await secondPressPassed();
    await userEvent.click(choice.password());
    await deletes();
    await expect.element(loginButton()).toBeVisible();
    expect(bodies()).toEqual([{ confirmation: true, verification: { password: PASSWORD } }]);
  });

  it("a refusal for the last system administrator leaves the choice, and the primary then starts a new order with the change's same key", async () => {
    const { order, clock, deleteMe, keys } = await asksWithBankId();
    deleteMe.mockRejectedValueOnce(lastAdministrator(COMPANY.id));
    await startsOrder(DELETE);
    signs(order);
    await clock.pass(SECOND);
    await expect.element(said()).toHaveTextContent(LAST.named(COMPANY.name));
    await expect.element(choice.chosen(DELETE)).toBeVisible();
    await userEvent.click(confirm());
    await expect.poll(() => order.starts.length).toBe(2);
    await clock.pass(SECOND);
    await expect.element(loginButton()).toBeVisible();
    expect(new Set(keys()).size).toBe(1);
  });
});

describe("the refusals that companies bring (R5)", () => {
  /** Asks to delete, with this refusal as the answer. */
  async function refuses(server: ReturnType<typeof deletionServer>, answer: Error) {
    server.deleteMe.mockRejectedValueOnce(answer);
    await asksToDelete();
    await deletes();
  }

  it.each([
    ["last-system-administrator", () => lastAdministrator(COMPANY.id), LAST.named(COMPANY.name), "not-allowed"],
    ["identity-has-memberships", hasMemberships, HAS_MEMBERSHIPS, "refusal"],
  ] as const)("a race's %s shows its text, with the focus on it, and getMe, listCompanies and the session are read again", async (_code, answer, text, look) => {
    const server = deletionServer();
    await showsDeletion(server.client());
    expect(server.getMe).not.toHaveBeenCalled();
    expect(server.listCompanies).not.toHaveBeenCalled();
    await refuses(server, answer());
    await expect.element(said()).toHaveTextContent(text);
    expect(said().element().textContent).toBe(text);
    await expect.element(said()).toHaveAttribute("data-look", look);
    expect(said().element().parentElement?.contains(document.activeElement)).toBe(true);
    await expect.poll(() => [server.getMe, server.listCompanies, server.getSession].map(({ mock }) => mock.calls.length)).toEqual([1, 1, 2]);
    await staysSignedIn();
    // The next try is the same change.
    await deletes();
    await expect.element(loginButton()).toBeVisible();
    expect(new Set(server.keys()).size).toBe(1);
  });

  it.each([
    ["last-system-administrator", () => lastAdministrator(COMPANY.id)],
    ["identity-has-memberships", hasMemberships],
  ] as const)("a 401 after %s, whose race ended the session with the company that was left, shows the login page and tells the other tabs", async (_code, answer) => {
    const heard = newsToOtherTabs();
    const server = deletionServer();
    await showsDeletion(server.client());
    server.deleteMe.mockImplementationOnce(() => {
      server.ends();
      return Promise.reject(answer());
    });
    await asksToDelete();
    await deletes();
    await expect.element(loginButton()).toBeVisible();
    await expect.poll(() => heard).toEqual(["signed-out"]);
  });

  it("the company's name is found on a later page, and the dialog is busy until it is, with the text said once", async () => {
    const server = deletionServer();
    const [first, second] = [madeUpCompanies(2), madeUpCompanies(1, 9)];
    const wanted = second[0];
    await showsDeletion(server.client());
    const later = deferred<ReturnType<typeof companiesPage>>();
    server.listCompanies.mockImplementation(({ cursor } = {}) => (cursor === undefined ? Promise.resolve(companiesPage(first, 3, "2")) : later.promise));
    await refuses(server, lastAdministrator(wanted?.id ?? ""));
    await expect.poll(() => server.listCompanies.mock.calls.length).toBe(2);
    await expect.element(confirm()).toHaveAttribute("aria-busy", "true");
    expect(said().elements()).toEqual([]);
    later.resolve(companiesPage(second, 3));
    await expect.element(said()).toHaveTextContent(LAST.named(wanted?.name ?? ""));
    await expect.element(confirm()).not.toHaveAttribute("aria-busy", "true");
    expect(server.listCompanies.mock.calls.map(([input]) => input)).toEqual([{ limit: 500 }, { limit: 500, cursor: "2" }]);
  });

  it("a name with a character that turns the text round stands isolated", async () => {
    const server = deletionServer();
    const name = "Testbolaget \u202EBA 1 oahK";
    server.listCompanies.mockResolvedValue(companiesPage([{ ...COMPANY, name }]));
    await showsDeletion(server.client());
    await refuses(server, lastAdministrator(COMPANY.id));
    await expect.poll(() => said().element().querySelector("bdi")?.textContent).toBe(name);
    expect(said().element().textContent).toBe(LAST.named(name));
  });

  it.each<readonly [string, (server: ReturnType<typeof deletionServer>) => void]>([
    ["no company of the list matches", ({ listCompanies }) => listCompanies.mockResolvedValue(companiesPage(madeUpCompanies(2)))],
    ["the list cannot be read", ({ listCompanies }) => listCompanies.mockRejectedValue(serverFailed())],
  ])("when %s, the text names no company", async (_when, answers) => {
    const server = deletionServer();
    await showsDeletion(server.client());
    answers(server);
    await refuses(server, lastAdministrator(COMPANY.id));
    await expect.element(said()).toHaveTextContent(LAST.unnamed);
    await expect.element(said()).toHaveAttribute("data-look", "not-allowed");
  });

  it("a refusal that names no company asks for none", async () => {
    const server = deletionServer();
    await showsDeletion(server.client());
    await refuses(server, refusal(422, "last-system-administrator", DETAIL));
    await expect.element(said()).toHaveTextContent(LAST.unnamed);
    expect(server.listCompanies.mock.calls.map(([input]) => input)).toEqual([{ limit: 500 }]);
  });

  it("a refusal that names no company says nothing of the one that the last refusal named", async () => {
    const server = deletionServer();
    await showsDeletion(server.client());
    await refuses(server, lastAdministrator(COMPANY.id));
    await expect.element(said()).toHaveTextContent(LAST.named(COMPANY.name));
    server.deleteMe.mockRejectedValueOnce(refusal(422, "last-system-administrator", DETAIL));
    await deletes();
    await expect.element(said()).toHaveTextContent(LAST.unnamed);
  });

  /** A list whose answer never comes, and which its call gives up. */
  function neverAnswers({ listCompanies }: ReturnType<typeof deletionServer>) {
    const given: AbortSignal[] = [];
    listCompanies.mockImplementation(
      (_input, { signal } = {}) =>
        new Promise((_resolve, reject) => {
          if (signal !== undefined) {
            given.push(signal);
            signal.addEventListener("abort", () => {
              reject(new DOMException("The call gave up.", "AbortError"));
            });
          }
        }),
    );
    return given;
  }

  it("a list that is slow holds the text back for five seconds at most", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      const server = deletionServer();
      const given = neverAnswers(server);
      await showsDeletion(server.client());
      await refuses(server, lastAdministrator(COMPANY.id));
      await expect.poll(() => given.length).toBe(1);
      expect(said().elements()).toEqual([]);
      vi.advanceTimersByTime(3000);
      expect(given[0]?.aborted).toBe(false);
      // Asked at once: each wait of the test moves the clock on, to the 30 seconds of the call itself in the end.
      vi.advanceTimersByTime(2000);
      expect(given[0]?.aborted).toBe(true);
      await expect.element(said()).toHaveTextContent(LAST.unnamed);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closing the dialog while the name is read gives up the read, and says nothing", async () => {
    const server = deletionServer();
    const given = neverAnswers(server);
    await showsDeletion(server.client());
    await refuses(server, lastAdministrator(COMPANY.id));
    await expect.poll(() => given.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await closed();
    await expect.poll(() => given[0]?.aborted).toBe(true);
    await staysSignedIn();
    // The next dialog says nothing of it either.
    await asksToDelete();
    expect(said().elements()).toEqual([]);
    expect(choice.said()).toBe("");
  });

  it("a refusal that comes once the dialog has closed says nothing and looks for no name, but the page reads all the same what it has left", async () => {
    const server = deletionServer();
    // The company that the refusal names is on neither page of the list.
    server.listCompanies.mockImplementation(({ cursor } = {}) => Promise.resolve(cursor === undefined ? companiesPage(madeUpCompanies(2), 3, "2") : companiesPage(madeUpCompanies(1, 9), 3)));
    await showsDeletion(server.client());
    const answer = deferred<undefined>();
    server.deleteMe.mockReturnValueOnce(answer.promise);
    await asksToDelete();
    await deletes();
    await expect.poll(() => server.deleteMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await closed();
    answer.reject(lastAdministrator(COMPANY.id));
    const calls = () => [server.getMe, server.listCompanies, server.getSession].map(({ mock }) => mock.calls.length);
    await expect.poll(calls).toEqual([1, 1, 2]);
    await staysSignedIn();
    expect(calls()).toEqual([1, 1, 2]);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("one that comes when the person is at the company picker reads its list again: the companies before the one that it names are left", async () => {
    const server = deletionServer(SESSION);
    await showsDeletion(server.client({ listRecentCompanies: () => Promise.resolve({ companies: [] }) }));
    const answer = deferred<undefined>();
    server.deleteMe.mockReturnValueOnce(answer.promise);
    await asksToDelete();
    await deletes();
    await expect.poll(() => server.deleteMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await closed();
    await userEvent.click(page.getByRole("link", { name: "Tillbaka till Välj företag", exact: true }));
    await expect.element(page.getByText(COMPANY_B.name, { exact: true })).toBeVisible();
    server.listCompanies.mockResolvedValue(companiesPage([COMPANY]));
    answer.reject(lastAdministrator(COMPANY.id));
    await expect.element(page.getByText(COMPANY_B.name, { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText(COMPANY.name, { exact: true })).toBeVisible();
  });

  it("a read of getMe that fails after a refusal says nothing here, where nothing of it shows", async () => {
    const server = deletionServer();
    await showsDeletion(server.client());
    server.getMe.mockRejectedValue(serverFailed());
    await refuses(server, hasMemberships());
    await expect.element(said()).toHaveTextContent(HAS_MEMBERSHIPS);
    await expect.poll(() => server.getMe.mock.calls.length).toBe(1);
    await staysSignedIn();
    expect(page.getByRole("dialog").getByRole("alert").elements()).toHaveLength(1);
  });
});
