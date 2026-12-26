// SPDX-License-Identifier: AGPL-3.0-only

// The language of a refusal on the invitation page after the page's own
// sign-in (issue #13, I26; plan 2.1; docs/design/screens/login.md, section
// 7). The page is in Swedish until the tab reads the session, but the server
// writes its refusals in the language of the person who has signed in. The
// page shows a refusal at once, as the server wrote it, and loads that
// person's texts beside it: once they have come, the refusal is in Swedish
// too, in both ways to join. When the file of those texts fails, the page
// stays, with the refusal as the server wrote it: a reload would cut off an
// acceptance, or take away a secret that shows once. The tests hold the
// English file, which the page keeps once it has come, so the last test
// alone lets it come. The people, the company and the token are made up.

import type { Invitation, InvitationAcceptance, Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { COMPANY, NO_LINKS, SESSION, SIGNED_OUT, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { CallFailed } from "../api/call.ts";
import { CHUNK_FLAG, reloading } from "../app/chunk-reload.tsx";
import { englishFile } from "../app/texts.tsx";

const { t } = translator("sv", sv);
const { t: english } = translator("en", en);

const INVITATION: Invitation = {
  name: "Nora Vik",
  firstName: "Nora",
  lastName: "Vik",
  email: "nora.vik@example.org",
  expiresAt: "2026-12-30T10:00:00.000Z",
  companyName: COMPANY.name,
  inviterName: "Elsa Lind",
};

const inEnglish: Session = { ...SESSION, user: { ...SESSION.user, language: "en" } };

const FAILED = () => refusal(500, "internal-error", english("problem.internal-error"));
const ALREADY_MEMBER = () => refusal(422, "already-member", english("problem.already-member"));
const EMAIL_TAKEN = () => refusal(422, "email-taken", english("problem.email-taken"));

/** The server's text of a password that is too short, in the language of `text`. */
const tooShort = (text: typeof t) => text("field.too-short-characters", { field: text("field.subject", { pointer: "/newIdentity/password" }), count: 12 });
const TOO_SHORT = () => refusal(400, "invalid-request", english("problem.invalid-request"), { errors: [{ code: "too-short", detail: tooShort(english), pointer: "/newIdentity/password" }] });

/** acceptInvitation's answer to a new NortFox ID: its TOTP secret. */
const CREATED: InvitationAcceptance = {
  user: { ...SESSION.user, name: INVITATION.name, firstName: "Nora", lastName: "Vik", email: INVITATION.email },
  membership: { id: "7c9e1a3b-5d7f-4b9d-8e0a-2c4e6a8b0d1f", companyId: COMPANY.id, userId: SESSION.user.id, status: "active", idleTimeout: 120, workEmail: INVITATION.email, roles: [], programs: [], programsAdministered: [] },
  totpEnrolment: { otpauthUri: "otpauth://totp/NortFox:nora.vik%40example.org?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=NortFox" },
};

const load = englishFile.load;
let file = deferred<{ readonly en: typeof en }>();
const loads = vi.fn(() => file.promise);

/** The English file fails, as after an upgrade: Vite tells the page, and the import gives nothing. */
function failFile(): void {
  window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  const nothing: unknown = undefined;
  file.resolve(nothing as { readonly en: typeof en });
}

beforeEach(() => {
  sessionStorage.removeItem(CHUNK_FLAG);
  file = deferred();
  englishFile.load = loads;
});

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.removeItem(CHUNK_FLAG);
  loads.mockClear();
  englishFile.load = load;
  document.documentElement.lang = "sv";
});

/** The page, signed out: its own sign-in signs a person in, whose session `whose` gives; `joins` answers the acceptance, and `creates` the new NortFox ID. */
async function invitationPage({
  whose = () => Promise.resolve(inEnglish),
  joins,
  creates = () => Promise.reject(EMAIL_TAKEN()),
}: {
  readonly whose?: () => Promise<Session>;
  readonly joins: () => Error;
  readonly creates?: () => Promise<InvitationAcceptance>;
}) {
  let signedIn = false;
  const client: Partial<Operations> = {
    getSession: () => (signedIn ? whose() : Promise.reject(SIGNED_OUT())),
    getInvitation: () => Promise.resolve(INVITATION),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
    loginWithPassword: () => {
      signedIn = true;
      return Promise.resolve({ outcome: "signed-in" });
    },
    acceptInvitation: (input) => (input.newIdentity === undefined ? Promise.reject(joins()) : creates()),
  };
  await renderApp(fakeClient(client), "/invitations/nfi_MadeUpInvitationTokenOfTheLanguageTest_0001");
}

const existingWay = () => page.getByRole("radio", { name: t("invitation.existing-identity") });

/** "Koppla ihop", and a sign-in on the page, whose acceptance fails. */
async function join(): Promise<void> {
  await existingWay().click();
  await page.getByLabelText(t("login.identifier")).fill("elin@example.com");
  await page.getByLabelText(t("login.password"), { exact: true }).fill("ett påhittat lösenord");
  await page.getByRole("button", { name: t("login.submit") }).click();
  await expect.element(page.getByRole("alert")).toBeVisible();
}

/** "Skapa ett nytt NortFox ID", sent. */
async function create(): Promise<void> {
  await page.getByRole("radio", { name: t("invitation.new-identity") }).click();
  await page.elementLocator(document.querySelector("input[autocomplete=new-password]") ?? document.body).fill("kort");
  await page.getByRole("button", { name: t("invitation.create") }).click();
}

describe("a refusal of the server's after the page's own sign-in", () => {
  it.each([
    ["the read of whose session it made", () => new Promise<Session>(() => undefined), 0],
    ["the file of that person's texts", () => Promise.resolve(inEnglish), 1],
  ] as const)("shows at once, with the form free, while %s hangs", async (_what, whose, expected) => {
    await invitationPage({ whose, joins: ALREADY_MEMBER });
    await join();
    await expect.element(page.getByRole("alert")).toHaveTextContent(english("problem.already-member"));
    await expect.element(page.getByRole("button", { name: t("login.submit") })).not.toHaveAttribute("aria-busy");
    expect(loads).toHaveBeenCalledTimes(expected);
  });

  it.each([
    ["the server failed", FAILED],
    ["no answer came in 30 seconds", () => new CallFailed({ kind: "timeout" })],
    ["the server refused", ALREADY_MEMBER],
  ])("finds the person's texts on their way already, when %s at the acceptance", async (_how, joins) => {
    await invitationPage({ joins });
    await join();
    await expect.poll(() => loads.mock.calls.length).toBe(1);
  });

  it("loads no other language for a person whose language is the page's", async () => {
    await invitationPage({
      whose: () => Promise.resolve(SESSION),
      joins: () => refusal(422, "already-member", t("problem.already-member")),
      creates: () => Promise.reject(refusal(422, "email-taken", t("problem.email-taken"))),
    });
    await join();
    await create();
    await expect.element(page.getByText(t("problem.email-taken"))).toBeVisible();
    expect(loads).not.toHaveBeenCalled();
  });

  it.each([
    ["while a new NortFox ID is being made", FAILED, "create"],
    ["once the new NortFox ID's secret shows", ALREADY_MEMBER, "secret"],
  ] as const)("leaves the page as it is when the file of that person's texts fails %s: a reload would lose the secret, which shows once", async (_when, joins, at) => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const created = deferred<InvitationAcceptance>();
    await invitationPage({ joins, creates: () => created.promise });
    await join();
    await expect.poll(() => loads.mock.calls.length).toBe(1);
    await create();
    const secret = page.getByRole("img", { name: t("invitation.qr-code") });
    if (at === "secret") {
      created.resolve(CREATED);
      await expect.element(secret).toBeVisible();
    } else {
      await expect.element(page.getByRole("button", { name: t("invitation.create") })).toHaveAttribute("aria-busy", "true");
    }
    failFile();
    await new Promise((resolve) => setTimeout(resolve, 100));
    created.resolve(CREATED);
    await expect.element(secret).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
    expect(page.getByText(t("app.page-failed")).elements()).toEqual([]);
  });

  it("keeps the refusal as the server wrote it, with the form free, when the file of that person's texts fails, and asks for the file again at the next refusal", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await invitationPage({ joins: ALREADY_MEMBER });
    await join();
    await expect.poll(() => loads.mock.calls.length).toBe(1);
    failFile();
    await create();
    await expect.element(page.getByText(english("problem.email-taken"))).toBeVisible();
    await expect.poll(() => loads.mock.calls.length).toBe(2);
    await existingWay().click();
    await expect.element(page.getByRole("alert")).toHaveTextContent(english("problem.already-member"));
    await expect.element(page.getByRole("button", { name: t("login.submit") })).not.toHaveAttribute("aria-busy");
    expect(reload).not.toHaveBeenCalled();
  });

  it("brings the English texts for a refusal when the page could not read whose session its sign-in made, and none for a call that gave no refusal: that file would fail too", async () => {
    await invitationPage({ whose: () => Promise.reject(FAILED()), joins: FAILED });
    await join();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(loads).not.toHaveBeenCalled();
    await create();
    await expect.element(page.getByText(english("problem.email-taken"))).toBeVisible();
    await expect.poll(() => loads.mock.calls.length).toBe(1);
  });

  // The last test: the page keeps the English file once it has come.
  it("turns Swedish, the page's language, in both ways once the texts have come, and leaves focus where it is", async () => {
    let creates = TOO_SHORT;
    await invitationPage({ joins: ALREADY_MEMBER, creates: () => Promise.reject(creates()) });
    await join();
    await create();
    await expect.element(page.getByText(tooShort(english))).toBeVisible();
    const name = page.getByLabelText(t("invitation.first-name"));
    await name.click();
    file.resolve({ en });
    await expect.element(page.getByText(tooShort(t))).toBeVisible();
    await expect.element(name).toHaveFocus();
    await existingWay().click();
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("problem.already-member"));
    await expect.element(existingWay()).toHaveFocus();
    creates = EMAIL_TAKEN;
    await create();
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("problem.email-taken"));
    expect(document.body.textContent).not.toContain(english("problem.email-taken"));
    expect(document.documentElement.lang).toBe("sv");
  });
});
