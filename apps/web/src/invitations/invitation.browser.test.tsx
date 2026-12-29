// SPDX-License-Identifier: AGPL-3.0-only

// The invitation page, /invitations/<token> (issue #13, W3; plan 2.17;
// docs/design/screens/login.md, section 7). The page reads the invitation
// and shows its facts, who is signed in when a session is live, and the two
// ways to join. "Skapa ett nytt NortFox ID" makes the identity and shows its
// TOTP secret once, as a QR code that the page draws as one SVG path and as
// text, then "Logga in" leads to the login page. "Koppla ihop med
// befintligt NortFox ID" signs the person in on the page, also with another
// person's session live, accepts with that sign-in, and the picker then
// says that the person is now in the company. A link that does not work
// gets one text. The last line of an invitation that shows is the link to
// the operator's privacy notice, when one is set (issue #245). The token,
// the URI and the key are kept nowhere. The people, the company and the
// token are made up.

import type { Invitation, InvitationAcceptance, LoginMethods, Operations, OperatorLinks, Profile, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { encode } from "uqr";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANOTHER_IN_COMPANY, BOTH_LINKS, COMPANY, COMPANY_B, MY_APPEARANCE, NO_LINKS, SESSION, SIGNED_OUT, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { held as heldWrite } from "../../test/held.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { NO_ANSWER, drawn, expectLastLine, linksOut, noAnswerFirst, placesAbove } from "../../test/privacy-notice.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { swedishTexts } from "../../test/swedish-texts.ts";
import { isNews } from "../../test/tab-news.ts";
import { textsToTranslate } from "../../test/translation.ts";
import { openUserMenu } from "../../test/user-menu.ts";
import { CallFailed } from "../api/call.ts";
import { SKELETON_AFTER_MS } from "../app/loading.tsx";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { qrPath } from "../shared/qr-code.tsx";

const { t } = translator("sv", sv);

const TOKEN = "nfi_MadeUpInvitationTokenOfTheInvitationTest_01";
const CHALLENGE = "nfc_made-up-challenge-of-the-invitation-test-0001";
const address = `/invitations/${TOKEN}`;
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
/** The key as the page shows it, in groups of four. */
const GROUPED = "JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP";
const URI = `otpauth://totp/NortFox:nora.vik%40example.org?secret=${SECRET}&issuer=NortFox`;
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const INVITATION: Invitation = {
  name: "Nora Vik",
  firstName: "Nora",
  lastName: "Vik",
  email: "nora.vik@example.org",
  expiresAt: "2026-12-30T10:00:00.000Z",
  companyName: COMPANY.name,
  inviterName: "Elsa Lind",
};

/** The person the invitation goes to, once signed in. */
const NORA: Session = {
  user: { id: "5d7f9b1c-3e5a-4c7e-9f1b-2d4f6a8c0e2b", number: 9, name: "Nora Vik", firstName: "Nora", lastName: "Vik", email: "nora.vik@example.org", language: "sv" },
  method: "password-email",
  idleTimeout: 120,
};

/** acceptInvitation's answer: the new identity's TOTP secret, or none for an identity that signed in. */
const accepted = (uri?: string): InvitationAcceptance => ({
  user: NORA.user,
  membership: { id: "7c9e1a3b-5d7f-4b9d-8e0a-2c4e6a8b0d1f", companyId: COMPANY.id, userId: NORA.user.id, status: "active", idleTimeout: 120, workEmail: "nora.vik@example.org", roles: [], programs: [], programsAdministered: [] },
  ...(uri === undefined ? {} : { totpEnrolment: { otpauthUri: uri } }),
});

/** A first and a last name of 100 characters each, in one word: the longest that the fields take. */
const LONG_FIRST_NAME = "Alexandrina".padEnd(100, "a");
const LONG_LAST_NAME = "Fjällströmsson".padEnd(100, "n");

afterEach(async () => {
  vi.restoreAllMocks();
  // A test that took the browser offline gives it back: TanStack Query pauses its reads until it hears "online".
  window.dispatchEvent(new Event("online"));
  await page.viewport(414, 896);
});

/** A browser with the session given, or none, and the operations of the page and the picker after it. */
function invitationClient(options: { readonly session?: Session | undefined } & Partial<Operations> = {}) {
  const { session, ...rest } = options;
  const browser: { session: Session | undefined; accepter: Session | undefined } = { session, accepter: undefined };
  const calls: string[] = [];
  const seen = <T,>(name: string, answer: () => Promise<T>) => {
    calls.push(name);
    return answer();
  };
  const client = fakeClient({
    getSession: () => seen("getSession", () => (browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session))),
    getInvitation: () => seen("getInvitation", () => Promise.resolve(INVITATION)),
    getOperatorLinks: () => seen("getOperatorLinks", () => Promise.resolve(NO_LINKS)),
    acceptInvitation: (input) =>
      seen("acceptInvitation", () => {
        if (input.newIdentity !== undefined) {
          return Promise.resolve(accepted(URI));
        }
        browser.accepter = browser.session;
        return Promise.resolve(accepted());
      }),
    loginWithPassword: () =>
      seen("loginWithPassword", () => {
        browser.session = NORA;
        return Promise.resolve({ outcome: "signed-in" as const });
      }),
    logout: () =>
      seen("logout", () => {
        browser.session = undefined;
        return Promise.resolve();
      }),
    getLoginMethods: () => seen("getLoginMethods", () => Promise.resolve({ bankId: true, oidcProviders: [], logos: [] } satisfies LoginMethods)),
    listCompanies: () => seen("listCompanies", () => Promise.resolve(companiesPage([COMPANY]))),
    listRecentCompanies: () => seen("listRecentCompanies", () => Promise.resolve({ companies: [] })),
    ...rest,
  });
  return { client, calls, browser };
}

const heading = () => page.getByRole("heading", { level: 1, name: t("invitation.title", { company: INVITATION.companyName }) });
const newWay = () => page.getByRole("radio", { name: t("invitation.new-identity") });
const existingWay = () => page.getByRole("radio", { name: t("invitation.existing-identity") });
const firstNameField = () => page.getByLabelText(t("invitation.first-name"));
const lastNameField = () => page.getByLabelText(t("invitation.last-name"));
const passwordField = () => page.getByLabelText(t("invitation.password"), { exact: true });
const createButton = () => page.getByRole("button", { name: t("invitation.create") });
const signInButton = () => page.getByRole("button", { name: t("login.submit") });
const linkGone = () => page.getByText(t("invitation.link-invalid"));
const joined = () => page.getByRole("status").getByText(t("invitation.joined", { company: INVITATION.companyName }));

async function createIdentity(password = "noras nya lösenord i testet"): Promise<void> {
  await newWay().click();
  await passwordField().fill(password);
  await createButton().click();
}

async function signInHere(): Promise<void> {
  await page.getByLabelText(t("login.identifier")).fill("nora.vik@example.org");
  await page.getByLabelText(t("login.password"), { exact: true }).fill("noras lösenord i testet");
  await signInButton().click();
}

/**
 * A logout as the server keeps it (idempotency.ts): each person's key once.
 * A repeat of the key gives the first answer and ends no session. The first
 * call ends the session, and its answer is lost on the way.
 */
function logoutWhoseFirstAnswerIsLost(browser: () => { session: Session | undefined }) {
  const kept = new Set<string>();
  return vi.fn<Operations["logout"]>((options) => {
    const session = browser().session;
    if (session === undefined) {
      return Promise.reject(SIGNED_OUT());
    }
    const key = `${session.user.id} ${options.idempotencyKey}`;
    if (kept.has(key)) {
      return Promise.resolve();
    }
    kept.add(key);
    browser().session = undefined;
    return kept.size === 1 ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve();
  });
}

/** The tab gains focus, and its read of the session has answered. */
async function tabComesBack(calls: readonly string[]): Promise<void> {
  const reads = () => calls.filter((call) => call === "getSession").length;
  const before = reads();
  window.dispatchEvent(new Event("focus"));
  await expect.poll(reads).toBeGreaterThan(before);
  await new Promise((resolve) => setTimeout(resolve, 200));
}

const retryButton = () => page.getByRole("button", { name: t("outside.retry") });
const whoIsSignedIn = () => page.getByRole("region", { name: t("signed-in.label") });
const logoutFailed = () => page.getByText(t("session.logout-failed"));
/** The text of each primary button that shows: one per view (rules.md, section 7). */
const primaries = () => [...document.querySelectorAll(".cn-button-variant-default")].filter((button) => button.checkVisibility()).map((button) => button.textContent);

/** A password field by its autocomplete: once the person has opened both ways, each has its own "Lösenord", and one of them is hidden. */
function passwordOf(way: "new" | "existing") {
  const input = document.querySelector(`input[autocomplete=${way === "new" ? "new-password" : "current-password"}]`);
  if (input === null) {
    throw new Error(`The page has no password field for the ${way} way.`);
  }
  return page.elementLocator(input);
}

describe("the invitation (W3)", () => {
  it("shows the company, who sent it, the name and the address it went to, with focus on its heading", async () => {
    const { client, calls } = invitationClient();
    await renderApp(client, address);
    await expect.element(heading()).toBeVisible();
    await expect.element(heading()).toHaveFocus();
    await expect.element(page.getByText(t("invitation.invited-by", { inviter: INVITATION.inviterName, company: INVITATION.companyName }))).toBeVisible();
    await expect.element(page.getByText(t("invitation.sent-to", { name: INVITATION.name, email: INVITATION.email }))).toBeVisible();
    await expect.element(page.getByRole("radiogroup", { name: t("invitation.how") })).toBeVisible();
    await expect.element(newWay()).toHaveAttribute("aria-checked", "false");
    await expect.element(existingWay()).toHaveAttribute("aria-checked", "false");
    expect(page.getByRole("region", { name: t("signed-in.label") }).elements()).toEqual([]);
    expect(calls.filter((call) => call !== "getSession")).toEqual(["getInvitation", "getOperatorLinks"]);
  });

  it("reads the invitation with the token of its address", async () => {
    const getInvitation = vi.fn<Operations["getInvitation"]>(() => Promise.resolve(INVITATION));
    await renderApp(invitationClient({ getInvitation }).client, address);
    await expect.element(heading()).toBeVisible();
    expect(getInvitation).toHaveBeenCalledWith({ token: TOKEN }, expect.objectContaining({ signal: expect.any(AbortSignal) as AbortSignal }));
  });

  it("shows who is signed in, with the way to log out, before the choice, when a session is live", async () => {
    const { client, browser } = invitationClient({ session: ANOTHER_IN_COMPANY });
    const app = await renderApp(client, address);
    await expect.element(heading()).toBeVisible();
    const signedIn = page.getByRole("region", { name: t("signed-in.label") });
    await expect.element(signedIn.getByText(t("signed-in.as", { name: ANOTHER_IN_COMPANY.user.name }))).toBeVisible();
    await expect.element(signedIn.getByText(ANOTHER_IN_COMPANY.user.email)).toBeVisible();
    expect(signedIn.element().compareDocumentPosition(newWay().element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await signedIn.getByRole("button", { name: t("session.logout") }).click();
    await expect.element(heading()).toBeVisible();
    await expect.poll(() => page.getByRole("region", { name: t("signed-in.label") }).elements()).toEqual([]);
    expect(browser.session).toBeUndefined();
    // "Logga ut från NortFox" is gone, and focus goes to the heading, never to the body.
    await expect.element(heading()).toHaveFocus();
    expect(app.location()).toBe(address);
  });

  it.each(["nora.vik@example.org", "elin.sten.kilvant@example.com", "alexandra.fjallstrom@ekonomiavdelningen.example.org"])("shows the whole address of who is signed in at 360 px and at 1280 px, on more lines when its place is narrower: %s", async (email) => {
    await renderApp(invitationClient({ session: { ...SESSION, user: { ...SESSION.user, email } } }).client, address);
    await expect.element(heading()).toBeVisible();
    await document.fonts.ready;
    for (const width of [360, 1280]) {
      await page.viewport(width, 800);
      const text = whoIsSignedIn().getByText(email, { exact: true }).element();
      expect(text.scrollWidth, `${email} at ${String(width)} px`).toBeLessThanOrEqual(text.clientWidth);
      expect(getComputedStyle(text).textOverflow).toBe("clip");
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
    }
  });

  it.each([
    ["another tab signs a person in", undefined, NORA],
    ["the session ends", ANOTHER_IN_COMPANY, undefined],
    ["another tab signs another person in", ANOTHER_IN_COMPANY, NORA],
  ] as const)("keeps focus in the field that the person types in when %s: only a focus that fell to the body goes to the heading", async (_case, before, after) => {
    const { client, browser, calls } = invitationClient({ session: before });
    await renderApp(client, address);
    await newWay().click();
    await passwordField().fill("noras nya");
    await expect.element(passwordField()).toHaveFocus();
    browser.session = after;
    await tabComesBack(calls);
    if (after === undefined) {
      expect(whoIsSignedIn().elements()).toEqual([]);
    } else {
      await expect.element(whoIsSignedIn().getByText(after.user.email)).toBeVisible();
    }
    await expect.element(passwordField()).toHaveFocus();
    await userEvent.keyboard(" lösenord");
    await expect.element(passwordField()).toHaveValue("noras nya lösenord");
  });

  it.each([
    ["a person's address and a company of one long word", { companyName: "Fastighetsförvaltningsbolagetsson AB", email: "alexandra.fjallstrom@ekonomiavdelningen.example.org" }],
    ["a name that is an address, as the invited one's and the sender's", { name: "alexandra.fjallstrom@ekonomi.example.org", inviterName: "elin.testsson.karlsson@ekonomi.example.com" }],
    ["a first and a last name of 100 characters each, each one word", { name: `${LONG_FIRST_NAME} ${LONG_LAST_NAME}`, firstName: LONG_FIRST_NAME, lastName: LONG_LAST_NAME }],
  ])("does not scroll sideways at 360 px, nor run out of the card at 1280 px, for %s", async (_case, facts) => {
    const invitation: Invitation = { ...INVITATION, ...facts };
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")));
    await renderApp(invitationClient({ getInvitation: () => Promise.resolve(invitation), acceptInvitation }).client, address);
    const title = page.getByRole("heading", { level: 1, name: t("invitation.title", { company: invitation.companyName }) });
    await expect.element(title).toBeVisible();
    await newWay().click();
    await expect.element(createButton()).toBeVisible();
    await document.fonts.ready;
    const fits = async (width: number) => {
      await page.viewport(width, 800);
      expect(document.documentElement.scrollWidth, `the page at ${String(width)} px`).toBeLessThanOrEqual(document.documentElement.clientWidth);
      for (const text of document.querySelectorAll("main h1, main p")) {
        expect(text.scrollWidth, `${text.textContent} at ${String(width)} px`).toBeLessThanOrEqual(text.clientWidth);
      }
    };
    await fits(1280);
    await fits(360);
    // Each name whole in its field, which scrolls inside itself.
    await expect.element(firstNameField()).toHaveValue(invitation.firstName);
    await expect.element(lastNameField()).toHaveValue(invitation.lastName);
    // The dead link's text comes under the same heading.
    await passwordField().fill("noras nya lösenord i testet");
    await createButton().click();
    await expect.element(linkGone()).toBeVisible();
    await fits(1280);
    await fits(360);
  });

  it("does not scroll sideways at 360 px, nor run out of the card at 1280 px, with the server's error on both names, which name each in one long word", async () => {
    // The server's own texts, which name the field by its pointer, and one that holds the name itself.
    const errors = [
      { code: "too-long", detail: t("field.too-long-characters", { field: t("field.subject", { pointer: "/newIdentity/firstName" }), count: 100 }), pointer: "/newIdentity/firstName" },
      { code: "invalid-value", detail: `Made-up detail of ${LONG_LAST_NAME}.`, pointer: "/newIdentity/lastName" },
    ];
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors })));
    const invitation: Invitation = { ...INVITATION, name: `${LONG_FIRST_NAME} ${LONG_LAST_NAME}`, firstName: LONG_FIRST_NAME, lastName: LONG_LAST_NAME };
    await renderApp(invitationClient({ getInvitation: () => Promise.resolve(invitation), acceptInvitation }).client, address);
    await createIdentity();
    await expect.element(firstNameField()).toHaveAccessibleDescription(String(errors[0]?.detail));
    await expect.element(lastNameField()).toHaveAccessibleDescription(String(errors[1]?.detail));
    await document.fonts.ready;
    for (const width of [1280, 360]) {
      await page.viewport(width, 800);
      expect(document.documentElement.scrollWidth, `the page at ${String(width)} px`).toBeLessThanOrEqual(document.documentElement.clientWidth);
      const texts = document.querySelectorAll("main h1, main p, main [data-slot=field-error]");
      expect([...texts].filter((text) => text.matches("[data-slot=field-error]"))).toHaveLength(2);
      for (const text of texts) {
        expect(text.scrollWidth, `${text.textContent} at ${String(width)} px`).toBeLessThanOrEqual(text.clientWidth);
      }
    }
  });

  it.each([
    ["the picker", "/companies"],
    ["the login page, when the session has ended", "/login"],
  ])("does not scroll sideways at 360 px with the notice of a company of one long word on %s", async (_page, path) => {
    const companyName = "Fastighetsförvaltningsbolagsgruppsamordningen AB";
    const { client, browser } = invitationClient({ getInvitation: () => Promise.resolve({ ...INVITATION, companyName }) });
    const app = await renderApp(
      fakeClient({
        ...client,
        acceptInvitation: async (input, options) => {
          const answer = await client.acceptInvitation(input, options);
          browser.session = path === "/login" ? undefined : browser.session;
          return answer;
        },
      }),
      address,
    );
    await page.viewport(360, 800);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("status").getByText(t("invitation.joined", { company: companyName }))).toBeVisible();
    expect(app.location()).toBe(path);
    await document.fonts.ready;
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
  });

  it.each([
    ["429", refusal(429, "too-many-requests", "Made-up detail of a busy address.")],
    ["503", refusal(503, "server-busy", "Made-up detail of a busy address.")],
  ])("shows a %s's text when the invitation cannot be read, with Försök igen as the view's one primary, which reads it again", async (_status, refused) => {
    const getInvitation = vi.fn<Operations["getInvitation"]>().mockRejectedValueOnce(refused).mockResolvedValueOnce(INVITATION);
    await renderApp(invitationClient({ getInvitation }).client, address);
    await expect.element(page.getByRole("alert").getByText("Made-up detail of a busy address.")).toBeVisible();
    await expect.element(retryButton()).toBeVisible();
    expect(primaries()).toEqual([t("outside.retry")]);
    await retryButton().click();
    await expect.element(heading()).toBeVisible();
    expect(getInvitation).toHaveBeenCalledTimes(2);
  });

  it("keeps focus where the person put it when the tab comes back to an invitation that could not be read: the message takes focus once", async () => {
    const { client, calls } = invitationClient({ session: SESSION, getInvitation: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) });
    await renderApp(eachReadAnew(client), address);
    const message = page.getByRole("alert");
    await expect.element(message.getByText(t("outside.server-failed-then", { what: t("invitation.not-read") }))).toBeVisible();
    await expect.element(message).toHaveFocus();
    (retryButton().element() as HTMLElement).focus();
    await tabComesBack(calls);
    await expect.element(retryButton()).toHaveFocus();
  });

  it("shows a skeleton once the invitation has been read for 300 ms, and then the invitation (login.md, section 1)", async () => {
    const answer = deferred<Invitation>();
    const getInvitation = vi.fn<Operations["getInvitation"]>(() => answer.promise);
    await renderApp(invitationClient({ getInvitation }).client, address);
    await expect.poll(() => getInvitation.mock.calls.length, { timeout: 10_000 }).toBe(1);
    const area = () => document.querySelector("[data-slot=page-loading][aria-busy=true]");
    await expect.poll(() => area()?.querySelector("[data-slot=loading]") ?? null, { timeout: SKELETON_AFTER_MS + 2000 }).not.toBeNull();
    answer.resolve(INVITATION);
    await expect.element(heading()).toBeVisible();
    expect(area()).toBeNull();
  });

  it("shows the server-failed look when the invitation cannot be read, and Försök igen reads it again", async () => {
    const getInvitation = vi.fn<Operations["getInvitation"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID })).mockResolvedValueOnce(INVITATION);
    await renderApp(invitationClient({ getInvitation }).client, address);
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("invitation.not-read") }))).toBeVisible();
    expect(primaries()).toEqual([t("outside.retry")]);
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(heading()).toBeVisible();
    expect(getInvitation).toHaveBeenCalledTimes(2);
  });
});

describe("Skapa ett nytt NortFox ID (W3)", () => {
  it("makes the identity, and shows its TOTP secret once, as a QR code drawn as one SVG path and as text, then Logga in shows the login page", async () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => Promise.resolve(accepted(URI)));
    const { client } = invitationClient({ acceptInvitation });
    const app = await renderApp(client, address);
    await newWay().click();
    // Förnamn, Efternamn, the address as text, and Lösenord, in that order, with the two names of the invitation.
    await expect.element(firstNameField()).toHaveValue("Nora");
    await expect.element(lastNameField()).toHaveValue("Vik");
    const form = document.querySelector("form");
    const labels = [...(form?.querySelectorAll("[data-slot=field-label], p.font-medium") ?? [])].map((label) => label.textContent);
    expect(labels).toEqual([t("invitation.first-name"), t("invitation.last-name"), t("invitation.email"), t("invitation.password")]);
    await expect.element(firstNameField()).toHaveAttribute("autocomplete", "given-name");
    await expect.element(lastNameField()).toHaveAttribute("autocomplete", "family-name");
    for (const field of [firstNameField(), lastNameField()]) {
      await expect.element(field).toHaveAttribute("maxlength", "100");
      // Only an optional field is marked (rules.md, section 3).
      await expect.element(field).not.toHaveAttribute("required");
      await expect.element(field).not.toHaveAttribute("aria-required");
    }
    await expect.element(page.getByText(INVITATION.email, { exact: true })).toBeVisible();
    await expect.element(passwordField()).toHaveAttribute("autocomplete", "new-password");
    await expect.element(page.getByText(t("invitation.password-hint"))).toBeVisible();
    // Tied to its field, so a screen reader reads it when the field takes focus (rules.md, section 3).
    await expect.element(passwordField()).toHaveAccessibleDescription(t("invitation.password-hint"));
    await firstNameField().fill("  Nora ");
    await lastNameField().fill(" Vik Testsson  ");
    await passwordField().fill("noras nya lösenord i testet");
    await createButton().click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.created") })).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 2, name: t("invitation.add-to-app") })).toHaveFocus();
    // Spaces first and last go before it is sent.
    expect(acceptInvitation.mock.calls[0]?.[0]).toEqual({ token: TOKEN, newIdentity: { firstName: "Nora", lastName: "Vik Testsson", password: "noras nya lösenord i testet" } });
    const qr = page.getByRole("img", { name: t("invitation.qr-code") }).element();
    expect(qr.tagName.toLowerCase()).toBe("svg");
    expect(qr.querySelectorAll("path")).toHaveLength(1);
    // The code holds the answer's otpauth URI, not its key alone: the path is uqr's matrix of the URI, with its quiet zone.
    expect(qr.querySelector("path")?.getAttribute("d")).toBe(qrPath(encode(URI, { border: 4, ecc: "M" }).data));
    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(document.body.innerHTML).not.toMatch(/data:|blob:/u);
    await expect.element(page.getByText(GROUPED, { exact: true })).toBeVisible();
    await expect.element(page.getByText(t("invitation.shown-once"))).toBeVisible();
    await page.getByRole("button", { name: t("invitation.copy") }).click();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(SECRET);
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(page.getByRole("img", { name: t("invitation.qr-code") }).elements()).toEqual([]);
  });

  it("gives an invitation from before the two names two empty fields, says still to whom it was sent, and takes both", async () => {
    const { email, expiresAt, companyName, inviterName } = INVITATION;
    const whole: Invitation = { name: "Elin Sten Kilvant", email, expiresAt, companyName, inviterName };
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => Promise.resolve(accepted(URI)));
    await renderApp(invitationClient({ getInvitation: () => Promise.resolve(whole), acceptInvitation }).client, address);
    await expect.element(page.getByText(t("invitation.sent-to", { name: "Elin Sten Kilvant", email: INVITATION.email }))).toBeVisible();
    await newWay().click();
    await expect.element(firstNameField()).toHaveValue("");
    await expect.element(lastNameField()).toHaveValue("");
    await firstNameField().fill("Elin");
    await lastNameField().fill("Sten Kilvant");
    await passwordField().fill("elins nya lösenord i testet");
    await createButton().click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.created") })).toBeVisible();
    expect(acceptInvitation.mock.calls[0]?.[0]).toEqual({ token: TOKEN, newIdentity: { firstName: "Elin", lastName: "Sten Kilvant", password: "elins nya lösenord i testet" } });
  });

  it("holds the invitation's address as the form's user name, in a field that is not shown, before the password, so a password manager keeps the login by it", async () => {
    await renderApp(invitationClient().client, address);
    await newWay().click();
    await expect.element(createButton()).toBeVisible();
    const fields = [...document.querySelectorAll<HTMLInputElement>("form input")];
    const userNames = fields.filter((field) => field.autocomplete === "username");
    expect(userNames).toHaveLength(1);
    const [userName] = userNames as [HTMLInputElement];
    expect(userName.value).toBe(INVITATION.email);
    expect([userName.type, userName.readOnly, userName.hidden, userName.name]).toEqual(["text", true, true, ""]);
    expect(userName.checkVisibility()).toBe(false);
    // The last text field before the password, which is the one a password manager would take without it.
    expect(fields.indexOf(userName)).toBe(fields.indexOf(passwordField().element() as HTMLInputElement) - 1);
    // Nobody meets it: Tab goes from the last name to the password, and no field on the page is named by it.
    await lastNameField().click();
    await userEvent.tab();
    await expect.element(passwordField()).toHaveFocus();
  });

  it("the key does not go with the page's other texts when the browser translates the page (rules.md, section 3)", async () => {
    await renderApp(invitationClient().client, address);
    await createIdentity();
    await expect.element(page.getByText(GROUPED, { exact: true })).toBeVisible();
    expect(textsToTranslate()).toContain(t("invitation.shown-once"));
    for (const part of [SECRET, ...GROUPED.split(" ")]) {
      expect(textsToTranslate()).not.toContain(part);
    }
  });

  it("breaks the key only between its groups of four, never inside one, at 360 px and at 1280 px (rules.md, section 3)", async () => {
    await renderApp(invitationClient().client, address);
    await createIdentity();
    const key = page.getByText(GROUPED, { exact: true });
    await expect.element(key).toBeVisible();
    await document.fonts.ready;
    const text = key.element().firstChild;
    for (const width of [360, 1280]) {
      await page.viewport(width, 800);
      const lines = GROUPED.split(" ").map((group, index) => {
        const range = document.createRange();
        range.setStart(text as Text, index * 5);
        range.setEnd(text as Text, index * 5 + 4);
        expect(range.toString()).toBe(group);
        return range.getClientRects().length;
      });
      expect(lines, `${String(width)} px`).toEqual(GROUPED.split(" ").map(() => 1));
      // The key takes more than one line, or the check above would say nothing.
      expect(key.element().getBoundingClientRect().height).toBeGreaterThan(1.9 * Number.parseFloat(getComputedStyle(key.element()).lineHeight));
      expect(document.documentElement.scrollWidth, `${String(width)} px`).toBeLessThanOrEqual(document.documentElement.clientWidth);
    }
  });

  it("says what is missing on each empty field, on the field, and sends nothing", async () => {
    const { client, calls } = invitationClient();
    await renderApp(client, address);
    await newWay().click();
    await firstNameField().fill("  ");
    await lastNameField().fill("");
    await createButton().click();
    await expect.element(firstNameField()).toHaveAccessibleDescription(t("invitation.first-name-missing"));
    await expect.element(lastNameField()).toHaveAccessibleDescription(t("invitation.last-name-missing"));
    await expect.element(page.getByText(t("invitation.password-missing"))).toBeVisible();
    await expect.element(firstNameField()).toHaveAttribute("aria-invalid", "true");
    await expect.element(lastNameField()).toHaveAttribute("aria-invalid", "true");
    await expect.element(firstNameField()).toHaveFocus();
    // The last name alone: its own text, and focus there, not in the password.
    await firstNameField().fill("Nora");
    await passwordField().fill("noras nya lösenord i testet");
    await createButton().click();
    await expect.element(lastNameField()).toHaveFocus();
    await expect.element(lastNameField()).toHaveAccessibleDescription(t("invitation.last-name-missing"));
    await expect.element(firstNameField()).not.toHaveAttribute("aria-invalid", "true");
    expect(calls.filter((call) => call === "acceptInvitation")).toEqual([]);
  });

  it.each([
    ["/newIdentity/firstName", firstNameField],
    ["/newIdentity/lastName", lastNameField],
  ] as const)("shows the server's error at %s on that field, and moves focus there", async (pointer, field) => {
    const detail = `Made-up detail of ${pointer}.`;
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() =>
      Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "invalid-value", detail, pointer }] })),
    );
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity();
    await expect.element(field()).toHaveAccessibleDescription(detail);
    await expect.element(field()).toHaveAttribute("aria-invalid", "true");
    await expect.element(field()).toHaveFocus();
    expect(page.getByText(detail).elements()).toHaveLength(1);
  });

  it("shows a field problem of the new identity on its field", async () => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() =>
      Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "too-short", detail: "Made-up detail of a short password.", pointer: "/newIdentity/password" }] })),
    );
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity("kort");
    await expect.element(page.getByText("Made-up detail of a short password.")).toBeVisible();
    await expect.element(passwordField()).toHaveAttribute("aria-invalid", "true");
    await expect.element(passwordField()).toHaveFocus();
  });

  it("shows each of the server's field problems on its field, with focus on the first of the page, whatever their order (login.md, section 1)", async () => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() =>
      Promise.reject(
        refusal(400, "invalid-request", "Made-up detail of invalid-request.", {
          errors: [
            { code: "too-short", detail: "Made-up detail of a short password.", pointer: "/newIdentity/password" },
            { code: "too-long", detail: "Made-up detail of a long last name.", pointer: "/newIdentity/lastName" },
            { code: "too-long", detail: "Made-up detail of a long first name.", pointer: "/newIdentity/firstName" },
          ],
        }),
      ),
    );
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity("kort");
    await expect.element(firstNameField()).toHaveAccessibleDescription("Made-up detail of a long first name.");
    await expect.element(lastNameField()).toHaveAccessibleDescription("Made-up detail of a long last name.");
    await expect.element(passwordField()).toHaveAccessibleDescription("Made-up detail of a short password.");
    await expect.element(firstNameField()).toHaveFocus();
  });

  it("keeps focus on Försök igen, busy, while it sends the call again, also when that try fails offline: the message stays, and it needs a connection", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const held = deferred<InvitationAcceptance>();
    const acceptInvitation = vi
      .fn<Operations["acceptInvitation"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockImplementationOnce(() => held.promise)
      .mockRejectedValueOnce(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "too-short", detail: "Made-up detail of a short password.", pointer: "/newIdentity/password" }] }));
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity();
    const message = page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("invitation.not-accepted") }));
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await userEvent.tab();
    await expect.element(retryButton()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => acceptInvitation.mock.calls.length).toBe(2);
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    await expect.element(retryButton()).toHaveFocus();
    online.mockReturnValue(false);
    held.reject(new TypeError("Failed to fetch"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(message).toBeVisible();
    await expect.element(retryButton()).toHaveFocus();
    await expect.element(retryButton()).toHaveAttribute("aria-disabled", "true");
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(retryButton()).not.toHaveAttribute("aria-disabled");
    await userEvent.keyboard("{Enter}");
    // The next answer takes the message away.
    await expect.element(page.getByText("Made-up detail of a short password.")).toBeVisible();
    await expect.element(passwordField()).toHaveAccessibleDescription("Made-up detail of a short password.");
    await expect.element(passwordField()).toHaveFocus();
    expect(message.elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
    expect(acceptInvitation).toHaveBeenCalledTimes(3);
  });

  it("shows email-taken on the form, with the server's text", async () => {
    await renderApp(invitationClient({ acceptInvitation: () => Promise.reject(refusal(422, "email-taken", "Made-up detail of email-taken.")) }).client, address);
    await createIdentity();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of email-taken.")).toBeVisible();
    await expect.element(createButton()).toBeVisible();
  });

  it("takes a refusal of the form away while Skapa NortFox ID sends it anew", async () => {
    const held = deferred<InvitationAcceptance>();
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>().mockRejectedValueOnce(refusal(422, "email-taken", "Made-up detail of email-taken.")).mockReturnValueOnce(held.promise);
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of email-taken.")).toBeVisible();
    await createButton().click();
    await expect.element(createButton()).toHaveAttribute("aria-busy", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
    held.resolve(accepted(URI));
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
  });

  it("takes a refusal of the form away when the person then sends an empty field: the field's own text alone shows, with focus on it", async () => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => Promise.reject(refusal(422, "email-taken", "Made-up detail of email-taken.")));
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of email-taken.")).toBeVisible();
    await passwordField().fill("");
    await createButton().click();
    await expect.element(passwordField()).toHaveAccessibleDescription(t("invitation.password-missing"));
    await expect.element(passwordField()).toHaveFocus();
    expect(page.getByText("Made-up detail of email-taken.").elements()).toEqual([]);
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
  });

  it("says what is missing on Försök igen too, on the field with focus there, and sends nothing", async () => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity();
    const message = page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("invitation.not-accepted") }));
    await expect.element(message).toBeVisible();
    await lastNameField().fill(" ");
    await passwordField().fill("");
    await retryButton().click();
    await expect.element(lastNameField()).toHaveAccessibleDescription(t("invitation.last-name-missing"));
    await expect.element(passwordField()).toHaveAccessibleDescription(t("invitation.password-missing"));
    await expect.element(lastNameField()).toHaveFocus();
    expect(message.elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
  });

  it("shows what did not happen when the server failed, and Försök igen sends the call again", async () => {
    const acceptInvitation = vi
      .fn<Operations["acceptInvitation"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }))
      .mockRejectedValueOnce(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid."));
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("invitation.not-accepted") }))).toBeVisible();
    expect([...document.querySelectorAll(".cn-button-variant-default")].map((button) => button.textContent)).toEqual([t("invitation.create")]);
    await page.getByRole("button", { name: t("outside.retry") }).click();
    // A lost answer cannot be read again: the second call finds the link used.
    await expect.element(linkGone()).toBeVisible();
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
  });

  it("with another person's session live, Logga in logs that session out with a key, and then shows the login page", async () => {
    const held = deferred<undefined>();
    const logout = vi.fn<Operations["logout"]>();
    const { client, browser } = invitationClient({ session: ANOTHER_IN_COMPANY, logout });
    logout.mockImplementation(async () => {
      await held.promise;
      browser.session = undefined;
    });
    const app = await renderApp(client, address);
    await createIdentity();
    await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.created") })).toBeVisible();
    const signInAgain = page.getByRole("button", { name: t("outside.sign-in-again") });
    await signInAgain.click();
    // Busy while the logout runs: a second click and Enter send nothing.
    await expect.element(signInAgain).toHaveAttribute("aria-busy", "true");
    await signInAgain.click({ force: true });
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logout).toHaveBeenCalledTimes(1);
    held.resolve(undefined);
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(logout.mock.calls[0]?.[0].idempotencyKey).toMatch(UUID);
    expect(app.location()).toBe("/login");
  });

  it("with another person's session live, keeps the secret's page and shows a failed logout, whose Försök igen sends the same key", async () => {
    const logout = vi.fn<Operations["logout"]>();
    const { client, browser } = invitationClient({ session: ANOTHER_IN_COMPANY, logout });
    logout.mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    const app = await renderApp(client, address);
    await createIdentity();
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    // One primary per view (login.md, section 1): Försök igen is no second one beside Logga in.
    expect(primaries()).toEqual([t("outside.sign-in-again")]);
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toBe(logout.mock.calls[0]?.[0].idempotencyKey);
    expect(app.location()).toBe("/login");
  });

  it.each([
    ["goes from Försök igen to Logga in", t("outside.retry"), t("outside.sign-in-again")],
    ["stays on Kopiera", t("invitation.copy"), t("invitation.copy")],
  ])("with another person's session live, shows that person's failed logout no longer on the secret's page once another tab has signed someone else in, and focus %s", async (_case, from, to) => {
    const logout = vi.fn<Operations["logout"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID })));
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY, logout });
    await renderApp(client, address);
    await createIdentity();
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    (page.getByRole("button", { name: from }).element() as HTMLElement).focus();
    browser.session = NORA;
    await tabComesBack(calls);
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    expect(logoutFailed().elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
    await expect.element(page.getByRole("button", { name: to })).toHaveFocus();
  });

  it("logs a new session of the same person out with a key of its own on the secret's page, when the answer of the first logout was lost: a repeat of the first key would end nothing", async () => {
    const browser: { session: Session | undefined } = { session: ANOTHER_IN_COMPANY };
    const logout = logoutWhoseFirstAnswerIsLost(() => browser);
    const { client, calls } = invitationClient({
      logout,
      getSession: () => {
        calls.push("getSession");
        return browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session);
      },
    });
    const app = await renderApp(client, address);
    await createIdentity();
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    browser.session = { ...ANOTHER_IN_COMPANY };
    await tabComesBack(calls);
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(browser.session).toBeUndefined();
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toMatch(UUID);
    expect(logout.mock.calls[1]?.[0].idempotencyKey).not.toBe(logout.mock.calls[0]?.[0].idempotencyKey);
  });

  /** The acceptance after the page's own sign-in has failed, and the person makes a new NortFox ID, whose secret then shows. */
  async function makeNewIdentity(): Promise<void> {
    await expect.element(page.getByRole("alert")).toBeVisible();
    await newWay().click();
    await passwordOf("new").fill("noras nya lösenord i testet");
    await createButton().click();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
  }

  /** The page's own sign-in makes Nora's session, the acceptance with it fails, and she then makes a new NortFox ID. The person starts to log a session `before` out first, but not one that `methods` gives. */
  async function newIdentityAfterSignIn(refused: Error, methods: Parameters<typeof invitationClient>[0] = {}, before?: Session) {
    const { client, browser, calls } = invitationClient({
      session: before,
      acceptInvitation: (input) => (input.newIdentity === undefined ? Promise.reject(refused) : Promise.resolve(accepted(URI))),
      ...methods,
    });
    const app = await renderApp(client, address);
    if (before !== undefined) {
      await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    }
    await existingWay().click();
    await signInHere();
    await makeNewIdentity();
    return { app, browser, calls };
  }

  it.each([
    ["the server's failure", refusal(500, "internal-error", "Made-up detail.")],
    ["a refusal", refusal(422, "already-member", "Made-up detail of already-member.")],
  ])("Logga in logs out the session that the page's own sign-in made too, after %s of its acceptance: the login page then stays when the tab comes back", async (_case, refused) => {
    const { app, browser, calls } = await newIdentityAfterSignIn(refused);
    expect(browser.session).toBe(NORA);
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(calls.filter((call) => call === "logout")).toHaveLength(1);
    expect(browser.session).toBeUndefined();
    await tabComesBack(calls);
    expect(app.location()).toBe("/login");
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
  });

  it("keeps the secret's page when the logout of the session that the page's own sign-in made fails, and Försök igen sends the same key", async () => {
    const logout = vi.fn<Operations["logout"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockResolvedValueOnce(undefined);
    const { app } = await newIdentityAfterSignIn(refusal(500, "internal-error", "Made-up detail."), { logout });
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    expect(app.location()).toBe(address);
    await retryButton().click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(logout.mock.calls[0]?.[0].idempotencyKey).toMatch(UUID);
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toBe(logout.mock.calls[0]?.[0].idempotencyKey);
  });

  it.each([
    ["a refusal", refusal(422, "already-member", "Made-up detail of already-member.")],
    ["the server's failure", refusal(500, "internal-error", "Made-up detail.")],
  ])("says nothing more of a failed logout once the page's own sign-in has replaced its session, and logs the new one of the same person out with a key of its own, after %s of the acceptance: a repeat of the first key would end nothing", async (_case, refused) => {
    const browser: { session: Session | undefined } = { session: NORA };
    const logout = logoutWhoseFirstAnswerIsLost(() => browser);
    const { client, calls } = invitationClient({
      logout,
      getSession: () => {
        calls.push("getSession");
        return browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session);
      },
      loginWithPassword: () => {
        browser.session = NORA;
        return Promise.resolve({ outcome: "signed-in" });
      },
      acceptInvitation: (input) => (input.newIdentity === undefined ? Promise.reject(refused) : Promise.resolve(accepted(URI))),
    });
    const app = await renderApp(client, address);
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    await existingWay().click();
    await signInHere();
    await expect.poll(() => logoutFailed().elements()).toEqual([]);
    await makeNewIdentity();
    // The person has tried nothing on this page yet.
    expect(page.getByRole("alert").elements()).toEqual([]);
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(browser.session).toBeUndefined();
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toMatch(UUID);
    expect(logout.mock.calls[1]?.[0].idempotencyKey).not.toBe(logout.mock.calls[0]?.[0].idempotencyKey);
    await tabComesBack(calls);
    expect(app.location()).toBe("/login");
  });

  it("keeps Logga in busy while the logout of the session that the page's own sign-in made runs, also when the tab reads that session meanwhile, and then shows its failure", async () => {
    const logout = heldWrite<undefined>();
    const { calls } = await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), { logout: logout.call });
    const signInAgain = page.getByRole("button", { name: t("outside.sign-in-again") });
    // The person has been in the authenticator app: the click also brings the tab back, whose read answers before the logout.
    await signInAgain.click();
    await expect.element(signInAgain).toHaveAttribute("aria-busy", "true");
    await tabComesBack(calls);
    await expect.element(signInAgain).toHaveAttribute("aria-busy", "true");
    await signInAgain.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logout.keys).toHaveLength(1);
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(logoutFailed()).toBeVisible();
    await expect.element(signInAgain).not.toHaveAttribute("aria-busy");
    // The tab has read the session since, which may be a new one that the first key would not end (login.md, section 1).
    await retryButton().click();
    await expect.poll(() => logout.keys.length).toBe(2);
    expect(logout.keys[1]).not.toBe(logout.keys[0]);
    logout.answer().resolve(undefined);
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
  });

  it.each([
    ["nobody signed in", undefined],
    ["the same person signed in, in no company", NORA],
    ["the same person signed in, in a company", { ...NORA, company: COMPANY_B }],
  ])("keeps the failed logout of the session that the page's own sign-in made, on a page opened with %s, and focus on its Försök igen, when the tab reads that session, and shows it no longer once that person has chosen a company in another tab", async (_case, session) => {
    const { browser, calls } = await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), {
      session,
      logout: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")),
    });
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    const look = logoutFailed().element();
    (retryButton().element() as HTMLElement).focus();
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual([look]);
    await expect.element(retryButton()).toHaveFocus();
    browser.session = { ...NORA, company: COMPANY };
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual([]);
    await expect.element(page.getByRole("button", { name: t("outside.sign-in-again") })).toHaveFocus();
  });

  it.each([
    ["nobody signed in", undefined],
    ["the same person signed in, in no company", NORA],
    ["the same person signed in, in a company", { ...NORA, company: COMPANY_B }],
    ["the same person signed in, in the company that they choose", { ...NORA, company: COMPANY }],
  ])("shows the failed logout of the session that the page's own sign-in made no more, on a page opened with %s, when that person has chosen a company in another tab before this tab first reads that session (#238)", async (_case, session) => {
    const logout = vi.fn<Operations["logout"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    const { browser, calls } = await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), { session, logout });
    const signInAgain = page.getByRole("button", { name: t("outside.sign-in-again") });
    await signInAgain.click();
    await expect.element(logoutFailed()).toBeVisible();
    (retryButton().element() as HTMLElement).focus();
    browser.session = { ...NORA, company: COMPANY };
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual([]);
    await expect.element(signInAgain).toHaveFocus();
    // The next logout is of the session that the tab has read, with a key of its own.
    await signInAgain.click();
    await expect.poll(() => logout.mock.calls.length).toBe(2);
    expect(logout.mock.calls[1]?.[0].idempotencyKey).not.toBe(logout.mock.calls[0]?.[0].idempotencyKey);
  });

  it("keeps the failed logout of the session that the page's own sign-in made while Försök igen runs, with its focus, though that person has chosen a company in another tab before this tab first reads that session (#238)", async () => {
    const logout = heldWrite<undefined>();
    const { app, browser, calls } = await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), { logout: logout.call });
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.poll(() => logout.keys.length).toBe(1);
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(logoutFailed()).toBeVisible();
    await retryButton().click();
    await expect.poll(() => logout.keys.length).toBe(2);
    browser.session = { ...NORA, company: COMPANY };
    await tabComesBack(calls);
    await expect.element(logoutFailed()).toBeVisible();
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    await expect.element(retryButton()).toHaveFocus();
    browser.session = undefined;
    logout.answer().resolve(undefined);
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it.each([
    ["the same company", NORA],
    ["another company, which they chose in another tab", { ...NORA, company: COMPANY }],
  ])("shows the failure of a logout that came under the look of a session that could not be read, with focus on it, though the tab's first read of that session then finds its person in %s: nobody has seen it yet (#231, #238)", async (_where, after) => {
    const logout = heldWrite<undefined>();
    const calls: string[] = [];
    let session: () => Promise<Session> = () => Promise.reject(SIGNED_OUT());
    await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), {
      logout: logout.call,
      getSession: () => {
        calls.push("getSession");
        return session();
      },
      loginWithPassword: () => {
        session = () => Promise.resolve(NORA);
        return Promise.resolve({ outcome: "signed-in" });
      },
    });
    const signInAgain = page.getByRole("button", { name: t("outside.sign-in-again") });
    await signInAgain.click();
    await expect.poll(() => logout.keys.length).toBe(1);
    session = () => Promise.reject(refusal(500, "internal-error", "Made-up detail."));
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "company" });
    other.close();
    const look = page.getByRole("alert").getByText(t("app.session-failed"));
    await expect.element(look).toBeVisible();
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await new Promise((resolve) => setTimeout(resolve, 100));
    session = () => Promise.resolve(after);
    await retryButton().click();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    await expect.element(logoutFailed()).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await expect.element(signInAgain).not.toHaveAttribute("aria-busy");
    // It has shown now: the next company that the person chooses takes it away, as any other.
    session = () => Promise.resolve({ ...NORA, company: COMPANY_B });
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual([]);
    await expect.element(signInAgain).toHaveFocus();
  });

  /**
   * The page's own sign-in succeeds a moment after an older read of the
   * session has answered as `older` lets it, `next` after it: before React
   * has shown that answer. Its acceptance is refused, and the person then makes
   * a new NortFox ID.
   */
  async function newIdentityAfterAnOlderRead(older: (old: ReturnType<typeof deferred<Session>>) => void, next: () => Promise<unknown> | undefined, logout: Operations["logout"]) {
    const calls: string[] = [];
    const old = deferred<Session>();
    let hold: "next" | "held" | undefined;
    let session: () => Promise<Session> = () => Promise.resolve(ANOTHER_IN_COMPANY);
    await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), {
      logout,
      getSession: () => {
        calls.push("getSession");
        if (hold === "next") {
          hold = "held";
          return old.promise;
        }
        return session();
      },
      loginWithPassword: async () => {
        hold = "next";
        window.dispatchEvent(new Event("focus"));
        await expect.poll(() => hold).toBe("held");
        // Out of the click's own event, in which React shows each answer at once.
        await new Promise((resolve) => setTimeout(resolve, 0));
        older(old);
        await next();
        session = () => Promise.resolve(NORA);
        return { outcome: "signed-in" };
      },
    });
    expect(hold).toBe("held");
    return calls;
  }

  const findsThePersonBefore = (old: ReturnType<typeof deferred<Session>>) => {
    old.resolve(ANOTHER_IN_COMPANY);
  };
  const findsNobody = (old: ReturnType<typeof deferred<Session>>) => {
    old.reject(SIGNED_OUT());
  };
  const inTheSameMoment = () => undefined;
  const aMomentLater = () => new Promise((resolve) => setTimeout(resolve, 0));

  it.each([
    ["the person before, in the same moment as", findsThePersonBefore, inTheSameMoment],
    ["the person before, a moment before", findsThePersonBefore, aMomentLater],
    ["nobody, in the same moment as", findsNobody, inTheSameMoment],
    ["nobody, a moment before", findsNobody, aMomentLater],
  ] as const)("keeps the failed logout of the session that the page's own sign-in made when the tab reads that session, also when an older read of the session found %s that sign-in (#238)", async (_what, older, next) => {
    const calls = await newIdentityAfterAnOlderRead(older, next, () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    const look = logoutFailed().element();
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual([look]);
  });

  it("keeps the failed logout of the session that the page's own sign-in made when the tab reads that session, also when another tab has told its idle time before: that is no read of this tab's (#238, U1)", async () => {
    const calls: string[] = [];
    let session: Session = ANOTHER_IN_COMPANY;
    await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), {
      logout: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")),
      getSession: () => {
        calls.push("getSession");
        return Promise.resolve(session);
      },
      loginWithPassword: () => {
        session = NORA;
        return Promise.resolve({ outcome: "signed-in" });
      },
    });
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ idleTimeout: 15 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    other.close();
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    const look = logoutFailed().element();
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual([look]);
  });

  it.each([
    ["the person before", findsThePersonBefore],
    ["nobody", findsNobody],
  ] as const)("keeps Logga in busy while the logout of the session that the page's own sign-in made runs, and shows its failure, also when an older read of the session found %s in the same moment as that sign-in (#238)", async (_what, older) => {
    const logout = heldWrite<undefined>();
    const calls = await newIdentityAfterAnOlderRead(older, inTheSameMoment, logout.call);
    const signInAgain = page.getByRole("button", { name: t("outside.sign-in-again") });
    await signInAgain.click();
    await expect.poll(() => logout.keys.length).toBe(1);
    await tabComesBack(calls);
    await expect.element(signInAgain).toHaveAttribute("aria-busy", "true");
    await signInAgain.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logout.keys).toHaveLength(1);
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(logoutFailed()).toBeVisible();
  });

  it.each([
    ["another person's session, which another tab made", () => Promise.resolve(NORA), ANOTHER_IN_COMPANY],
    ["a session, when the page could not read whose its sign-in made: it may be another person's", () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")), NORA],
  ] as const)("drops the logout of the session that the page's own sign-in made once the tab has read %s: its failure shows no longer, and one that comes later shows nothing", async (_case, whose, next) => {
    const logout = heldWrite<undefined>();
    const calls: string[] = [];
    let session: () => Promise<Session> = () => Promise.reject(SIGNED_OUT());
    await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), {
      logout: logout.call,
      getSession: () => {
        calls.push("getSession");
        return session();
      },
      loginWithPassword: () => {
        session = whose;
        return Promise.resolve({ outcome: "signed-in" });
      },
    });
    const signInAgain = page.getByRole("button", { name: t("outside.sign-in-again") });
    await signInAgain.click();
    await expect.poll(() => logout.keys.length).toBe(1);
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(logoutFailed()).toBeVisible();
    await retryButton().click();
    await expect.poll(() => logout.keys.length).toBe(2);
    expect(logout.keys[1]).toBe(logout.keys[0]);
    session = () => Promise.resolve(next);
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual([]);
    await expect.element(signInAgain).not.toHaveAttribute("aria-busy");
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("drops the failed logout of a session whose person the page could not read at the tab's next read, also when that finds the person and the company of before the sign-in: it may be another person's", async () => {
    const calls: string[] = [];
    let session: () => Promise<Session> = () => Promise.resolve(NORA);
    await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), {
      logout: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")),
      getSession: () => {
        calls.push("getSession");
        return session();
      },
      loginWithPassword: () => {
        session = () => Promise.reject(refusal(500, "internal-error", "Made-up detail."));
        return Promise.resolve({ outcome: "signed-in" });
      },
    });
    const signInAgain = page.getByRole("button", { name: t("outside.sign-in-again") });
    await signInAgain.click();
    await expect.element(logoutFailed()).toBeVisible();
    (retryButton().element() as HTMLElement).focus();
    session = () => Promise.resolve(NORA);
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual([]);
    await expect.element(signInAgain).toHaveFocus();
  });

  it("shows the failed logout of the session that the page's own sign-in made no more once that session has ended, nor to the person who then signs in on the login page", async () => {
    const { app, browser, calls } = await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), {
      logout: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")),
    });
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    browser.session = undefined;
    // The tab reads that nobody is signed in: the login page that Logga in asked for shows.
    await tabComesBack(calls);
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(app.location()).toBe("/login");
    await signInHere();
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    expect(logoutFailed().elements()).toEqual([]);
  });

  it.each([
    ["the same person, and then shows its failure, which is still true", NORA, 1],
    ["another person, and then shows nothing: that failure is not of the person who has signed in", ANOTHER_IN_COMPANY, 0],
  ] as const)("keeps Logga in busy while the logout that ran as the page's own sign-in was made still runs, of %s", async (_case, before, shown) => {
    const logout = heldWrite<undefined>();
    await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), { logout: logout.call }, before);
    const signInAgain = page.getByRole("button", { name: t("outside.sign-in-again") });
    await expect.element(signInAgain).toHaveAttribute("aria-busy", "true");
    await signInAgain.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logout.keys).toHaveLength(1);
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(signInAgain).not.toHaveAttribute("aria-busy");
    expect(logoutFailed().elements()).toHaveLength(shown);
    // The next logout is the new session's, with a key of its own.
    await signInAgain.click();
    await expect.poll(() => logout.keys.length).toBe(2);
    expect(logout.keys[1]).not.toBe(logout.keys[0]);
    logout.answer().resolve(undefined);
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
  });

  it.each([
    ["the same company, and stays", NORA, "stays"],
    ["another company, which they chose in another tab, and goes", { ...NORA, company: COMPANY }, "goes"],
  ] as const)("shows the failure of a logout that ran as the same person signed in on the page, when the tab's first read of the new session finds that person in %s (#238)", async (_where, after, then) => {
    const logout = heldWrite<undefined>();
    const { browser, calls } = await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), { logout: logout.call }, NORA);
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(logoutFailed()).toBeVisible();
    const shown = logoutFailed().elements();
    (retryButton().element() as HTMLElement).focus();
    browser.session = after;
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual(then === "stays" ? shown : []);
    await expect.element(then === "stays" ? retryButton() : page.getByRole("button", { name: t("outside.sign-in-again") })).toHaveFocus();
  });

  it.each([
    ["the same person", NORA],
    ["another person", ANOTHER_IN_COMPANY],
  ])("logs out the session that the page's own sign-in made also when a logout of %s that ran meanwhile then finds its own session ended: that 401 is not of the new one, whose logout goes on when the tab reads its session, and shows its failure", async (_case, before) => {
    const logout = heldWrite<undefined>();
    const { calls } = await newIdentityAfterSignIn(refusal(422, "already-member", "Made-up detail of already-member."), { logout: logout.call }, before);
    const signInAgain = page.getByRole("button", { name: t("outside.sign-in-again") });
    await expect.element(signInAgain).toHaveAttribute("aria-busy", "true");
    logout.answer().reject(SIGNED_OUT());
    await expect.element(signInAgain).not.toHaveAttribute("aria-busy");
    expect(page.getByRole("alert").elements()).toEqual([]);
    await signInAgain.click();
    await expect.poll(() => logout.keys.length).toBe(2);
    expect(logout.keys[1]).not.toBe(logout.keys[0]);
    await tabComesBack(calls);
    await expect.element(signInAgain).toHaveAttribute("aria-busy", "true");
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(logoutFailed()).toBeVisible();
    await retryButton().click();
    await expect.poll(() => logout.keys.length).toBe(3);
    logout.answer().resolve(undefined);
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
  });

  it("leads to the login page when the session that the page's own sign-in made has ended before Logga in", async () => {
    const { app } = await newIdentityAfterSignIn(refusal(500, "internal-error", "Made-up detail."), { logout: () => Promise.reject(SIGNED_OUT()) });
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("gives Försök igen of the secret's page's failed logout the reason while the browser is offline, and it sends nothing", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const logout = vi.fn<Operations["logout"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(invitationClient({ session: ANOTHER_IN_COMPANY, logout }).client, address);
    await createIdentity();
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    await expect.element(retryButton()).not.toHaveAttribute("aria-disabled");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(retryButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(retryButton()).toHaveAccessibleDescription(t("outside.needs-connection"));
    await retryButton().click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another person's session ends, as a read on the tab's return finds", ANOTHER_IN_COMPANY, undefined],
    ["a sign-in of another tab reaches this signed-out tab, as a read on the tab's return finds", undefined, NORA],
  ] as const)("keeps the secret on its page when %s", async (_case, before, after) => {
    let used = false;
    const { client, browser, calls } = invitationClient({
      session: before,
      // The link works once: a read after the acceptance finds it used, as the server's does.
      getInvitation: () => (used ? Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")) : Promise.resolve(INVITATION)),
      acceptInvitation: () => {
        used = true;
        return Promise.resolve(accepted(URI));
      },
    });
    await renderAppInHistory(client, address);
    await createIdentity();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    const reads = calls.filter((call) => call === "getSession").length;
    browser.session = after;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => calls.filter((call) => call === "getSession").length).toBeGreaterThan(reads);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    await expect.element(page.getByText(GROUPED, { exact: true })).toBeVisible();
    expect(linkGone().elements()).toEqual([]);
    // The router holds it in memory only.
    await expectNowhere(URI);
    await expectNowhere(SECRET);
    await expectNowhere(GROUPED);
    // The page follows the browser's session now: Logga in logs a session out first only when there is one.
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(calls.filter((call) => call === "logout")).toHaveLength(after === undefined ? 0 : 1);
    // Once the person has left its address, the secret is gone: the address of the invitation shows the used link.
    history.pushState(null, "", address);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await expect.element(linkGone()).toBeVisible();
    expect(page.getByRole("img", { name: t("invitation.qr-code") }).elements()).toEqual([]);
  });

  it("keeps the secret through the failed look of a session that cannot be read after another tab's news, which hides the page", async () => {
    let used = false;
    let unreadable = false;
    const { client } = invitationClient({
      getSession: () => Promise.reject(unreadable ? refusal(500, "internal-error", "Made-up detail.") : SIGNED_OUT()),
      getInvitation: () => (used ? Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")) : Promise.resolve(INVITATION)),
      acceptInvitation: () => {
        used = true;
        return Promise.resolve(accepted(URI));
      },
    });
    await renderApp(client, address);
    await createIdentity();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    unreadable = true;
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-out" });
    await expect.element(page.getByRole("alert").getByText(t("app.session-failed"))).toBeVisible();
    other.close();
    expect(page.getByRole("img", { name: t("invitation.qr-code") }).elements()).toEqual([]);
    unreadable = false;
    await retryButton().click();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    await expect.element(page.getByText(GROUPED, { exact: true })).toBeVisible();
  });

  it("shows the secret no more when the browser shows the page again from its back-forward cache: the used link's text stands there, as after a reload", async () => {
    let used = false;
    const { client, calls } = invitationClient({
      getInvitation: () => (used ? Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")) : Promise.resolve(INVITATION)),
      acceptInvitation: () => {
        used = true;
        return Promise.resolve(accepted(URI));
      },
    });
    await renderApp(client, address);
    await createIdentity();
    const qr = page.getByRole("img", { name: t("invitation.qr-code") });
    await expect.element(qr).toBeVisible();
    // A show that is not from the cache changes nothing.
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(qr).toBeVisible();
    await expect.element(page.getByText(GROUPED, { exact: true })).toBeVisible();
    // The person went to another address in the tab, and somebody goes back: the browser gives the page back as it was.
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await expect.element(linkGone()).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.heading") })).toHaveFocus();
    expect(qr.elements()).toEqual([]);
    expect(document.body.textContent).not.toContain(GROUPED);
    expect(calls).not.toContain("logout");
  });

  it("with another person's session live and the browser offline, shows the bar on the secret's page, and Logga in needs a connection, since it logs out first", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const { client, calls } = invitationClient({ session: ANOTHER_IN_COMPANY });
    await renderApp(client, address);
    await createIdentity();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    const signIn = page.getByRole("button", { name: t("outside.sign-in-again") });
    await expect.element(signIn).toHaveAttribute("aria-disabled", "true");
    await expect.element(signIn).toHaveAccessibleDescription(t("outside.needs-connection"));
    await signIn.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).not.toContain("logout");
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
  });

  it("with another person's session live, shows the bar, not the server's failure, when the logout fails as the browser goes offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const logout = vi.fn<Operations["logout"]>(() => {
      online.mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await renderApp(invitationClient({ session: ANOTHER_IN_COMPANY, logout }).client, address);
    await createIdentity();
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    expect(logout).toHaveBeenCalledTimes(1);
    expect(page.getByText(t("session.logout-failed")).elements()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
  });

  it("signed out and offline, shows the bar on the secret's page, and Logga in still leads to the login page, which takes no call", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const app = await renderApp(invitationClient().client, address);
    await createIdentity();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    const signIn = page.getByRole("button", { name: t("outside.sign-in-again") });
    await expect.element(signIn).not.toHaveAttribute("aria-disabled");
    await signIn.click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(app.location()).toBe("/login");
  });
});

describe("Koppla ihop med befintligt NortFox ID (W3)", () => {
  it("with person Y's session live, signs in on the page, and the invitation goes to that identity, not to Y; the picker then says so", async () => {
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY });
    const app = await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(joined()).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(browser.accepter).toBe(NORA);
    expect(calls.indexOf("acceptInvitation")).toBeGreaterThan(calls.indexOf("loginWithPassword"));
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    // The picker shows the person who signed in on the page.
    await expect.element(page.getByText(`${NORA.user.name}, ${NORA.user.email}`)).toBeVisible();
  });

  it("signs in with the password and the code only: no sign-in button, no BankID, and no link that would leave the page", async () => {
    const { client, calls } = invitationClient();
    await renderApp(client, address);
    await existingWay().click();
    await expect.element(signInButton()).toBeVisible();
    expect(document.querySelectorAll("[data-sign-in]")).toHaveLength(0);
    expect(page.getByRole("button", { name: t("login.with-bankid") }).elements()).toEqual([]);
    expect(page.getByRole("link", { name: t("login.forgot") }).elements()).toEqual([]);
    expect(page.getByRole("link", { name: t("login.use-recovery-code") }).elements()).toEqual([]);
    expect(calls).not.toContain("getLoginMethods");
  });

  it("keeps focus on the choice: the arrows move between the two ways, a click keeps it on the way, and Tab then reaches the sign-in's first field", async () => {
    await renderApp(invitationClient().client, address);
    await expect.element(heading()).toHaveFocus();
    await userEvent.tab();
    await expect.element(newWay()).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(existingWay()).toHaveAttribute("aria-checked", "true");
    await expect.element(signInButton()).toBeVisible();
    await expect.element(existingWay()).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(newWay()).toHaveAttribute("aria-checked", "true");
    await expect.element(newWay()).toHaveFocus();
    await existingWay().click();
    await expect.element(signInButton()).toBeVisible();
    await expect.element(existingWay()).toHaveFocus();
    await userEvent.tab();
    await expect.element(page.getByLabelText(t("login.identifier"))).toHaveFocus();
  });

  it("accepts with no new identity after the sign-in, and only then tells the session, so the page keeps its token and its step", async () => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>();
    const answer = deferred<InvitationAcceptance>();
    const { client, calls } = invitationClient({ acceptInvitation });
    acceptInvitation.mockImplementation(() => {
      calls.push("acceptInvitation");
      return answer.promise;
    });
    // The session is told of a sign-in in this tab, and tells the other tabs of it at once.
    const heard: unknown[] = [];
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (isNews(event.data)) {
        heard.push(event.data);
      }
    });
    const app = await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.poll(() => acceptInvitation.mock.calls.length).toBe(1);
    expect(acceptInvitation.mock.calls[0]?.[0]).toEqual({ token: TOKEN });
    expect(calls.indexOf("acceptInvitation")).toBeGreaterThan(calls.indexOf("loginWithPassword"));
    // The page keeps its step while it accepts. It reads for itself whose session it made, once, and tells the session nothing yet.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.slice(calls.indexOf("loginWithPassword")).filter((call) => call === "getSession")).toHaveLength(1);
    expect(heard).toEqual([]);
    expect(whoIsSignedIn().elements()).toEqual([]);
    await expect.element(signInButton()).toHaveAttribute("aria-busy", "true");
    answer.resolve(accepted());
    await expect.element(joined()).toBeVisible();
    expect(app.location()).toBe("/companies");
    await expect.poll(() => heard).toEqual([{ news: "signed-in" }]);
    other.close();
  });

  it("shows a failed acceptance after the sign-in on the page, and Försök igen accepts again with no new sign-in", async () => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockResolvedValueOnce(accepted());
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>();
    const { client, browser } = invitationClient({ acceptInvitation, loginWithPassword });
    loginWithPassword.mockImplementation(() => {
      browser.session = NORA;
      return Promise.resolve({ outcome: "signed-in" });
    });
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("invitation.not-accepted") }))).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(joined()).toBeVisible();
    expect(loginWithPassword).toHaveBeenCalledTimes(1);
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
  });

  it("keeps Försök igen busy while it accepts again, with no Logga in beside it, so a click or Enter meanwhile sends no second sign-in and no second acceptance", async () => {
    const held = deferred<InvitationAcceptance>();
    const acceptInvitation = vi
      .fn<Operations["acceptInvitation"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockImplementationOnce(() => held.promise)
      .mockRejectedValue(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid."));
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>();
    const { client, browser } = invitationClient({ acceptInvitation, loginWithPassword });
    loginWithPassword.mockImplementation(() => {
      browser.session = NORA;
      return Promise.resolve({ outcome: "signed-in" });
    });
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await retryButton().click();
    await expect.poll(() => acceptInvitation.mock.calls.length).toBe(2);
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    expect(signInButton().elements()).toEqual([]);
    await retryButton().click({ force: true });
    await userEvent.keyboard("{Enter}");
    // The other way and back: the page keeps the acceptance that runs, and shows no form meanwhile.
    await newWay().click();
    await existingWay().click();
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    expect(signInButton().elements()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(loginWithPassword).toHaveBeenCalledTimes(1);
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
    held.resolve(accepted());
    await expect.element(joined()).toBeVisible();
    expect(linkGone().elements()).toEqual([]);
  });

  it("Försök igen of a failed sign-in that then signs in says no longer that nobody is signed in, while the invitation is accepted (#232)", async () => {
    const answer = deferred<InvitationAcceptance>();
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => answer.promise);
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."));
    const { client, browser } = invitationClient({ acceptInvitation, loginWithPassword });
    loginWithPassword.mockImplementation(() => {
      browser.session = NORA;
      return Promise.resolve({ outcome: "signed-in" });
    });
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByText(t("outside.server-failed"))).toBeVisible();
    await retryButton().click();
    await expect.poll(() => acceptInvitation.mock.calls.length).toBe(1);
    await expect.poll(() => page.getByRole("alert").elements()).toEqual([]);
    await expect.element(signInButton()).toHaveAttribute("aria-busy", "true");
    await expect.element(signInButton()).toHaveFocus();
    answer.resolve(accepted());
    await expect.element(joined()).toBeVisible();
    expect(loginWithPassword).toHaveBeenCalledTimes(2);
  });

  it("shows already-member on the form, with the server's text", async () => {
    await renderApp(invitationClient({ acceptInvitation: () => Promise.reject(refusal(422, "already-member", "Made-up detail of already-member.")) }).client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of already-member.")).toBeVisible();
    await expect.element(signInButton()).toBeVisible();
  });

  it("shows the refusal too when the page cannot read whose session its sign-in made", async () => {
    let signedIn = false;
    const { client } = invitationClient({
      getSession: () => Promise.reject(signedIn ? refusal(500, "internal-error", "Made-up detail.") : SIGNED_OUT()),
      loginWithPassword: () => {
        signedIn = true;
        return Promise.resolve({ outcome: "signed-in" });
      },
      acceptInvitation: () => Promise.reject(refusal(422, "already-member", "Made-up detail of already-member.")),
    });
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of already-member.")).toBeVisible();
    await expect.element(signInButton()).toBeVisible();
  });

  it("with person Y's session live, names Y no longer once the page's own sign-in has replaced Y's session, also when the acceptance then fails", async () => {
    const { client, browser } = invitationClient({ session: ANOTHER_IN_COMPANY, acceptInvitation: () => Promise.reject(refusal(422, "already-member", "Made-up detail of already-member.")) });
    await renderApp(client, address);
    await expect.element(page.getByRole("region", { name: t("signed-in.label") })).toBeVisible();
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of already-member.")).toBeVisible();
    expect(browser.session).toBe(NORA);
    expect(page.getByRole("region", { name: t("signed-in.label") }).elements()).toEqual([]);
    expect(page.getByText(ANOTHER_IN_COMPANY.user.name).elements()).toEqual([]);
    expect(page.getByText(ANOTHER_IN_COMPANY.user.email).elements()).toEqual([]);
  });

  it("with person Y's session live, never shows Y's picker: the landing waits for the read of the session that the page's sign-in made", async () => {
    const read = deferred<Session>();
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY });
    const app = await renderApp(
      fakeClient({
        ...client,
        // The session's read after the acceptance waits for the test; the page's own read of whose session it made answers.
        getSession: (options) => {
          if (browser.accepter === NORA) {
            calls.push("the read after the acceptance");
            return read.promise;
          }
          return client.getSession(options);
        },
      }),
      address,
    );
    await existingWay().click();
    await signInHere();
    await expect.poll(() => calls).toContain("the read after the acceptance");
    expect(calls.indexOf("acceptInvitation")).toBeLessThan(calls.indexOf("the read after the acceptance"));
    // Another tab has read that session, and tells its idle time: this tab has not read it (U1).
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ idleTimeout: 15 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    other.close();
    expect(app.location()).toBe(address);
    expect(page.getByRole("heading", { name: t("companies.title") }).elements()).toEqual([]);
    expect(calls).not.toContain("listCompanies");
    expect(calls).not.toContain("listRecentCompanies");
    read.resolve(NORA);
    await expect.element(joined()).toBeVisible();
    expect(app.location()).toBe("/companies");
    await expect.element(page.getByText(`${NORA.user.name}, ${NORA.user.email}`)).toBeVisible();
    expect(page.getByText(ANOTHER_IN_COMPANY.user.email).elements()).toEqual([]);
  });
});

describe("the two ways, while one of them runs (W3)", () => {
  const NEW_PASSWORD = "noras nya lösenord i testet";

  it("keeps Skapa NortFox ID busy while it runs, so a second click and Enter send nothing", async () => {
    const held = deferred<InvitationAcceptance>();
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => held.promise);
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity();
    await expect.element(createButton()).toHaveAttribute("aria-busy", "true");
    await createButton().click({ force: true });
    await passwordField().click();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
    held.resolve(accepted(URI));
    await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.created") })).toBeVisible();
  });

  it("holds the sign-in of the other way while a new NortFox ID is made, and shows it still running, with what was typed, when the person comes back", async () => {
    const held = deferred<InvitationAcceptance>();
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => held.promise);
    const { client, calls } = invitationClient({ acceptInvitation });
    await renderApp(client, address);
    await newWay().click();
    await firstNameField().fill("Nora Li");
    await lastNameField().fill("Vik Testsson");
    await passwordField().fill(NEW_PASSWORD);
    await createButton().click();
    await expect.poll(() => acceptInvitation.mock.calls.length).toBe(1);
    await existingWay().click();
    await expect.element(signInButton()).toHaveAttribute("aria-busy", "true");
    await page.getByLabelText(t("login.identifier")).fill("nora.vik@example.org");
    await passwordOf("existing").fill("noras lösenord i testet");
    await userEvent.keyboard("{Enter}");
    await signInButton().click({ force: true });
    await newWay().click();
    await expect.element(createButton()).toHaveAttribute("aria-busy", "true");
    await expect.element(firstNameField()).toHaveValue("Nora Li");
    await expect.element(lastNameField()).toHaveValue("Vik Testsson");
    await expect.element(passwordOf("new")).toHaveValue(NEW_PASSWORD);
    await createButton().click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).not.toContain("loginWithPassword");
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
    held.resolve(accepted(URI));
    await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.created") })).toBeVisible();
  });

  it("holds Försök igen of the other way too while a new NortFox ID is made", async () => {
    const held = deferred<InvitationAcceptance>();
    const acceptInvitation = vi
      .fn<Operations["acceptInvitation"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockImplementation(() => held.promise);
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(retryButton()).toBeVisible();
    await newWay().click();
    await passwordField().fill(NEW_PASSWORD);
    await createButton().click();
    await expect.poll(() => acceptInvitation.mock.calls.length).toBe(2);
    await existingWay().click();
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    await retryButton().click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
  });

  it("holds Försök igen of the other way's failed sign-in too while a new NortFox ID is made", async () => {
    const held = deferred<InvitationAcceptance>();
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => held.promise);
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(invitationClient({ acceptInvitation, loginWithPassword }).client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed"))).toBeVisible();
    await expect.element(retryButton()).not.toHaveAttribute("aria-busy", "true");
    await newWay().click();
    await passwordOf("new").fill(NEW_PASSWORD);
    await createButton().click();
    await expect.poll(() => acceptInvitation.mock.calls.length).toBe(1);
    await existingWay().click();
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    await retryButton().click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(loginWithPassword).toHaveBeenCalledTimes(1);
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
    held.resolve(accepted(URI));
    await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.created") })).toBeVisible();
  });

  it.each([
    ["a refusal of the form", refusal(422, "email-taken", "Made-up detail of email-taken."), "Made-up detail of email-taken."],
    ["the server's failure", refusal(500, "internal-error", "Made-up detail."), t("outside.server-failed-then", { what: t("invitation.not-accepted") })],
  ])("shows %s, which came while the other way showed, when the person comes back, and leaves focus on the choice", async (_case, refused, text) => {
    const held = deferred<InvitationAcceptance>();
    await renderApp(invitationClient({ acceptInvitation: () => held.promise }).client, address);
    await createIdentity(NEW_PASSWORD);
    await existingWay().click();
    await expect.element(signInButton()).toHaveAttribute("aria-busy", "true");
    held.reject(refused);
    await expect.element(signInButton()).not.toHaveAttribute("aria-busy", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
    await expect.element(existingWay()).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(page.getByRole("alert").getByText(text)).toBeVisible();
    await expect.element(newWay()).toHaveFocus();
    await expect.element(passwordOf("new")).toHaveValue(NEW_PASSWORD);
    expect(primaries()).toEqual([t("invitation.create")]);
  });

  it("holds Skapa NortFox ID while the sign-in of the other way runs, and keeps that sign-in and its next step when the person comes back", async () => {
    const held = deferred<{ outcome: "totp-required"; challenge: string }>();
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>(() => held.promise);
    const { client, browser, calls } = invitationClient({ loginWithPassword });
    const verifyTotp = vi.fn<Operations["verifyTotp"]>(() => {
      browser.session = NORA;
      return Promise.resolve();
    });
    await renderApp(fakeClient({ ...client, verifyTotp }), address);
    await existingWay().click();
    await signInHere();
    await expect.poll(() => loginWithPassword.mock.calls.length).toBe(1);
    await newWay().click();
    await expect.element(createButton()).toHaveAttribute("aria-busy", "true");
    await passwordOf("new").fill(NEW_PASSWORD);
    await userEvent.keyboard("{Enter}");
    await createButton().click({ force: true });
    await existingWay().click();
    await expect.element(signInButton()).toHaveAttribute("aria-busy", "true");
    await expect.element(page.getByLabelText(t("login.identifier"))).toHaveValue("nora.vik@example.org");
    await signInButton().click({ force: true });
    await newWay().click();
    expect(loginWithPassword).toHaveBeenCalledTimes(1);
    expect(calls).not.toContain("acceptInvitation");
    held.resolve({ outcome: "totp-required", challenge: CHALLENGE });
    await expect.element(createButton()).not.toHaveAttribute("aria-busy", "true");
    await expect.element(newWay()).toHaveFocus();
    await existingWay().click();
    await expect.element(page.getByLabelText(t("login.code"))).toBeVisible();
    await expect.element(existingWay()).toHaveFocus();
    await page.getByLabelText(t("login.code")).fill("123456");
    await signInButton().click();
    await expect.element(joined()).toBeVisible();
    expect(verifyTotp).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call === "acceptInvitation")).toHaveLength(1);
  });

  it.each(["Logga in", "Försök igen"])("keeps %s, and Skapa NortFox ID, busy after the acceptance too, until the page has read the session and goes to the picker", async (button) => {
    const read = deferred<Session>();
    const { client, browser, calls } = invitationClient();
    let refusals = button === "Försök igen" ? 1 : 0;
    await renderApp(
      fakeClient({
        ...client,
        acceptInvitation: (input, options) => {
          if (refusals > 0) {
            refusals -= 1;
            return Promise.reject(refusal(500, "internal-error", "Made-up detail."));
          }
          return client.acceptInvitation(input, options);
        },
        getSession: (options) => {
          if (browser.accepter === NORA) {
            calls.push("the read after the acceptance");
            return read.promise;
          }
          return client.getSession(options);
        },
      }),
      address,
    );
    await existingWay().click();
    await signInHere();
    const pressed = button === "Försök igen" ? retryButton() : signInButton();
    if (button === "Försök igen") {
      await retryButton().click();
    }
    await expect.poll(() => calls).toContain("the read after the acceptance");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(pressed).toHaveAttribute("aria-busy", "true");
    await pressed.click({ force: true });
    await newWay().click();
    await expect.element(createButton()).toHaveAttribute("aria-busy", "true");
    expect(calls.filter((call) => call === "loginWithPassword")).toHaveLength(1);
    expect(calls.filter((call) => call === "acceptInvitation")).toHaveLength(1);
    read.resolve(NORA);
    await expect.element(joined()).toBeVisible();
  });

  it("shows the picker with its notice once the session can be read again, when the page's own read of it after the acceptance fails", async () => {
    const { client, browser, calls } = invitationClient();
    const app = await renderApp(
      fakeClient({
        ...client,
        getSession: (options) => {
          if (browser.accepter === NORA && !calls.includes("the failed read")) {
            calls.push("the failed read");
            return Promise.reject(refusal(500, "internal-error", "Made-up detail."));
          }
          return client.getSession(options);
        },
      }),
      address,
    );
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert").getByText(t("app.session-failed"))).toBeVisible();
    await retryButton().click();
    await expect.element(joined()).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(calls.filter((call) => call === "acceptInvitation")).toHaveLength(1);
  });

  it("goes to the login page, with the notice that the person is now in the company, when the session has ended before the page has read it after the acceptance", async () => {
    const { client, browser } = invitationClient();
    const app = await renderApp(
      fakeClient({
        ...client,
        acceptInvitation: async (input, options) => {
          const answer = await client.acceptInvitation(input, options);
          browser.session = undefined;
          return answer;
        },
      }),
      address,
    );
    await existingWay().click();
    await signInHere();
    await expect.element(joined()).toBeVisible();
    expect(app.location()).toBe("/login");
    await expect.element(signInButton()).not.toHaveAttribute("aria-busy", "true");
    // The sign-in there opens the app, and the notice is gone with the page.
    await signInHere();
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(joined().elements()).toEqual([]);
  });
});

/** A sign-in with a code whose challenge works once, as the server's does: a second use gets the refusal of a wrong code. */
function codeSteps(browser: { session: Session | undefined }) {
  let used = false;
  return {
    loginWithPassword: vi.fn<Operations["loginWithPassword"]>(() => {
      used = false;
      return Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE });
    }),
    verifyTotp: vi.fn<Operations["verifyTotp"]>(() => {
      if (used) {
        return Promise.reject(refusal(422, "sign-in-failed", "Made-up detail of a used challenge."));
      }
      used = true;
      browser.session = NORA;
      return Promise.resolve();
    }),
  };
}

/** The client with a session read that answers with an object of its own each time, as the server's does. */
const eachReadAnew = (client: Operations) => fakeClient({ ...client, getSession: async (options) => structuredClone(await client.getSession(options)) });

async function signInWithCode(): Promise<void> {
  await signInHere();
  await page.getByLabelText(t("login.code")).fill("123456");
  await signInButton().click();
}

describe("a failed acceptance after the page's own sign-in (W3)", () => {
  const notAccepted = () => page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("invitation.not-accepted") }));

  it.each([
    ["signed out before", undefined],
    ["with person Y's session live before", ANOTHER_IN_COMPANY],
  ] as const)("stays, with its Försök igen, when the tab comes back and finds the session that the page made, %s: the page then names that person, and accepts with no new sign-in", async (_case, session) => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockResolvedValueOnce(accepted());
    const { client, calls } = invitationClient({ session, acceptInvitation });
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(notAccepted()).toBeVisible();
    await tabComesBack(calls);
    await expect.element(whoIsSignedIn().getByText(t("signed-in.as", { name: NORA.user.name }))).toBeVisible();
    await expect.element(notAccepted()).toBeVisible();
    await expect.element(existingWay()).toHaveAttribute("aria-checked", "true");
    expect(page.getByText(ANOTHER_IN_COMPANY.user.name).elements()).toEqual([]);
    await retryButton().click();
    await expect.element(joined()).toBeVisible();
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
    expect(calls.filter((call) => call === "loginWithPassword")).toHaveLength(1);
  });

  it.each([
    ["a refusal", refusal(422, "already-member", "Made-up detail of already-member.")],
    ["the server's failure", refusal(500, "internal-error", "Made-up detail.")],
  ])("with the same person's session live before, names that person again once the tab comes back, after %s", async (_case, refused) => {
    const { client, calls } = invitationClient({ session: NORA, acceptInvitation: () => Promise.reject(refused) });
    await renderApp(eachReadAnew(client), address);
    await expect.element(whoIsSignedIn()).toBeVisible();
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert")).toBeVisible();
    // Until the page has read the session that its sign-in made, it names no one.
    expect(whoIsSignedIn().elements()).toEqual([]);
    await tabComesBack(calls);
    await expect.element(whoIsSignedIn().getByText(t("signed-in.as", { name: NORA.user.name }))).toBeVisible();
    await expect.element(whoIsSignedIn().getByRole("button", { name: t("session.logout") })).toBeVisible();
  });

  it("with person Y's session live, names Y again when Y has signed in anew in another tab since", async () => {
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY, acceptInvitation: () => Promise.reject(refusal(422, "already-member", "Made-up detail of already-member.")) });
    await renderApp(eachReadAnew(client), address);
    await expect.element(whoIsSignedIn()).toBeVisible();
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert")).toBeVisible();
    expect(whoIsSignedIn().elements()).toEqual([]);
    browser.session = ANOTHER_IN_COMPANY;
    await tabComesBack(calls);
    await expect.element(whoIsSignedIn().getByText(t("signed-in.as", { name: ANOTHER_IN_COMPANY.user.name }))).toBeVisible();
  });

  it("names no one after a failed acceptance when another tab changed the person while the page's own sign-in ran: that sign-in replaced the changed session too", async () => {
    const held = deferred<{ outcome: "signed-in" }>();
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>(() => held.promise);
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY, loginWithPassword, acceptInvitation: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) });
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.poll(() => loginWithPassword.mock.calls.length).toBe(1);
    browser.session = SESSION;
    await tabComesBack(calls);
    await expect.element(whoIsSignedIn().getByText(SESSION.user.email)).toBeVisible();
    browser.session = NORA;
    held.resolve({ outcome: "signed-in" });
    await expect.element(notAccepted()).toBeVisible();
    expect(whoIsSignedIn().elements()).toEqual([]);
    expect(page.getByText(SESSION.user.email).elements()).toEqual([]);
    expect(page.getByText(ANOTHER_IN_COMPANY.user.email).elements()).toEqual([]);
  });

  it.each([
    ["another person's", ANOTHER_IN_COMPANY],
    ["the same person's", NORA],
  ])("moves focus to the heading when the page's own sign-in replaces %s session and takes Logga ut från NortFox away with the focus on it", async (_whose, session) => {
    const login = deferred<{ outcome: "signed-in" }>();
    const acceptance = deferred<InvitationAcceptance>();
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>(() => login.promise);
    const { client, browser, calls } = invitationClient({ session, loginWithPassword, acceptInvitation: () => acceptance.promise });
    await renderApp(eachReadAnew(client), address);
    await existingWay().click();
    await signInHere();
    await expect.poll(() => loginWithPassword.mock.calls.length).toBe(1);
    (whoIsSignedIn().getByRole("button", { name: t("session.logout") }).element() as HTMLElement).focus();
    browser.session = NORA;
    login.resolve({ outcome: "signed-in" });
    await expect.poll(() => whoIsSignedIn().elements()).toEqual([]);
    await expect.element(heading()).toHaveFocus();
    // The tab then reads the session that the page made, and names that person: focus stays.
    await tabComesBack(calls);
    await expect.element(whoIsSignedIn().getByText(NORA.user.email)).toBeVisible();
    await expect.element(heading()).toHaveFocus();
    acceptance.reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(page.getByRole("alert")).toHaveFocus();
  });

  it("names no one while the session cannot be read, and gives focus to the heading when the person and their logout have gone meanwhile (#231)", async () => {
    const session: { live: Session | undefined; readable: boolean } = { live: ANOTHER_IN_COMPANY, readable: true };
    const { client } = invitationClient({
      getSession: () =>
        session.readable ? (session.live === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(session.live)) : Promise.reject(refusal(500, "internal-error", "Made-up detail.")),
    });
    await renderApp(client, address);
    await expect.element(whoIsSignedIn().getByText(ANOTHER_IN_COMPANY.user.email)).toBeVisible();
    (whoIsSignedIn().getByRole("button", { name: t("session.logout") }).element() as HTMLElement).focus();
    session.readable = false;
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-out" });
    other.close();
    await expect.element(page.getByRole("alert").getByText(t("app.session-failed"))).toBeVisible();
    expect(whoIsSignedIn().elements()).toEqual([]);
    expect(page.getByText(ANOTHER_IN_COMPANY.user.email).elements().filter((one) => one.checkVisibility())).toEqual([]);
    session.live = undefined;
    session.readable = true;
    await retryButton().click();
    await expect.element(heading()).toHaveFocus();
    expect(page.getByText(ANOTHER_IN_COMPANY.user.email).elements()).toEqual([]);
  });

  /** The page's client, whose session cannot be read while the test says so, and the look over the page. */
  function unreadableAtTimes(client: Operations) {
    const session = { readable: true };
    return {
      session,
      client: fakeClient({ ...client, getSession: (options) => (session.readable && navigator.onLine ? client.getSession(options) : Promise.reject(navigator.onLine ? refusal(500, "internal-error", "Made-up detail.") : dropped())) }),
    };
  }

  /** Another tab tells of a sign-in, and this tab's read of the session fails, so the look or the offline bar shows over the page. */
  async function failsToRead(): Promise<void> {
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    other.close();
    await expect.element(navigator.onLine ? page.getByRole("alert").getByText(t("app.session-failed")) : page.getByRole("status").getByText(t("app.session-offline"))).toBeVisible();
  }

  it("gives focus back to the field where it was, not to the message of a logout that had failed before the session could not be read (#231)", async () => {
    const page_ = invitationClient({ session: ANOTHER_IN_COMPANY, logout: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) });
    const { client, session } = unreadableAtTimes(page_.client);
    await renderApp(client, address);
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    await newWay().click();
    await passwordField().fill("noras nya lösenord i testet");
    session.readable = false;
    await failsToRead();
    session.readable = true;
    await retryButton().click();
    await expect.element(logoutFailed()).toBeVisible();
    await expect.element(passwordField()).toHaveFocus();
  });

  it("gives focus to the message of a logout that fails while the session cannot be read (#231)", async () => {
    const logout = heldWrite<undefined>();
    const { client, session } = unreadableAtTimes(invitationClient({ session: ANOTHER_IN_COMPANY, logout: logout.call }).client);
    await renderApp(client, address);
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.poll(() => logout.keys.length).toBe(1);
    session.readable = false;
    await failsToRead();
    logout.answer().reject(refusal(500, "internal-error", "Made-up detail."));
    await new Promise((resolve) => setTimeout(resolve, 100));
    session.readable = true;
    await retryButton().click();
    await expect.element(logoutFailed()).toBeVisible();
    await expect.element(whoIsSignedIn().getByRole("alert")).toHaveFocus();
  });

  it.each([
    ["a click on Logga in", () => signInButton().click()],
    ["Enter in the password's field", () => userEvent.keyboard("{Enter}")],
  ])("gives focus to the code's field when the sign-in, sent by %s, goes on to its code step while the session cannot be read (#231)", async (_how, sends) => {
    const login = deferred<{ outcome: "totp-required"; challenge: string }>();
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>(() => login.promise);
    const { client, session } = unreadableAtTimes(invitationClient({ loginWithPassword }).client);
    await renderApp(client, address);
    await existingWay().click();
    await page.getByLabelText(t("login.identifier")).fill("nora.vik@example.org");
    await passwordOf("existing").fill("noras lösenord i testet");
    await sends();
    await expect.poll(() => loginWithPassword.mock.calls.length).toBe(1);
    session.readable = false;
    await failsToRead();
    login.resolve({ outcome: "totp-required", challenge: CHALLENGE });
    await new Promise((resolve) => setTimeout(resolve, 100));
    session.readable = true;
    await retryButton().click();
    await expect.element(page.getByLabelText(t("login.code"))).toHaveFocus();
  });

  it("gives focus to what did not happen when the acceptance fails offline under the offline bar (#231)", async () => {
    const acceptance = deferred<InvitationAcceptance>();
    const { client } = unreadableAtTimes(invitationClient({ acceptInvitation: () => acceptance.promise }).client);
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(signInButton()).toHaveAttribute("aria-busy", "true");
    goOffline();
    await failsToRead();
    acceptance.reject(dropped());
    await new Promise((resolve) => setTimeout(resolve, 100));
    goOnline();
    await expect.element(page.getByText(t("invitation.not-accepted"), { exact: true })).toBeVisible();
    await expect.element(page.getByText(t("invitation.not-accepted"), { exact: true })).toHaveFocus();
    await expect.element(retryButton()).toBeVisible();
  });

  it("gives focus to the message of an acceptance that fails under the look, though a field of the other way, which is hidden, was refused before (#231)", async () => {
    const acceptance = deferred<InvitationAcceptance>();
    const { client, session } = unreadableAtTimes(invitationClient({ acceptInvitation: () => acceptance.promise }).client);
    await renderApp(client, address);
    await newWay().click();
    await createButton().click();
    await expect.element(passwordField()).toHaveAttribute("aria-invalid", "true");
    await existingWay().click();
    await page.getByLabelText(t("login.identifier")).fill("nora.vik@example.org");
    await passwordOf("existing").fill("noras lösenord i testet");
    await signInButton().click();
    await expect.element(signInButton()).toHaveAttribute("aria-busy", "true");
    session.readable = false;
    await failsToRead();
    acceptance.reject(refusal(500, "internal-error", "Made-up detail."));
    await new Promise((resolve) => setTimeout(resolve, 100));
    session.readable = true;
    await retryButton().click();
    await expect.element(notAccepted()).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
  });

  it.each([
    ["the server failed", "the server fails", "that person", NORA],
    ["the server failed", "the browser is offline", "that person", NORA],
    ["the browser went offline", "the server fails", "that person", NORA],
    ["the server failed", "the server fails", "another person", SESSION],
  ])("keeps an acceptance that failed since %s, with its choice and its Försök igen, hidden, while the session cannot be read since %s, and then names %s (#231)", async (first, why, _who, after) => {
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY });
    let readable = true;
    let fails = true;
    await renderApp(
      fakeClient({
        ...client,
        getSession: (options) => (readable ? client.getSession(options) : Promise.reject(why === "the server fails" ? refusal(500, "internal-error", "Made-up detail.") : dropped())),
        acceptInvitation: (input, options) => {
          if (fails) {
            calls.push("the failed acceptance");
            if (first === "the server failed") {
              return Promise.reject(refusal(500, "internal-error", "Made-up detail."));
            }
            goOffline();
            return Promise.reject(dropped());
          }
          return client.acceptInvitation(input, options);
        },
      }),
      address,
    );
    await existingWay().click();
    await signInHere();
    const said = () => (first === "the server failed" ? notAccepted() : page.getByText(t("invitation.not-accepted"), { exact: true }));
    await expect.element(said()).toBeVisible();
    await expect.element(retryButton()).toBeVisible();
    goOnline();
    readable = false;
    if (why === "the browser is offline") {
      goOffline();
    }
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    other.close();
    const look = why === "the server fails" ? page.getByRole("alert").getByText(t("app.session-failed")) : page.getByRole("status").getByText(t("app.session-offline"));
    await expect.element(look).toBeVisible();
    // Nothing of the page shows or is read out, the person of the session read last among it.
    expect(page.getByRole("radio").elements()).toEqual([]);
    expect(page.getByRole("main").element().textContent).not.toContain(ANOTHER_IN_COMPANY.user.name);
    expect(page.getByText(t("signed-in.as", { name: ANOTHER_IN_COMPANY.user.name })).elements().filter((one) => one.checkVisibility())).toEqual([]);
    browser.session = after;
    readable = true;
    fails = false;
    if (why === "the server fails") {
      await retryButton().click();
    } else {
      goOnline();
    }
    await expect.element(said()).toBeVisible();
    await expect.element(existingWay()).toHaveAttribute("aria-checked", "true");
    await expect.element(whoIsSignedIn().getByText(after.user.email)).toBeVisible();
    expect(calls.filter((call) => call === "getInvitation")).toHaveLength(1);
    await retryButton().click();
    if (after === NORA) {
      await expect.element(joined()).toBeVisible();
      expect(browser.accepter).toBe(NORA);
    } else {
      // The session is not the one that the page made: the page asks for the sign-in again.
      await expect.element(signInButton()).toBeVisible();
      expect(calls).not.toContain("acceptInvitation");
    }
    expect(calls.filter((call) => call === "loginWithPassword")).toHaveLength(1);
    expect(calls.filter((call) => call === "the failed acceptance")).toHaveLength(1);
  });

  it.each([
    ["the tab's return", () => window.dispatchEvent(new Event("focus"))],
    [
      "another tab's news",
      () => {
        const other = new BroadcastChannel(TAB_CHANNEL);
        other.postMessage({ news: "company" });
        other.close();
      },
    ],
  ])("never names the person before when a read of the session, for %s, answers after the page's own sign-in: that read is made again, and the page then names the person who signed in (#233)", async (_why, asks) => {
    const old = deferred<Session>();
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY, acceptInvitation: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) });
    // The next read is held, and "held" once it is: a click may give the window its focus, whose own read comes before.
    let hold: "next" | "held" | undefined;
    const reads = () => calls.filter((call) => call === "getSession").length;
    await renderApp(
      eachReadAnew(
        fakeClient({
          ...client,
          getSession: (options) => {
            const answer = client.getSession(options);
            if (hold === "next") {
              hold = "held";
              return old.promise;
            }
            return answer;
          },
        }),
      ),
      address,
    );
    await expect.element(whoIsSignedIn().getByText(ANOTHER_IN_COMPANY.user.email)).toBeVisible();
    await existingWay().click();
    hold = "next";
    asks();
    await expect.poll(() => hold).toBe("held");
    const asked = reads();
    await signInHere();
    await expect.element(notAccepted()).toBeVisible();
    // The page has read whose session its sign-in made, and the tab has not: it names no one.
    expect(reads()).toBe(asked + 1);
    expect(whoIsSignedIn().elements()).toEqual([]);
    const news = vi.fn();
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      if (isNews(data)) {
        news(data);
      }
    });
    old.resolve(ANOTHER_IN_COMPANY);
    await expect.element(whoIsSignedIn().getByText(NORA.user.email)).toBeVisible();
    expect(reads()).toBe(asked + 2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    other.close();
    expect(news).not.toHaveBeenCalled();
    expect(page.getByText(ANOTHER_IN_COMPANY.user.email).elements()).toEqual([]);
    await expect.element(notAccepted()).toBeVisible();
    expect(browser.session).toBe(NORA);
  });

  it.each([
    ["in the same moment", (then: () => void) => { then(); }],
    ["a moment later", (then: () => void) => setTimeout(then, 0)],
  ])("never names the person before when a read of the session answers with them and the page's own sign-in succeeds %s, before the answer has reached the screen (#233)", async (_when, next) => {
    const old = deferred<Session>();
    const signsIn = deferred<undefined>();
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY, acceptInvitation: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) });
    let held: "next" | "held" | undefined;
    await renderApp(
      eachReadAnew(
        fakeClient({
          ...client,
          getSession: (options) => {
            if (held === "next") {
              held = "held";
              return old.promise;
            }
            return client.getSession(options);
          },
          loginWithPassword: async (...sent) => {
            await signsIn.promise;
            return client.loginWithPassword(...sent);
          },
        }),
      ),
      address,
    );
    await expect.element(whoIsSignedIn().getByText(ANOTHER_IN_COMPANY.user.email)).toBeVisible();
    await existingWay().click();
    await signInHere();
    held = "next";
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => held).toBe("held");
    old.resolve(ANOTHER_IN_COMPANY);
    next(() => {
      signsIn.resolve(undefined);
    });
    await expect.element(notAccepted()).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(browser.session).toBe(NORA);
    expect(whoIsSignedIn().elements()).toEqual([]);
    await tabComesBack(calls);
    await expect.element(whoIsSignedIn().getByText(NORA.user.email)).toBeVisible();
  });

  it("goes to the picker, not to the login page, when a read of the session that the page's own sign-in replaced finds it ended after the acceptance (#233)", async () => {
    const old = deferred<Session>();
    const fresh = deferred<Session>();
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY });
    let held: "old" | undefined;
    const app = await renderApp(
      fakeClient({
        ...client,
        getSession: (options) => {
          if (held === "old") {
            held = undefined;
            calls.push("the old read");
            return old.promise;
          }
          if (browser.accepter === NORA) {
            calls.push("the read after the acceptance");
            return fresh.promise;
          }
          return client.getSession(options);
        },
      }),
      address,
    );
    await existingWay().click();
    held = "old";
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => calls).toContain("the old read");
    await signInHere();
    await expect.poll(() => calls).toContain("the read after the acceptance");
    old.reject(SIGNED_OUT());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(app.location()).toBe(address);
    fresh.resolve(NORA);
    await expect.element(joined()).toBeVisible();
    expect(app.location()).toBe("/companies");
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
  });

  it.each([
    [
      "a choice of a company",
      "/companies",
      () => page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`, "u") }).click(),
      { ...ANOTHER_IN_COMPANY, company: COMPANY_B },
    ],
    [
      "a change of the language",
      "/",
      async () => {
        await expect.element(page.getByRole("button", { name: t("frame.open-menu"), exact: true })).toBeVisible();
        await openUserMenu(ANOTHER_IN_COMPANY.user.name);
        await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.language")}`, "u") }).click();
        await page.getByRole("menuitemradio", { name: t("language.en") }).click();
      },
      ANOTHER_IN_COMPANY,
    ],
  ])("never names the person before when %s that they started answers after the page's own sign-in (#233)", async (_what, path, start, after) => {
    const answer = deferred<undefined>();
    const sent = vi.fn();
    const held = async <T,>(value: T): Promise<T> => {
      sent();
      await answer.promise;
      return value;
    };
    const { client, calls } = invitationClient({
      session: ANOTHER_IN_COMPANY,
      acceptInvitation: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")),
      getMe: () => Promise.resolve(meIn(ANOTHER_IN_COMPANY, [])),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      selectCompany: () => held(after),
      updateMe: () => held({ user: { ...after.user, language: "en" }, twoStep: "new_device_90_days", oidcLinks: [] } as unknown as Profile),
    });
    await renderAppInHistory(client, path);
    await start();
    await expect.poll(() => sent.mock.calls.length).toBe(1);
    history.pushState(null, "", address);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await expect.element(whoIsSignedIn().getByText(ANOTHER_IN_COMPANY.user.email)).toBeVisible();
    await existingWay().click();
    await signInHere();
    await expect.element(notAccepted()).toBeVisible();
    expect(whoIsSignedIn().elements()).toEqual([]);
    const reads = calls.filter((call) => call === "getSession").length;
    answer.resolve(undefined);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(page.getByText(ANOTHER_IN_COMPANY.user.email).elements()).toEqual([]);
    expect(document.documentElement.lang).toBe("sv");
    await expect.element(notAccepted()).toBeVisible();
    expect(calls.filter((call) => call === "getSession")).toHaveLength(reads);
  });

  it.each([
    ["the same person", NORA],
    ["another person", ANOTHER_IN_COMPANY],
  ])("leaves the picker as it is when a logout of %s that started before the page's own sign-in gets its 401 after the acceptance: that session is not the one that lives (#238)", async (_case, before) => {
    const logout = heldWrite<undefined>();
    const { client, browser, calls } = invitationClient({ session: before, logout: logout.call });
    const app = await renderApp(client, address);
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.poll(() => logout.keys.length).toBe(1);
    await existingWay().click();
    await signInHere();
    await expect.element(joined()).toBeVisible();
    const reads = calls.filter((call) => call === "getSession").length;
    const news = vi.fn();
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      if (isNews(data)) {
        news(data);
      }
    });
    logout.answer().reject(SIGNED_OUT());
    await new Promise((resolve) => setTimeout(resolve, 200));
    other.close();
    await expect.element(joined()).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(news).not.toHaveBeenCalled();
    expect(calls.filter((call) => call === "getSession")).toHaveLength(reads);
    expect(browser.session).toBe(NORA);
    // The old logout is over: the button logs the new session out, with a key of its own.
    const logoutButton = page.getByRole("button", { name: t("session.logout") });
    await expect.element(logoutButton).not.toHaveAttribute("aria-busy");
    await logoutButton.click();
    await expect.poll(() => logout.keys.length).toBe(2);
    expect(logout.keys[1]).not.toBe(logout.keys[0]);
    // A 401 of the session that lives ends it.
    logout.answer().reject(SIGNED_OUT());
    await expect.element(signInButton()).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("takes the last acceptance's refusal away as the next sign-in is sent: its own refusal stands alone, and none stands over its code step", async () => {
    const { client, browser } = invitationClient({ acceptInvitation: () => Promise.reject(refusal(422, "already-member", "Made-up detail of already-member.")) });
    const steps = codeSteps(browser);
    await renderApp(fakeClient({ ...client, ...steps }), address);
    await existingWay().click();
    await signInWithCode();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of already-member.")).toBeVisible();
    steps.loginWithPassword.mockRejectedValueOnce(refusal(422, "sign-in-failed", "Made-up detail of a wrong password."));
    await signInHere();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of a wrong password.")).toBeVisible();
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    await signInHere();
    await expect.element(page.getByLabelText(t("login.code"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows what failed also when the tab comes back while the acceptance runs, and starts no second one meanwhile", async () => {
    const held = deferred<InvitationAcceptance>();
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => held.promise);
    const { client, calls } = invitationClient({ acceptInvitation });
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.poll(() => acceptInvitation.mock.calls.length).toBe(1);
    await tabComesBack(calls);
    // The form is still there, and still busy: also after the other way and back.
    await expect.element(signInButton()).toHaveAttribute("aria-busy", "true");
    await newWay().click();
    await expect.element(createButton()).toHaveAttribute("aria-busy", "true");
    await existingWay().click();
    await expect.element(signInButton()).toHaveAttribute("aria-busy", "true");
    held.reject(refusal(422, "already-member", "Made-up detail of already-member."));
    await expect.element(page.getByRole("alert").getByText("Made-up detail of already-member.")).toBeVisible();
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call === "loginWithPassword")).toHaveLength(1);
  });

  it.each([
    ["429", refusal(429, "too-many-requests", "Made-up detail of a busy address.")],
    ["503", refusal(503, "server-busy", "Made-up detail of a busy address.")],
  ])("shows a %s's text in the warning look, and Försök igen in the form's place, which accepts again: the used code is never sent twice", async (_status, refused) => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>().mockRejectedValueOnce(refused).mockResolvedValueOnce(accepted());
    const { client, browser } = invitationClient();
    const steps = codeSteps(browser);
    await renderApp(fakeClient({ ...client, ...steps, acceptInvitation }), address);
    await existingWay().click();
    await signInWithCode();
    const warning = page.getByRole("alert");
    await expect.element(warning.getByText("Made-up detail of a busy address.")).toBeVisible();
    await expect.element(warning).toHaveAttribute("data-look", "warning");
    await expect.element(warning).toHaveFocus();
    expect(signInButton().elements()).toEqual([]);
    expect(page.getByLabelText(t("login.code")).elements()).toEqual([]);
    // The one primary of the view.
    expect([...document.querySelectorAll(".cn-button-variant-default")].map((button) => button.textContent)).toEqual([t("outside.retry")]);
    await retryButton().click();
    await expect.element(joined()).toBeVisible();
    expect(steps.verifyTotp).toHaveBeenCalledTimes(1);
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
  });

  it("shows that no answer came in 30 seconds, and Försök igen in the form's place, which accepts again with no new sign-in", async () => {
    const acceptInvitation = vi
      .fn<Operations["acceptInvitation"]>()
      .mockRejectedValueOnce(new CallFailed({ kind: "timeout" }))
      .mockResolvedValueOnce(accepted());
    const { client, browser } = invitationClient();
    const steps = codeSteps(browser);
    await renderApp(fakeClient({ ...client, ...steps, acceptInvitation }), address);
    await existingWay().click();
    await signInWithCode();
    await expect.element(page.getByRole("alert").getByText(t("outside.timeout-then", { what: t("invitation.not-accepted") }))).toBeVisible();
    expect(signInButton().elements()).toEqual([]);
    expect(page.getByLabelText(t("login.code")).elements()).toEqual([]);
    await retryButton().click();
    await expect.element(joined()).toBeVisible();
    expect(steps.verifyTotp).toHaveBeenCalledTimes(1);
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
  });

  it("offline, says that the invitation is not accepted, and Försök igen accepts again once the browser is back, when the page has read whose session its sign-in made", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const acceptInvitation = vi
      .fn<Operations["acceptInvitation"]>()
      .mockImplementationOnce(() => {
        online.mockReturnValue(false);
        return Promise.reject(new TypeError("Failed to fetch"));
      })
      .mockResolvedValueOnce(accepted());
    const { client, browser } = invitationClient();
    const steps = codeSteps(browser);
    await renderApp(fakeClient({ ...client, ...steps, acceptInvitation }), address);
    await existingWay().click();
    await signInWithCode();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(page.getByText(t("invitation.not-accepted"))).toHaveFocus();
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(signInButton().elements()).toEqual([]);
    await expect.element(retryButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(retryButton()).toHaveAccessibleDescription(t("outside.needs-connection"));
    // The other way and back: it still says so, and focus stays on the choice.
    await existingWay().click();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(newWay()).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByText(t("invitation.not-accepted"))).toBeVisible();
    await expect.element(existingWay()).toHaveFocus();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(page.getByText(t("outside.offline"))).not.toBeInTheDocument();
    await expect.element(page.getByText(t("invitation.not-accepted"))).toBeVisible();
    await retryButton().click();
    await expect.element(joined()).toBeVisible();
    expect(steps.verifyTotp).toHaveBeenCalledTimes(1);
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
  });

  it("offline before the page has read whose session its sign-in made too, as when the connection is gone, asks for a sign-in on the page again at Försök igen once the browser is back, and accepts with no session that it does not know", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const accepters: (Session | undefined)[] = [];
    const { client, browser } = invitationClient();
    const steps = codeSteps(browser);
    /** With no connection every call fails; the first sign-in's answer was the last that came. */
    const reached = <T,>(answer: () => Promise<T>) => (navigator.onLine ? answer() : Promise.reject(new TypeError("Failed to fetch")));
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() =>
      reached(() => {
        accepters.push(browser.session);
        return Promise.resolve(accepted());
      }),
    );
    await renderApp(
      fakeClient({
        ...client,
        ...steps,
        verifyTotp: async (...sent) => {
          await steps.verifyTotp(...sent);
          if (steps.verifyTotp.mock.calls.length === 1) {
            online.mockReturnValue(false);
          }
        },
        acceptInvitation,
        getSession: (options) => reached(() => client.getSession(options)),
      }),
      address,
    );
    await existingWay().click();
    await signInWithCode();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(page.getByText(t("invitation.not-accepted"))).toHaveFocus();
    await expect.element(retryButton()).toHaveAttribute("aria-disabled", "true");
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(retryButton()).not.toHaveAttribute("aria-disabled");
    await retryButton().click();
    // The form is back at its password step, under what did not happen, with focus on that.
    await expect.element(page.getByRole("alert").getByText(t("invitation.not-accepted"), { exact: true })).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(accepters).toEqual([]);
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
    await signInWithCode();
    await expect.element(joined()).toBeVisible();
    expect(accepters).toEqual([NORA]);
  });

  it.each([
    ["the server's failure", refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }), t("outside.server-failed-then", { what: t("invitation.not-accepted") }), "the acceptance"],
    ["a 429", refusal(429, "too-many-requests", "Made-up detail of a busy address."), "Made-up detail of a busy address.", "the read of whose session it is"],
  ] as const)("keeps the message of %s, and focus on Försök igen, when that try fails offline: it needs a connection, and accepts once the browser is back", async (_case, refused, text, fails) => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const { client, browser } = invitationClient();
    const steps = codeSteps(browser);
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>().mockRejectedValueOnce(refused);
    const held = deferred<InvitationAcceptance & Session>();
    const tries = { accepted: false, read: false };
    acceptInvitation.mockImplementation(() => {
      if (fails === "the acceptance" && !tries.accepted) {
        tries.accepted = true;
        return held.promise;
      }
      return Promise.resolve(accepted());
    });
    await renderApp(
      fakeClient({
        ...client,
        ...steps,
        acceptInvitation,
        getSession: (options) => {
          if (fails !== "the acceptance" && !tries.read && retryButton().elements().length > 0) {
            tries.read = true;
            return held.promise;
          }
          return client.getSession(options);
        },
      }),
      address,
    );
    await existingWay().click();
    await signInWithCode();
    const message = page.getByRole("alert").getByText(text);
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await userEvent.tab();
    await expect.element(retryButton()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => tries.accepted || tries.read).toBe(true);
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    online.mockReturnValue(false);
    held.reject(new TypeError("Failed to fetch"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(retryButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(message).toBeVisible();
    await expect.element(retryButton()).toHaveFocus();
    expect(page.getByRole("button", { name: t("outside.copy-error-id") }).elements()).toHaveLength(fails === "the acceptance" ? 1 : 0);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(retryButton()).not.toHaveAttribute("aria-disabled");
    await userEvent.keyboard("{Enter}");
    await expect.element(joined()).toBeVisible();
    expect(steps.verifyTotp).toHaveBeenCalledTimes(1);
  });

  it("goes back to the password step after already-member, which a new call cannot mend, so the used code is not asked again", async () => {
    const { client, browser } = invitationClient({ acceptInvitation: () => Promise.reject(refusal(422, "already-member", "Made-up detail of already-member.")) });
    const steps = codeSteps(browser);
    await renderApp(fakeClient({ ...client, ...steps }), address);
    await existingWay().click();
    await signInWithCode();
    const refused = page.getByRole("alert");
    await expect.element(refused.getByText("Made-up detail of already-member.")).toBeVisible();
    await expect.element(refused).toHaveFocus();
    expect(page.getByLabelText(t("login.code")).elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
    // Another NortFox ID can sign in at once.
    await signInWithCode();
    await expect.poll(() => steps.verifyTotp.mock.calls.length).toBe(2);
    expect(steps.loginWithPassword).toHaveBeenCalledTimes(2);
  });

  it("accepts from Försök igen with the last sign-in on the page, when another NortFox ID signed in after the first one's already-member", async () => {
    const people = [NORA, ANOTHER_IN_COMPANY];
    const accepters: (Session | undefined)[] = [];
    const acceptInvitation = vi
      .fn<Operations["acceptInvitation"]>()
      .mockRejectedValueOnce(refusal(422, "already-member", "Made-up detail of already-member."))
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."));
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>();
    const { client, browser } = invitationClient({ acceptInvitation, loginWithPassword });
    loginWithPassword.mockImplementation(() => {
      browser.session = people.shift();
      return Promise.resolve({ outcome: "signed-in" });
    });
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of already-member.")).toBeVisible();
    await signInHere();
    await expect.element(notAccepted()).toBeVisible();
    acceptInvitation.mockImplementation(() => {
      accepters.push(browser.session);
      return Promise.resolve({ ...accepted(), user: ANOTHER_IN_COMPANY.user });
    });
    await retryButton().click();
    await expect.element(joined()).toBeVisible();
    expect(accepters).toEqual([ANOTHER_IN_COMPANY]);
    expect(loginWithPassword).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a server that failed, with Försök igen in the form's place", refusal(500, "internal-error", "Made-up detail."), "retry"],
    ["a refusal, above the form", refusal(422, "already-member", "Made-up detail of already-member."), "form"],
  ] as const)("keeps focus on the choice when the person goes to the other way and back to %s", async (_case, refused, next) => {
    const { client } = invitationClient({ acceptInvitation: () => Promise.reject(refused) });
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await existingWay().click();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(newWay()).toHaveFocus();
    expect(page.getByRole("alert").elements()).toEqual([]);
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("alert")).toBeVisible();
    await expect.element(next === "retry" ? retryButton() : signInButton()).toBeVisible();
    await expect.element(existingWay()).toHaveFocus();
  });

  it.each([
    ["a 401", SIGNED_OUT()],
    ["422 sign-in-required, what acceptInvitation answers a browser with no session", refusal(422, "sign-in-required", "Made-up detail of sign-in-required.")],
  ])("asks for a sign-in on the page again, in the page's own words, when the server no longer knows the session at the acceptance: %s", async (_case, refused) => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>().mockRejectedValueOnce(refused).mockResolvedValueOnce(accepted());
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert").getByText(t("invitation.not-accepted"), { exact: true })).toBeVisible();
    expect(retryButton().elements()).toEqual([]);
    await signInHere();
    await expect.element(joined()).toBeVisible();
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["another person has signed in", ANOTHER_IN_COMPANY],
    ["the session that the page made has ended", undefined],
  ] as const)("Försök igen never accepts with a session that the page did not make: when %s in another tab since, it asks for a sign-in on the page again", async (_case, now) => {
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."));
    const { client, browser } = invitationClient({ acceptInvitation });
    const accepters: (Session | undefined)[] = [];
    await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(notAccepted()).toBeVisible();
    acceptInvitation.mockImplementation(() => {
      accepters.push(browser.session);
      return Promise.resolve(accepted());
    });
    browser.session = now;
    await retryButton().click();
    await expect.element(page.getByRole("alert").getByText(t("invitation.not-accepted"), { exact: true })).toBeVisible();
    await expect.element(signInButton()).toBeVisible();
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
    await signInHere();
    await expect.element(joined()).toBeVisible();
    expect(accepters).toEqual([NORA]);
  });

  it("asks for a sign-in on the page again when it could not read whose session it made", async () => {
    const { client, browser } = invitationClient();
    let reads = 0;
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockResolvedValueOnce(accepted());
    await renderApp(
      fakeClient({
        ...client,
        acceptInvitation,
        getSession: (options) => {
          if (browser.session !== undefined) {
            reads += 1;
            if (reads === 1) {
              return Promise.reject(refusal(500, "internal-error", "Made-up detail."));
            }
          }
          return client.getSession(options);
        },
      }),
      address,
    );
    await existingWay().click();
    await signInHere();
    await expect.element(notAccepted()).toBeVisible();
    await retryButton().click();
    await expect.element(page.getByRole("alert").getByText(t("invitation.not-accepted"), { exact: true })).toBeVisible();
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
    await signInHere();
    await expect.element(joined()).toBeVisible();
  });

  it("shows the failure again when Försök igen cannot read the session, and accepts at the next try", async () => {
    const { client, browser } = invitationClient();
    let reads = 0;
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>().mockRejectedValueOnce(refusal(503, "server-busy", "Made-up detail of a busy server.")).mockResolvedValueOnce(accepted());
    await renderApp(
      fakeClient({
        ...client,
        acceptInvitation,
        getSession: (options) => {
          if (browser.session !== undefined) {
            reads += 1;
            if (reads === 2) {
              return Promise.reject(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }));
            }
          }
          return client.getSession(options);
        },
      }),
      address,
    );
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of a busy server.")).toBeVisible();
    await retryButton().click();
    await expect.element(notAccepted()).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    expect(acceptInvitation).toHaveBeenCalledTimes(1);
    await retryButton().click();
    await expect.element(joined()).toBeVisible();
    expect(acceptInvitation).toHaveBeenCalledTimes(2);
  });
});

describe("a link that does not work (W3)", () => {
  it.each([
    ["when the page reads it", { getInvitation: () => Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")) }, undefined],
    [
      "for a token of another form, which the server refuses at /token",
      {
        getInvitation: () =>
          Promise.reject(refusal(400, "invalid-request", "Made-up detail of invitation-link-invalid.", { errors: [{ code: "pattern", detail: "Made-up detail of invitation-link-invalid.", pointer: "/token" }] })),
      },
      undefined,
    ],
    ["when a new identity accepts", { acceptInvitation: () => Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")) }, "new"],
    ["when a sign-in on the page accepts", { acceptInvitation: () => Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")) }, "existing"],
  ] as const)("gets one text %s, whatever the cause", async (_when, methods, way) => {
    await renderApp(invitationClient(methods).client, address);
    if (way === "new") {
      await createIdentity();
    } else if (way === "existing") {
      await existingWay().click();
      await signInHere();
    }
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText(t("invitation.link-invalid"))).toBeVisible();
    expect(page.getByText("Made-up detail of invitation-link-invalid.").elements()).toEqual([]);
    expect(page.getByRole("radiogroup").elements()).toEqual([]);
    // The page keeps a heading. Focus starts on it when the page loads, and moves to the refusal when an action brought it (login.md, sections 1 and 7).
    if (way === undefined) {
      await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.heading") })).toHaveFocus();
    } else {
      await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.title", { company: INVITATION.companyName }) })).toBeVisible();
      await expect.element(alert).toHaveFocus();
    }
  });

  it("shows the bar over that text while the browser is offline (login.md, section 1)", async () => {
    await renderApp(invitationClient({ getInvitation: () => Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")) }).client, address);
    await expect.element(linkGone()).toBeVisible();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByRole("status").getByText(t("outside.offline"))).toBeVisible();
    await expect.element(linkGone()).toBeVisible();
  });
});

describe("nothing kept (W3)", () => {
  it.each([
    ["signed out", undefined],
    ["with another person's session live, which Logga in logs out first", ANOTHER_IN_COMPANY],
  ] as const)("keeps the token, the URI and the key in no storage and no history state, %s: while the secret shows, and on the login page after it", async (_case, session) => {
    const app = await renderAppInHistory(invitationClient({ session }).client, address);
    await createIdentity();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    await expectNowhere(TOKEN);
    await expectNowhere(URI);
    await expectNowhere(SECRET);
    await expectNowhere(GROUPED);
    // The page's one way on: nothing of the secret goes with it to the next page.
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(app.location()).toBe("/login");
    await expectNowhere(TOKEN);
    await expectNowhere(URI);
    await expectNowhere(SECRET);
    await expectNowhere(GROUPED);
  });

  it("keeps the token, the login challenge and the picker's notice in no storage and no history state, through a sign-in with a code on the page and the picker", async () => {
    const verifyTotp = vi.fn<Operations["verifyTotp"]>();
    const { client, browser } = invitationClient({ loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }), verifyTotp });
    verifyTotp.mockImplementation(() => {
      browser.session = NORA;
      return Promise.resolve();
    });
    const app = await renderAppInHistory(client, address);
    await existingWay().click();
    // While the form shows, and in its code step, before the landing takes the page's place in the history.
    await expect.element(signInButton()).toBeVisible();
    const entries = history.length;
    await expectNowhere(TOKEN);
    await signInHere();
    await expect.element(page.getByLabelText(t("login.code"))).toBeVisible();
    await expectNowhere(TOKEN);
    await expectNowhere(CHALLENGE);
    await page.getByLabelText(t("login.code")).fill("123456");
    await signInButton().click();
    await expect.element(joined()).toBeVisible();
    expect(app.location()).toBe("/companies");
    // The picker takes the page's place: Back never leads to the used link.
    expect(history.length).toBe(entries);
    expect(verifyTotp.mock.calls.map(([input]) => input)).toEqual([{ challenge: CHALLENGE, code: "123456" }]);
    await expectNowhere(TOKEN);
    await expectNowhere(CHALLENGE);
    // The router holds the notice as its message, by its key: neither the key nor the text is kept.
    await expectNowhere("invitation.joined");
    await expectNowhere(t("invitation.joined", { company: INVITATION.companyName }));
  });

  it.each([
    ["signed out", "%FF", undefined],
    ["signed out", "%E5", undefined],
    ["signed out", "%", undefined],
    ["with another person's session live", "%FF", ANOTHER_IN_COMPANY],
  ] as const)("writes the token to no console when its address holds a broken escape, %s, with %s after it: the page says that the link does not work", async (_case, broken, session) => {
    const written: unknown[] = [];
    for (const way of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, way).mockImplementation((...parts: unknown[]) => {
        written.push(...parts);
      });
    }
    const getInvitation = vi.fn<Operations["getInvitation"]>(() => Promise.reject(refusal(400, "invalid-request", "Made-up detail.", { errors: [{ code: "pattern", detail: "Made-up detail.", pointer: "/token" }] })));
    await renderAppInHistory(invitationClient({ session, getInvitation }).client, `${address}${broken}`);
    await expect.element(linkGone()).toBeVisible();
    expect(getInvitation.mock.calls[0]?.[0]).toEqual({ token: `${TOKEN}${broken}` });
    expect(written.filter((part) => String(part).includes(TOKEN))).toEqual([]);
  });
});

describe("the picker's notice, and offline", () => {
  it("shows the notice to the person who joined, and to no other: it goes when the tab comes back to another person's session", async () => {
    const { client, browser, calls } = invitationClient();
    const app = await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(joined()).toBeVisible();
    // The same person's session, read again, keeps it.
    await tabComesBack(calls);
    await expect.element(joined()).toBeVisible();
    browser.session = ANOTHER_IN_COMPANY;
    await tabComesBack(calls);
    await expect.element(page.getByText(`${ANOTHER_IN_COMPANY.user.name}, ${ANOTHER_IN_COMPANY.user.email}`)).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(page.getByText(t("invitation.joined", { company: INVITATION.companyName })).elements()).toEqual([]);
  });

  it("shows another person's picker with no notice, when another tab signs that person in before the page has read the session after the acceptance", async () => {
    const { client, browser } = invitationClient();
    const app = await renderApp(
      fakeClient({
        ...client,
        acceptInvitation: async (input, options) => {
          const answer = await client.acceptInvitation(input, options);
          browser.session = ANOTHER_IN_COMPANY;
          return answer;
        },
      }),
      address,
    );
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByText(`${ANOTHER_IN_COMPANY.user.name}, ${ANOTHER_IN_COMPANY.user.email}`)).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(page.getByText(t("invitation.joined", { company: INVITATION.companyName })).elements()).toEqual([]);
  });

  it("keeps the picker's notice until the person leaves the picker: it is gone when the picker shows again", async () => {
    const selectCompany = vi.fn<Operations["selectCompany"]>();
    const { client, browser } = invitationClient({
      selectCompany,
      getMe: () => Promise.resolve(meIn({ ...NORA, company: COMPANY }, [])),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    });
    selectCompany.mockImplementation(() => {
      browser.session = { ...NORA, company: COMPANY };
      return Promise.resolve(browser.session);
    });
    // The frame's sidebar holds the switcher from 768 px.
    await page.viewport(1280, 800);
    const app = await renderApp(client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(joined()).toBeVisible();
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    expect(app.location()).toBe("/");
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await page.getByRole("dialog").getByRole("link", { name: t("companies.all") }).click();
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(page.getByText(t("invitation.joined", { company: INVITATION.companyName })).elements()).toEqual([]);
  });

  it("shows the bar and the page's heading when the invitation cannot be read because the browser is offline, and reads it once the browser is back", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const getInvitation = vi
      .fn<Operations["getInvitation"]>()
      .mockImplementationOnce(() => {
        online.mockReturnValue(false);
        return Promise.reject(new TypeError("Failed to fetch"));
      })
      .mockResolvedValueOnce(INVITATION);
    await renderApp(invitationClient({ getInvitation }).client, address);
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 1, name: t("invitation.heading") })).toHaveFocus();
    expect(page.getByRole("alert").elements()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(getInvitation).toHaveBeenCalledTimes(1);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(heading()).toBeVisible();
    expect(getInvitation).toHaveBeenCalledTimes(2);
    expect(page.getByText(t("outside.offline")).elements()).toEqual([]);
  });

  it("gives the logout of who is signed in the reason while the browser is offline, under the page's bar", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const { client, calls } = invitationClient({ session: ANOTHER_IN_COMPANY });
    await renderApp(client, address);
    const logoutLink = page.getByRole("region", { name: t("signed-in.label") }).getByRole("button", { name: t("session.logout") });
    await expect.element(logoutLink).not.toHaveAttribute("aria-disabled");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(logoutLink).toHaveAttribute("aria-disabled", "true");
    await expect.element(logoutLink).toHaveAccessibleDescription(t("outside.needs-connection"));
    await logoutLink.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).not.toContain("logout");
  });

  it("shows a failed logout of who is signed in, and its Försök igen sends the same key", async () => {
    const logout = vi.fn<Operations["logout"]>();
    const { client, browser } = invitationClient({ session: ANOTHER_IN_COMPANY, logout });
    logout.mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID })).mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    await renderApp(client, address);
    await newWay().click();
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.element(whoIsSignedIn().getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    // One primary per view (login.md, section 1): Försök igen is no second one beside the form's.
    expect(primaries()).toEqual([t("invitation.create")]);
    await retryButton().click();
    await expect.poll(() => whoIsSignedIn().elements()).toEqual([]);
    await expect.element(heading()).toBeVisible();
    expect(logout).toHaveBeenCalledTimes(2);
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toBe(logout.mock.calls[0]?.[0].idempotencyKey);
  });

  it("shows a person's failed logout no longer once another tab has signed another person in, who never tried to log out, and that person's logout has a key of its own", async () => {
    const logout = vi.fn<Operations["logout"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }));
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY, logout });
    logout.mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    await renderApp(client, address);
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    (retryButton().element() as HTMLElement).focus();
    browser.session = NORA;
    await tabComesBack(calls);
    await expect.element(whoIsSignedIn().getByText(t("signed-in.as", { name: NORA.user.name }))).toBeVisible();
    expect(logoutFailed().elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
    expect(page.getByRole("button", { name: t("outside.copy-error-id") }).elements()).toEqual([]);
    await expect.element(heading()).toHaveFocus();
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.poll(() => whoIsSignedIn().elements()).toEqual([]);
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toMatch(UUID);
    expect(logout.mock.calls[1]?.[0].idempotencyKey).not.toBe(logout.mock.calls[0]?.[0].idempotencyKey);
  });

  it("moves focus from Försök igen of a failed logout to Logga ut från NortFox when the same person chooses another company in another tab, which takes the failure away", async () => {
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY, logout: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) });
    await renderApp(client, address);
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    (retryButton().element() as HTMLElement).focus();
    browser.session = { ...ANOTHER_IN_COMPANY, company: COMPANY_B };
    await tabComesBack(calls);
    expect(logoutFailed().elements()).toEqual([]);
    await expect.element(whoIsSignedIn().getByRole("button", { name: t("session.logout") })).toHaveFocus();
  });

  it("keeps a failed logout while the same person is signed in, since it is still true", async () => {
    const { client, browser, calls } = invitationClient({ session: ANOTHER_IN_COMPANY, logout: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) });
    await renderApp(client, address);
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    browser.session = { ...ANOTHER_IN_COMPANY };
    await tabComesBack(calls);
    await expect.element(logoutFailed()).toBeVisible();
    await expect.element(retryButton()).toBeVisible();
  });

  it("logs a new session of the same person out with a key of its own, when the answer of the first logout was lost: a repeat of the first key would end nothing", async () => {
    const browser: { session: Session | undefined } = { session: ANOTHER_IN_COMPANY };
    const logout = logoutWhoseFirstAnswerIsLost(() => browser);
    const { client, calls } = invitationClient({
      logout,
      getSession: () => {
        calls.push("getSession");
        return browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session);
      },
    });
    await renderApp(client, address);
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.element(logoutFailed()).toBeVisible();
    browser.session = { ...ANOTHER_IN_COMPANY };
    await tabComesBack(calls);
    await whoIsSignedIn().getByRole("button", { name: t("session.logout") }).click();
    await expect.poll(() => whoIsSignedIn().elements()).toEqual([]);
    expect(browser.session).toBeUndefined();
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toMatch(UUID);
    expect(logout.mock.calls[1]?.[0].idempotencyKey).not.toBe(logout.mock.calls[0]?.[0].idempotencyKey);
  });

  it.each(["new", "existing"] as const)("gives the button of the %s identity the reason while the browser is offline, and it sends nothing, by a click or by Enter", async (way) => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const { client, calls } = invitationClient();
    await renderApp(client, address);
    await (way === "new" ? newWay() : existingWay()).click();
    if (way === "existing") {
      await page.getByLabelText(t("login.identifier")).fill("nora.vik@example.org");
    }
    await passwordOf(way).fill("noras lösenord i testet");
    const button = way === "new" ? createButton() : signInButton();
    await expect.element(button).not.toHaveAttribute("aria-disabled");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(button).toHaveAttribute("aria-disabled", "true");
    await expect.element(button).toHaveAccessibleDescription(t("outside.needs-connection"));
    await userEvent.keyboard("{Enter}");
    await button.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).not.toContain("acceptInvitation");
    expect(calls).not.toContain("loginWithPassword");
  });

  it("shows the bar when the page's sign-in fails because the browser went offline, also before the browser says so", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>(() => {
      online.mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await renderApp(invitationClient({ loginWithPassword }).client, address);
    await existingWay().click();
    await signInHere();
    await expect.element(page.getByRole("status").getByText(t("outside.offline"))).toBeVisible();
    await expect.element(signInButton()).toHaveAttribute("aria-disabled", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("gives Försök igen of a failed read the reason while the browser is offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const getInvitation = vi.fn<Operations["getInvitation"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(invitationClient({ getInvitation }).client, address);
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).not.toHaveAttribute("aria-disabled");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(retry).toHaveAttribute("aria-disabled", "true");
    await expect.element(retry).toHaveAccessibleDescription(t("outside.needs-connection"));
    await retry.click({ force: true });
    expect(getInvitation).toHaveBeenCalledTimes(1);
  });

  it.each(["new", "existing"] as const)("shows the bar when the acceptance of a %s identity fails because the browser went offline", async (way) => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => {
      online.mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    if (way === "new") {
      await createIdentity();
    } else {
      await existingWay().click();
      await signInHere();
    }
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });
});

describe("the new identity's edges", () => {
  it("shows the password when the person asks, with aria-pressed", async () => {
    await renderApp(invitationClient().client, address);
    await newWay().click();
    const toggle = page.getByRole("button", { name: t("login.show-password") });
    await expect.element(passwordField()).toHaveAttribute("type", "password");
    await toggle.click();
    await expect.element(passwordField()).toHaveAttribute("type", "text");
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("shows each field problem on its field, a name's too, and one that names no field of the form as the form's message", async () => {
    const acceptInvitation = vi
      .fn<Operations["acceptInvitation"]>()
      .mockRejectedValueOnce(
        refusal(400, "invalid-request", "Made-up detail of invalid-request.", {
          errors: [
            { code: "too-long", detail: "Made-up detail of a long name.", pointer: "/newIdentity/firstName" },
            { code: "unknown-field", detail: "Made-up detail of another field.", pointer: "/other" },
          ],
        }),
      )
      .mockRejectedValueOnce(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "unknown-field", detail: "Made-up detail of another field.", pointer: "/other" }] }));
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    await createIdentity();
    await expect.element(page.getByText("Made-up detail of a long name.")).toBeVisible();
    await expect.element(firstNameField()).toHaveFocus();
    expect(page.getByText("Made-up detail of another field.").elements()).toEqual([]);
    await createButton().click();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of invalid-request.")).toBeVisible();
    // The next answer is another: the field's error goes.
    await expect.element(firstNameField()).not.toHaveAttribute("aria-invalid", "true");
    expect(page.getByText("Made-up detail of a long name.").elements()).toEqual([]);
  });

  it("takes an answer with no secret for the server's failure", async () => {
    await renderApp(invitationClient({ acceptInvitation: () => Promise.resolve(accepted()) }).client, address);
    await createIdentity();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("invitation.not-accepted") }))).toBeVisible();
    expect(page.getByRole("img", { name: t("invitation.qr-code") }).elements()).toEqual([]);
  });

  it("shows the QR code alone, with no key and no Kopiera, for a URI that holds no key", async () => {
    await renderApp(invitationClient({ acceptInvitation: () => Promise.resolve(accepted("otpauth://totp/NortFox:nora.vik%40example.org?issuer=NortFox")) }).client, address);
    await createIdentity();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    expect(page.getByRole("button", { name: t("invitation.copy") }).elements()).toEqual([]);
    expect(page.getByText(t("invitation.key"), { exact: true }).elements()).toEqual([]);
  });

  it.each(["new", "existing"] as const)("gives Försök igen of a failed acceptance of a %s identity the reason while the browser is offline", async (way) => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const acceptInvitation = vi.fn<Operations["acceptInvitation"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(invitationClient({ acceptInvitation }).client, address);
    if (way === "new") {
      await createIdentity();
    } else {
      await existingWay().click();
      await signInHere();
    }
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).not.toHaveAttribute("aria-disabled");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(retry).toHaveAttribute("aria-disabled", "true");
    await expect.element(retry).toHaveAccessibleDescription(t("outside.needs-connection"));
  });
});

describe("leaving the page", () => {
  it("gives up its read of the invitation when it goes, and takes nothing from the read", async () => {
    let signal: AbortSignal | undefined;
    const getInvitation = vi.fn<Operations["getInvitation"]>(
      (_input, options) =>
        new Promise((_resolve, reject) => {
          signal = options?.signal;
          signal?.addEventListener("abort", () => {
            reject(new DOMException("The page gave up the read.", "AbortError"));
          });
        }),
    );
    const app = await renderApp(invitationClient({ getInvitation }).client, address);
    // The page's file may load here for the first time, which takes longer than the poll's own second on a busy machine.
    await expect.poll(() => getInvitation.mock.calls.length, { timeout: 10_000 }).toBe(1);
    await app.shown.unmount();
    expect(signal?.aborted).toBe(true);
  });
});

describe("the privacy notice's link (issue #245)", () => {
  const answers = (links: OperatorLinks) => () => Promise.resolve(links);
  const identifierField = () => page.getByLabelText(t("login.identifier"));
  const codeField = () => page.getByLabelText(t("login.code"));

  it("is the last line of the page: before the choice, in both ways to join, and in the sign-in's step with the code", async () => {
    await renderApp(
      invitationClient({ getOperatorLinks: answers(BOTH_LINKS), loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }) }).client,
      address,
    );
    await expect.element(heading()).toBeVisible();
    await expectLastLine();
    await newWay().click();
    await expect.element(createButton()).toBeVisible();
    await expectLastLine();
    await existingWay().click();
    await expect.element(signInButton()).toBeVisible();
    await expectLastLine();
    // Both ways are on the page now, each with its own password.
    await identifierField().fill("nora.vik@example.org");
    await passwordOf("existing").fill("noras lösenord i testet");
    await signInButton().click();
    await expect.element(codeField()).toBeVisible();
    await expectLastLine();
    await newWay().click();
    await expect.element(createButton()).toBeVisible();
    await expectLastLine();
  });

  it.each([
    ["nothing is set", NO_LINKS],
    ["the terms alone are set", { terms: BOTH_LINKS.terms }],
  ] as const)("is not there when %s, before the choice or after it", async (_case, links) => {
    const getOperatorLinks = vi.fn(answers(links));
    await renderApp(invitationClient({ getOperatorLinks }).client, address);
    await expect.element(heading()).toBeVisible();
    await expect.poll(() => getOperatorLinks.mock.calls.length).toBe(1);
    expect(linksOut()).toEqual([]);
    for (const [way, button] of [[newWay, createButton], [existingWay, signInButton]] as const) {
      await way().click();
      await expect.element(button()).toBeVisible();
      expect(linksOut()).toEqual([]);
      expect(page.getByRole("link").elements().map((link) => link.textContent)).toEqual([t("outside.skip")]);
    }
  });

  it.each([320, 1280].flatMap((width) => [[width, "before the choice"] as const, [width, "in the way to a new NortFox ID"] as const, [width, "in the way of a sign-in"] as const]))(
    "a late answer moves nothing above the link, and leaves the focus and what was typed: at %i px, %s",
    async (width, where) => {
      await page.viewport(width, 1600);
      const held = deferred<OperatorLinks>();
      await renderApp(invitationClient({ session: ANOTHER_IN_COMPANY, getOperatorLinks: () => held.promise }).client, address);
      await expect.element(heading()).toHaveFocus();
      await drawn();
      let typed = heading();
      if (where === "in the way to a new NortFox ID") {
        await newWay().click();
        await firstNameField().fill("Nora Maria");
        await passwordField().fill("noras nya");
        typed = passwordField();
      } else if (where === "in the way of a sign-in") {
        await existingWay().click();
        await page.getByLabelText(t("login.password"), { exact: true }).fill("noras lösenord");
        await identifierField().fill("nora.vik");
        typed = identifierField();
      }
      await expect.element(typed).toHaveFocus();
      const before = placesAbove();
      expect(before.length).toBeGreaterThan(5);
      expect(linksOut()).toEqual([]);
      held.resolve(BOTH_LINKS);
      await expectLastLine();
      expect(placesAbove()).toEqual(before);
      await expect.element(typed).toHaveFocus();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    },
  );

  it.each(["new", "existing"] as const)("the page works before the answer has come: the %s way joins the company", async (way) => {
    const { client, calls } = invitationClient({ getOperatorLinks: () => new Promise(() => undefined) });
    await renderApp(client, address);
    if (way === "new") {
      await createIdentity();
      await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    } else {
      await existingWay().click();
      await signInHere();
      await expect.element(joined()).toBeVisible();
    }
    expect(calls).toContain("acceptInvitation");
  });

  it.each(NO_ANSWER)("with %s there is no link and no error, Skapa NortFox ID works, and only the next visit asks again", async (way) => {
    const { getOperatorLinks, settled } = noAnswerFirst(way);
    const app = await renderApp(invitationClient({ getOperatorLinks }).client, address);
    await settled();
    await expect.element(heading()).toBeVisible();
    expect(linksOut()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
    vi.restoreAllMocks();
    if (way === "a browser that is offline") {
      goOnline();
      await expect.poll(() => document.querySelector("[data-look=offline]")).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    await createIdentity();
    await expect.element(page.getByRole("img", { name: t("invitation.qr-code") })).toBeVisible();
    expect(linksOut()).toEqual([]);
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
    await app.shown.unmount();
    await renderApp(invitationClient({ getOperatorLinks }).client, address);
    await expectLastLine();
    expect(getOperatorLinks).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["en", "en"],
    ["sv", "sv"],
  ] as const)("is in the language of the person who is signed in: %s", async (language, shown) => {
    const session: Session = { ...ANOTHER_IN_COMPANY, user: { ...ANOTHER_IN_COMPANY.user, language } };
    await renderApp(invitationClient({ session, getOperatorLinks: answers(BOTH_LINKS) }).client, address);
    await expect.element(whoIsSignedIn().or(page.getByRole("region", { name: "Signed-in user" }))).toBeVisible();
    await expectLastLine(shown);
    if (language === "en") {
      expect(swedishTexts()).toEqual([]);
    }
  });

  it("stays, and is not read again, when another tab changes who is signed in", async () => {
    const getOperatorLinks = vi.fn(answers(BOTH_LINKS));
    const { client, browser, calls } = invitationClient({ getOperatorLinks });
    await renderApp(client, address);
    await expectLastLine();
    browser.session = NORA;
    await tabComesBack(calls);
    await expect.element(whoIsSignedIn()).toBeVisible();
    await expectLastLine();
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
  });

  it("is not with the text of a dead link, and the page does not ask for it", async () => {
    const getOperatorLinks = vi.fn(answers(BOTH_LINKS));
    await renderApp(invitationClient({ getOperatorLinks, getInvitation: () => Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")) }).client, address);
    await expect.element(linkGone()).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(linksOut()).toEqual([]);
    expect(getOperatorLinks).not.toHaveBeenCalled();
  });

  it("goes when an action brings the text of a dead link", async () => {
    await renderApp(
      invitationClient({ getOperatorLinks: answers(BOTH_LINKS), acceptInvitation: () => Promise.reject(refusal(422, "invitation-link-invalid", "Made-up detail of invitation-link-invalid.")) }).client,
      address,
    );
    await expectLastLine();
    await createIdentity();
    await expect.element(linkGone()).toBeVisible();
    expect(linksOut()).toEqual([]);
  });

  it("is not with an invitation that could not be read, and comes with the one that Försök igen reads", async () => {
    const getOperatorLinks = vi.fn(answers(BOTH_LINKS));
    const getInvitation = vi.fn<Operations["getInvitation"]>(() => Promise.resolve(INVITATION)).mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."));
    await renderApp(invitationClient({ getOperatorLinks, getInvitation }).client, address);
    await expect.element(retryButton()).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(linksOut()).toEqual([]);
    expect(getOperatorLinks).not.toHaveBeenCalled();
    await retryButton().click();
    await expectLastLine();
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
  });

  it("is not with the secret of a new NortFox ID", async () => {
    await renderApp(invitationClient({ getOperatorLinks: answers(BOTH_LINKS) }).client, address);
    await expectLastLine();
    await createIdentity();
    await expect.element(page.getByText(GROUPED)).toBeVisible();
    expect(linksOut()).toEqual([]);
  });
});
