// SPDX-License-Identifier: AGPL-3.0-only

// The login page (docs/design/screens/login.md, section 3; issue #13, I3 and
// L1's screen half). The password and its second step, the TOTP code, on one
// form with one primary, "Logga in". A refusal shows on its field when its
// pointer names one, and otherwise as one message at the top of the form,
// with the server's text, and focus moves to it. An OIDC refusal comes back
// to the page by its code alone, in ?error=, and shows that code's text from
// packages/i18n, which names no provider (#132). 429 and 503 show the
// server's text; the server failed shows what did not happen. The page
// offers the password, a button for each OIDC provider, which goes through
// goToServer, and BankID only with a provider. The last line is the link to
// the operator's privacy notice, when one is set (issue #245): it comes
// late with no move above it, and a call that gives no answer leaves the
// page as it is, with no error. The texts come from the catalogue. The server's details are made up, so a test tells the server's
// text from one that the page would pick by the problem's code. "Försök
// igen" of a failed sign-in keeps its message and its focus while it runs
// (#232), and checks the step's fields first, as "Logga in" does (#235).

import type { LoginMethods, Operations, OperatorLinks, Session } from "@nortfox/client";
import { message, sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { filledInByTheBrowser } from "../../test/autofill.ts";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { lineContrast } from "../../test/contrast.ts";
import { ANOTHER_IN_COMPANY, BOTH_LINKS, COMPANY, NO_LINKS, NO_METHODS, SESSION, SIGNED_OUT, companiesPage, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { focusRingOf } from "../../test/focus-ring.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { NO_ANSWER, drawn, expectLastLine, linksOut, noAnswerFirst, noticeLink, placesAbove } from "../../test/privacy-notice.ts";
import { renderApp } from "../../test/render-app.tsx";
import { isNews } from "../../test/tab-news.ts";
import { leaving } from "../api/navigate.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { messageOf } from "./login-form.tsx";

const { t } = translator("sv", sv);

const CHALLENGE = "nfc_made-up-challenge-of-the-login-page-test-0001";
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";

/** A client of a browser with no session, which signs in with the methods given. */
function loginClient(methods: Partial<Operations> & { readonly loginMethods?: LoginMethods } = {}) {
  let signedIn = false;
  const { loginMethods = NO_METHODS, ...rest } = methods;
  const client = fakeClient({
    getSession: () => (signedIn ? Promise.resolve(SESSION) : Promise.reject(SIGNED_OUT())),
    getLoginMethods: () => Promise.resolve(loginMethods),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
    ...rest,
  });
  return {
    client,
    signIn: () => {
      signedIn = true;
    },
  };
}

const identifier = () => page.getByLabelText(t("login.identifier"));
const password = () => page.getByLabelText(t("login.password"), { exact: true });
const submit = () => page.getByRole("button", { name: t("login.submit") });

async function fillPassword(): Promise<void> {
  await identifier().fill("elin@example.com");
  await password().fill("made-up password of the test");
}

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

describe("the password", () => {
  it("shows sign-in-failed on the form with its detail, and focus moves to it (I3)", async () => {
    const loginWithPassword = vi.fn(() => Promise.reject(refusal(422, "sign-in-failed", "Made-up detail of sign-in-failed.")));
    await renderApp(loginClient({ loginWithPassword }).client, "/login");
    await fillPassword();
    await submit().click();
    const message = page.getByRole("alert").getByText("Made-up detail of sign-in-failed.");
    await expect.element(message).toBeVisible();
    // Focus is on the message itself: with nothing focused, the body holds the text too.
    await expect.element(page.getByRole("alert")).toHaveFocus();
    expect(loginWithPassword).toHaveBeenCalledWith({ identifier: "elin@example.com", password: "made-up password of the test" }, expect.objectContaining({ signal: expect.any(AbortSignal) as AbortSignal }));
  });

  it("signs in at once on a known device, and shows the company picker's page", async () => {
    const { client, signIn } = loginClient({
      loginWithPassword: () => {
        signIn();
        return Promise.resolve({ outcome: "signed-in" });
      },
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    const app = await renderApp(client, "/login");
    await fillPassword();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
    // The picker shows the person's companies, and no failure.
    await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("tells the browser's other tabs of the sign-in (D41)", async () => {
    const heard: unknown[] = [];
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (isNews(event.data)) {
        heard.push(event.data);
      }
    });
    const { client, signIn } = loginClient({
      loginWithPassword: () => {
        signIn();
        return Promise.resolve({ outcome: "signed-in" });
      },
      listCompanies: () => Promise.resolve({ items: [], total: 0 }),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderApp(client, "/login");
    await fillPassword();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    await expect.poll(() => heard).toEqual([{ news: "signed-in" }]);
    other.close();
  });

  it.each([
    ["that the session had ended", () => Promise.reject(SIGNED_OUT())],
    ["another person's session", () => Promise.resolve(ANOTHER_IN_COMPANY)],
  ] as const)("goes on to the picker after the sign-in, though a read of the session from before it then answers %s: that is of the session before", async (_what, answers) => {
    const before = deferred<undefined>();
    const after = deferred<undefined>();
    let held: "next" | "held" | undefined;
    let signedIn = false;
    const getSession = vi.fn<Operations["getSession"]>(async () => {
      if (held === "next") {
        held = "held";
        await before.promise;
        return answers();
      }
      if (!signedIn) {
        throw SIGNED_OUT();
      }
      await after.promise;
      return SESSION;
    });
    const { client } = loginClient({
      getSession,
      loginWithPassword: () => {
        signedIn = true;
        return Promise.resolve({ outcome: "signed-in" });
      },
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    const app = await renderApp(client, "/login");
    await fillPassword();
    held = "next";
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => held).toBe("held");
    const reads = getSession.mock.calls.length;
    await userEvent.keyboard("{Enter}");
    // The page reads the session that its sign-in made, and the older read answers first.
    await expect.poll(() => getSession.mock.calls.length).toBe(reads + 1);
    before.resolve(undefined);
    await new Promise((resolve) => setTimeout(resolve, 100));
    after.resolve(undefined);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(getSession).toHaveBeenCalledTimes(reads + 1);
  });

  /** Another tab, and what it hears of the calls that sign in: each step's name, until the test ends. */
  function signInsHeard(): readonly unknown[] {
    const heard: unknown[] = [];
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      if (typeof data === "object" && data !== null && "signsIn" in data && data.signsIn === true && "step" in data) {
        heard.push(data.step);
      }
    });
    onTestFinished(() => {
      other.close();
    });
    return heard;
  }

  it("tells the browser's other tabs as it leaves that it can set a new session's cookie, so the logout of an idle end there gives up, and once it has made one (U1)", async () => {
    const heard = signInsHeard();
    const { client, signIn } = loginClient({
      loginWithPassword: () => {
        signIn();
        return Promise.resolve({ outcome: "signed-in" });
      },
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderApp(client, "/login");
    await fillPassword();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    // The reads after it are no sign-in.
    await expect.poll(() => heard).toEqual(["left", "answered"]);
  });

  it("tells the browser's other tabs so of each step when it asks for a code, and that the code's step alone made a session (U1)", async () => {
    const heard = signInsHeard();
    const { client, signIn } = loginClient({
      loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }),
      verifyTotp: () => {
        signIn();
        return Promise.resolve();
      },
      listCompanies: () => Promise.resolve({ items: [], total: 0 }),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderApp(client, "/login");
    await fillPassword();
    await userEvent.keyboard("{Enter}");
    await page.getByLabelText(t("login.code")).fill("123456");
    await expect.poll(() => heard).toEqual(["left"]);
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    await expect.poll(() => heard).toEqual(["left", "left", "answered"]);
  });

  it("says what is missing in each empty field, on the field, and sends nothing", async () => {
    const loginWithPassword = vi.fn();
    await renderApp(loginClient({ loginWithPassword }).client, "/login");
    await expect.element(identifier()).toHaveFocus();
    await submit().click();
    await expect.element(page.getByText(t("login.identifier-missing"))).toBeVisible();
    await expect.element(page.getByText(t("login.password-missing"))).toBeVisible();
    await expect.element(identifier()).toHaveAttribute("aria-invalid", "true");
    await expect.element(identifier()).toHaveFocus();
    await identifier().fill("elin@example.com");
    await submit().click();
    await expect.element(page.getByText(t("login.identifier-missing"))).not.toBeInTheDocument();
    await expect.element(password()).toHaveFocus();
    expect(loginWithPassword).not.toHaveBeenCalled();
  });

  it("shows a field problem on its field, and one that names no field of the form on the form", async () => {
    const detail = "Made-up detail of invalid-request.";
    const loginWithPassword = vi
      .fn()
      .mockRejectedValueOnce(refusal(400, "invalid-request", detail, { errors: [{ code: "too-long", detail: t("login.identifier-missing"), pointer: "/identifier" }] }))
      .mockRejectedValueOnce(refusal(400, "invalid-request", detail, { errors: [{ code: "unknown-field", detail: t("login.password-missing"), pointer: "/other" }] }));
    await renderApp(loginClient({ loginWithPassword }).client, "/login");
    await fillPassword();
    await submit().click();
    await expect.element(page.getByText(t("login.identifier-missing"))).toBeVisible();
    await expect.element(identifier()).toHaveAttribute("aria-invalid", "true");
    await expect.element(identifier()).toHaveFocus();
    await submit().click();
    await expect.element(page.getByRole("alert").getByText(detail)).toBeVisible();
  });

  it("toggles the password between hidden and shown, with aria-pressed", async () => {
    await renderApp(loginClient().client, "/login");
    const toggle = page.getByRole("button", { name: t("login.show-password") });
    await expect.element(password()).toHaveAttribute("type", "password");
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect.element(password()).toHaveAttribute("type", "text");
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect.element(password()).toHaveAttribute("type", "password");
  });

  it.each(
    (["light", "dark"] as const).flatMap((scheme) => ([400, 1280] as const).map((width) => ({ scheme, width }))),
  )("shows the focus ring of Visa lösenord on the field that it stands in, and the field's border also with an error, with at least 3:1 in a $scheme browser at $width px (README.md, rule 5; #207, #228)", async ({ scheme, width }) => {
    onTestFinished(async () => {
      await setColourScheme("light");
      await page.viewport(1280, 800);
    });
    await page.viewport(width, 800);
    await setColourScheme(scheme);
    await renderApp(loginClient().client, "/login");
    await expect.element(password()).toBeVisible();
    await expect.poll(() => [...document.documentElement.classList]).toEqual(expect.arrayContaining(["style-nova", ...(scheme === "dark" ? ["dark"] : [])]));
    const field = password().element();
    const border = () => lineContrast(getComputedStyle(field).borderBottomColor, field.parentElement);
    await expect.poll(border).toBeGreaterThanOrEqual(3);
    (field as HTMLElement).focus();
    await userEvent.keyboard("{Tab}");
    const toggle = page.getByRole("button", { name: t("login.show-password") });
    await expect.element(toggle).toHaveFocus();
    await expect.poll(() => focusRingOf(toggle.element())).toMatchObject({ outline: "solid 2px 2px", inRing: true });
    // The field is no parent of the button, which stands over it: the ring lies on the field's own fill.
    expect(lineContrast(getComputedStyle(toggle.element()).outlineColor, field)).toBeGreaterThanOrEqual(3);
    await submit().click();
    await expect.element(password()).toHaveAttribute("aria-invalid", "true");
    await Promise.all(field.getAnimations().map((one) => one.finished));
    expect(border()).toBeGreaterThanOrEqual(3);
  });

  it.each(
    (["light", "dark"] as const).flatMap((scheme) => ([400, 1280] as const).map((width) => ({ scheme, width }))),
  )("shows the focus ring of Visa lösenord with at least 3:1 also on the fill that the browser gives a password that it has filled in, in a $scheme browser at $width px (#207)", async ({ scheme, width }) => {
    onTestFinished(async () => {
      await setColourScheme("light");
      await page.viewport(1280, 800);
    });
    await page.viewport(width, 800);
    await setColourScheme(scheme);
    await renderApp(loginClient().client, "/login");
    await expect.element(password()).toBeVisible();
    await expect.poll(() => [...document.documentElement.classList]).toEqual(expect.arrayContaining(["style-nova", ...(scheme === "dark" ? ["dark"] : [])]));
    const field = password().element();
    await filledInByTheBrowser(field);
    // Chromium's own fill, which the ring's colour is made for (NORTFOX_TOKENS of the engine).
    await expect.poll(() => getComputedStyle(field).backgroundColor).toBe(scheme === "dark" ? "rgba(70, 90, 126, 0.4)" : "rgb(232, 240, 254)");
    (field as HTMLElement).focus();
    await userEvent.keyboard("{Tab}");
    const toggle = page.getByRole("button", { name: t("login.show-password") });
    await expect.element(toggle).toHaveFocus();
    await expect.poll(() => focusRingOf(toggle.element())).toMatchObject({ outline: "solid 2px 2px", inRing: true });
    expect(lineContrast(getComputedStyle(toggle.element()).outlineColor, field)).toBeGreaterThanOrEqual(3);
  });

  it("has one primary, Logga in, in each step, and when the server failed", async () => {
    const primaries = () => [...document.querySelectorAll(".cn-button-variant-default")].map((button) => button.textContent);
    const loginWithPassword = vi
      .fn()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail of internal-error.", { errorId: ERROR_ID }))
      .mockResolvedValue({ outcome: "totp-required", challenge: CHALLENGE });
    await renderApp(loginClient({ loginWithPassword }).client, "/login");
    await expect.element(submit()).toBeVisible();
    expect(primaries()).toEqual([t("login.submit")]);
    await fillPassword();
    await submit().click();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed"))).toBeVisible();
    expect(primaries()).toEqual([t("login.submit")]);
    await submit().click();
    await expect.element(page.getByLabelText(t("login.code"))).toBeVisible();
    expect(primaries()).toEqual([t("login.submit")]);
  });
});

describe("the code", () => {
  it("comes after totp-required, with focus in its field, and signs in with the challenge and the code", async () => {
    const verifyTotp = vi.fn((): Promise<void> => {
      signIn();
      return Promise.resolve();
    });
    const { client, signIn } = loginClient({
      loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }),
      verifyTotp,
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    const app = await renderApp(client, "/login");
    await fillPassword();
    await submit().click();
    const code = page.getByLabelText(t("login.code"));
    await expect.element(code).toHaveFocus();
    await expect.element(page.getByText(t("login.code-intro"))).toBeVisible();
    await expect.element(code).toHaveAttribute("inputmode", "numeric");
    await expect.element(code).toHaveAttribute("autocomplete", "one-time-code");
    expect(password().elements()).toEqual([]);
    await code.fill("123456");
    await submit().click();
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(verifyTotp).toHaveBeenCalledWith({ challenge: CHALLENGE, code: "123456" }, expect.objectContaining({ signal: expect.any(AbortSignal) as AbortSignal }));
    // The picker shows the person's companies, and no failure.
    await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("drops spaces and other characters from a pasted or typed code, and shows tabular digits with a little letter spacing (rules.md section 3)", async () => {
    const verifyTotp = vi.fn((): Promise<void> => Promise.resolve());
    await renderApp(loginClient({ loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }), verifyTotp }).client, "/login");
    await fillPassword();
    await submit().click();
    const code = page.getByLabelText(t("login.code"));
    await code.fill("123 456");
    await expect.element(code).toHaveValue("123456");
    await code.fill("");
    await userEvent.type(code, "12-3 4a56");
    await expect.element(code).toHaveValue("123456");
    await code.fill("123 456 7");
    await expect.element(code).toHaveValue("123456");
    const look = getComputedStyle(code.element());
    expect(look.fontVariantNumeric).toBe("tabular-nums");
    expect(look.letterSpacing).not.toBe("normal");
    await submit().click();
    await expect.poll(() => verifyTotp.mock.calls.length).toBe(1);
    expect(verifyTotp).toHaveBeenCalledWith({ challenge: CHALLENGE, code: "123456" }, expect.objectContaining({ signal: expect.any(AbortSignal) as AbortSignal }));
  });

  it("shows a wrong code's refusal on the form, a field problem of the code on its field, and goes back to the password", async () => {
    const verifyTotp = vi
      .fn()
      .mockRejectedValueOnce(refusal(422, "sign-in-failed", "Made-up detail of sign-in-failed for a code."))
      .mockRejectedValueOnce(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "pattern", detail: t("login.code-intro"), pointer: "/code" }] }));
    await renderApp(loginClient({ loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }), verifyTotp }).client, "/login");
    await fillPassword();
    await submit().click();
    await page.getByLabelText(t("login.code")).fill("000000");
    await submit().click();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of sign-in-failed for a code.")).toBeVisible();
    await page.getByLabelText(t("login.code")).fill("123457");
    await submit().click();
    await expect.element(page.getByLabelText(t("login.code"))).toHaveAttribute("aria-invalid", "true");
    expect(verifyTotp).toHaveBeenCalledTimes(2);
    await page.getByRole("button", { name: t("login.back") }).click();
    await expect.element(identifier()).toHaveValue("elin@example.com");
    await expect.element(password()).toHaveValue("");
    expect(page.getByLabelText(t("login.code")).elements()).toEqual([]);
  });
});

describe("Försök igen of a failed sign-in", () => {
  const retry = () => page.getByRole("button", { name: t("outside.retry"), exact: true });
  const code = () => page.getByLabelText(t("login.code"), { exact: true });
  const failed = () => page.getByRole("alert").getByText(t("outside.server-failed"));
  const failure = () => refusal(500, "internal-error", "Made-up detail of internal-error.");
  const totp = () => Promise.resolve({ outcome: "totp-required" as const, challenge: CHALLENGE });

  /** The step's form, once its call has failed: focus is on the message, and Tab goes to "Försök igen". */
  async function failedStep(step: "the password" | "the code", calls: { readonly loginWithPassword: Operations["loginWithPassword"]; readonly verifyTotp: Operations["verifyTotp"] }, others: Partial<Operations> = {}) {
    const app = await renderApp(loginClient({ ...calls, ...others }).client, "/login");
    await fillPassword();
    await submit().click();
    if (step === "the code") {
      await code().fill("123456");
      await submit().click();
    }
    await expect.element(failed()).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await userEvent.tab();
    await expect.element(retry()).toHaveFocus();
    return app;
  }

  /** A step's call that fails at first, and then answers as the test says; the other step's call goes well. */
  function callsOf(step: "the password" | "the code", next: () => Promise<never>) {
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>(totp);
    const verifyTotp = vi.fn<Operations["verifyTotp"]>();
    const failing = step === "the password" ? loginWithPassword : verifyTotp;
    failing.mockRejectedValueOnce(failure()).mockImplementation(next);
    return { loginWithPassword, verifyTotp, sent: () => failing.mock.calls.length };
  }

  it.each(["the password", "the code"] as const)("focus stays on Försök igen of a failed sign-in while it runs: the message stays, the button is busy, and the next answer takes both: %s (#232)", async (step) => {
    const again = deferred<never>();
    const { sent, ...calls } = callsOf(step, () => again.promise);
    await failedStep(step, calls);
    await userEvent.keyboard("{Enter}");
    await expect.poll(sent).toBe(2);
    await expect.element(retry()).toHaveAttribute("aria-busy", "true");
    await expect.element(retry()).toHaveFocus();
    await expect.element(failed()).toBeVisible();
    // A busy button sends nothing more.
    await userEvent.keyboard("{Enter}");
    expect(sent()).toBe(2);
    again.reject(refusal(422, "sign-in-failed", "Made-up detail of sign-in-failed."));
    await expect.element(page.getByRole("alert").getByText("Made-up detail of sign-in-failed.")).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    expect(failed().elements()).toEqual([]);
    expect(retry().elements()).toEqual([]);
  });

  it.each(["the password", "the code"] as const)("a try that fails offline leaves the message, with focus on Försök igen, which then needs a connection: %s (#232)", async (step) => {
    const again = deferred<never>();
    const { sent, ...calls } = callsOf(step, () => again.promise);
    await failedStep(step, calls);
    await userEvent.keyboard("{Enter}");
    await expect.poll(sent).toBe(2);
    goOffline();
    again.reject(dropped());
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(retry()).toHaveAttribute("aria-disabled", "true");
    await expect.element(retry()).not.toHaveAttribute("aria-busy");
    await expect.element(retry()).toHaveFocus();
    await expect.element(failed()).toBeVisible();
  });

  it.each(["the password", "the code"] as const)("once Försök igen has signed the person in, nothing says that they are not, and focus is on the busy Logga in until the page has read the session: %s (#232)", async (step) => {
    const session = deferred<Session>();
    const { sent, ...calls } = callsOf(step, () => Promise.resolve({ outcome: "signed-in" }) as Promise<never>);
    let reads = 0;
    const getSession = () => {
      reads += 1;
      return reads === 1 ? Promise.reject(SIGNED_OUT()) : session.promise;
    };
    const app = await failedStep(step, calls, { getSession, listCompanies: () => Promise.resolve(companiesPage([COMPANY])), listRecentCompanies: () => Promise.resolve({ companies: [] }) });
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => reads).toBe(2);
    expect(sent()).toBe(2);
    await expect.poll(() => page.getByRole("alert").elements()).toEqual([]);
    await expect.element(submit()).toHaveAttribute("aria-busy", "true");
    await expect.element(submit()).toHaveFocus();
    session.resolve(SESSION);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(sent()).toBe(2);
  });

  it("the focus stays where the person has gone while Försök igen runs, once it has signed them in", async () => {
    const again = deferred<never>();
    const { sent, ...calls } = callsOf("the password", () => again.promise);
    let reads = 0;
    const getSession = () => {
      reads += 1;
      return reads === 1 ? Promise.reject(SIGNED_OUT()) : new Promise<never>(() => undefined);
    };
    await failedStep("the password", calls, { getSession });
    await userEvent.keyboard("{Enter}");
    await expect.poll(sent).toBe(2);
    await identifier().click();
    again.resolve({ outcome: "signed-in" } as never);
    await expect.poll(() => page.getByRole("alert").elements()).toEqual([]);
    await expect.element(submit()).toHaveAttribute("aria-busy", "true");
    await expect.element(identifier()).toHaveFocus();
  });

  it("a password that Försök igen sends goes on to the code, with no message and focus in its field", async () => {
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>(totp).mockRejectedValueOnce(failure());
    await failedStep("the password", { loginWithPassword, verifyTotp: vi.fn() });
    await userEvent.keyboard("{Enter}");
    await expect.element(code()).toHaveFocus();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("a field problem that Försök igen brings shows on its field, with focus there, and the message goes", async () => {
    const detail = t("login.identifier-missing");
    const { sent, ...calls } = callsOf("the password", () => Promise.reject(refusal(400, "invalid-request", "Made-up detail.", { errors: [{ code: "too-long", detail, pointer: "/identifier" }] })));
    await failedStep("the password", calls);
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(detail)).toBeVisible();
    await expect.element(identifier()).toHaveFocus();
    expect(sent()).toBe(2);
    expect(failed().elements()).toEqual([]);
    expect(retry().elements()).toEqual([]);
  });

  it.each([
    ["an emptied password", () => password(), "", t("login.password-missing")],
    ["an emptied address", () => identifier(), "", t("login.identifier-missing")],
    ["an address of spaces alone", () => identifier(), "  ", t("login.identifier-missing")],
  ] as const)("Försök igen with %s shows its text and sends nothing (#235)", async (_which, field, text, missing) => {
    const { sent, ...calls } = callsOf("the password", () => Promise.reject(failure()));
    await failedStep("the password", calls);
    await field().fill(text);
    await retry().click();
    await expect.element(page.getByText(missing, { exact: true })).toBeVisible();
    await expect.element(field()).toHaveAttribute("aria-invalid", "true");
    await expect.element(field()).toHaveAccessibleDescription(missing);
    await expect.element(field()).toHaveFocus();
    expect(failed().elements()).toEqual([]);
    expect(retry().elements()).toEqual([]);
    expect(sent()).toBe(1);
  });

  it.each([
    ["Försök igen", "an empty code", ""],
    ["Försök igen", "a code with five digits", "12345"],
    ["Logga in", "an empty code", ""],
    ["Logga in", "a code with five digits", "12345"],
  ] as const)("%s with %s shows its text on the field, with focus there, and sends nothing (#235)", async (button, _which, text) => {
    const { sent, ...calls } = callsOf("the code", () => Promise.reject(failure()));
    await failedStep("the code", calls);
    await code().fill(text);
    await (button === "Försök igen" ? retry() : submit()).click();
    await expect.element(page.getByText("Ange koden med sex siffror.", { exact: true })).toBeVisible();
    await expect.element(code()).toHaveAttribute("aria-invalid", "true");
    await expect.element(code()).toHaveAccessibleDescription("Ange koden med sex siffror.");
    await expect.element(code()).toHaveFocus();
    expect(failed().elements()).toEqual([]);
    expect(retry().elements()).toEqual([]);
    expect(sent()).toBe(1);
  });
});

describe("the fields of the form", () => {
  it("keep the names that a browser and a password manager know them by, and what each holds", async () => {
    await renderApp(loginClient({ loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }) }).client, "/login");
    await expect.element(identifier()).toHaveAttribute("name", "identifier");
    await expect.element(identifier()).toHaveAttribute("autocomplete", "username");
    await expect.element(password()).toHaveAttribute("name", "password");
    await expect.element(password()).toHaveAttribute("autocomplete", "current-password");
    // A spell checker may send what it reads to a server, also a password that shows.
    await expect.element(password()).toHaveAttribute("spellcheck", "false");
    await fillPassword();
    await submit().click();
    await expect.element(page.getByLabelText(t("login.code"))).toHaveAttribute("name", "code");
  });
});

describe("the links under the form (login.md, section 3)", () => {
  it("offer Glömt ditt lösenord? and Använd återställningskod after Logga in, in the password step and not in the code step", async () => {
    await renderApp(loginClient({ loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }) }).client, "/login");
    const forgot = page.getByRole("link", { name: t("login.forgot") });
    const recovery = page.getByRole("link", { name: t("login.use-recovery-code") });
    await expect.element(forgot).toHaveAttribute("href", "/login/forgot");
    await expect.element(recovery).toHaveAttribute("href", "/login/recovery");
    expect(submit().element().compareDocumentPosition(forgot.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(forgot.element().compareDocumentPosition(recovery.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await fillPassword();
    await submit().click();
    await expect.element(page.getByLabelText(t("login.code"))).toBeVisible();
    expect(forgot.elements()).toEqual([]);
    expect(recovery.elements()).toEqual([]);
  });
});

describe("the refusals", () => {
  it("show 429 and 503 with the server's text, in the warning look", async () => {
    for (const [status, code, detail] of [
      [429, "too-many-attempts", "Made-up detail of too-many-attempts."],
      [429, "too-many-requests", "Made-up detail of too-many-requests."],
      [503, "server-busy", "Made-up detail of server-busy."],
    ] as const) {
      const app = await renderApp(loginClient({ loginWithPassword: () => Promise.reject(refusal(status, code, detail)) }).client, "/login");
      await fillPassword();
      await submit().click();
      const alert = page.getByRole("alert");
      await expect.element(alert.getByText(detail)).toBeVisible();
      await expect.element(alert).toHaveAttribute("data-look", "warning");
      await app.shown.unmount();
    }
  });

  it("show a 403 with the server's text", async () => {
    await renderApp(loginClient({ loginWithPassword: () => Promise.reject(refusal(403, "origin-not-allowed", "Made-up detail of origin-not-allowed.")) }).client, "/login");
    await fillPassword();
    await submit().click();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of origin-not-allowed.")).toBeVisible();
  });

  it("show what did not happen when the server failed, with Försök igen, which sends again, and Kopiera fel-ID", async () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const loginWithPassword = vi
      .fn()
      .mockRejectedValueOnce(refusal(500, "internal-error", t("problem.internal-error"), { errorId: ERROR_ID }))
      .mockRejectedValueOnce(refusal(500, "internal-error", t("problem.internal-error")));
    await renderApp(loginClient({ loginWithPassword }).client, "/login");
    await fillPassword();
    await submit().click();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed"))).toBeVisible();
    await page.getByRole("button", { name: t("outside.copy-error-id") }).click();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(ERROR_ID);
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => loginWithPassword.mock.calls.length).toBe(2);
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed"))).toBeVisible();
    expect(page.getByRole("button", { name: t("outside.copy-error-id") }).elements()).toEqual([]);
  });

  it("keep the button busy while the call runs, and send nothing more meanwhile", async () => {
    const answer = deferred<{ outcome: "totp-required"; challenge: string }>();
    const loginWithPassword = vi.fn(() => answer.promise);
    await renderApp(loginClient({ loginWithPassword }).client, "/login");
    await fillPassword();
    await submit().click();
    await expect.element(submit()).toHaveAttribute("aria-busy", "true");
    await password().click();
    await userEvent.keyboard("{Enter}");
    expect(loginWithPassword).toHaveBeenCalledTimes(1);
    answer.resolve({ outcome: "totp-required", challenge: CHALLENGE });
    await expect.element(page.getByLabelText(t("login.code"))).toBeVisible();
  });

  // The form shows until the page has read the session that the sign-in
  // gave. A click meanwhile would send the used challenge again, or make a
  // second session on a known device.
  it.each([
    ["the code", true],
    ["a known device", false],
  ])("keep the button busy after %s signs in, until the session is read, and send nothing more meanwhile", async (_step, withCode) => {
    const session = deferred<Session>();
    let signedIn = false;
    const loginWithPassword = vi.fn((): ReturnType<Operations["loginWithPassword"]> => {
      if (withCode) {
        return Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE });
      }
      signedIn = true;
      return Promise.resolve({ outcome: "signed-in" });
    });
    const verifyTotp = vi.fn((): Promise<void> => {
      signedIn = true;
      return Promise.resolve();
    });
    const client = fakeClient({
      getSession: () => (signedIn ? session.promise : Promise.reject(SIGNED_OUT())),
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      loginWithPassword,
      verifyTotp,
      // The company picker's lists, which the page shows after the sign-in.
      listCompanies: () => Promise.resolve({ items: [], total: 0 }),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    const app = await renderApp(client, "/login");
    await fillPassword();
    await submit().click();
    if (withCode) {
      await page.getByLabelText(t("login.code")).fill("123456");
      await submit().click();
      await expect.poll(() => verifyTotp.mock.calls.length).toBe(1);
    }
    await expect.element(submit()).toHaveAttribute("aria-busy", "true");
    await submit().click({ force: true });
    await userEvent.keyboard("{Enter}");
    expect(loginWithPassword).toHaveBeenCalledTimes(1);
    expect(verifyTotp).toHaveBeenCalledTimes(withCode ? 1 : 0);
    session.resolve(SESSION);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("give each failure its look, or none: the server failed and a timeout say what did not happen", () => {
    const problem = { type: "about:blank", title: "Made up", status: 422, detail: "Made-up detail of sign-in-failed.", code: "sign-in-failed" };
    expect(messageOf({ kind: "refused", status: 422, problem })).toEqual({ look: "refusal", text: { written: problem.detail, keys: "problem.sign-in-failed" } });
    expect(messageOf({ kind: "refused", status: 429, problem })).toEqual({ look: "warning", text: { written: problem.detail, keys: "problem.sign-in-failed" } });
    expect(messageOf({ kind: "not-allowed", problem })).toEqual({ look: "refusal", text: { written: problem.detail, keys: "problem.sign-in-failed" } });
    expect(messageOf({ kind: "server-failed", errorId: ERROR_ID })).toEqual({ look: "server", text: message("outside.server-failed"), errorId: ERROR_ID });
    expect(messageOf({ kind: "timeout" })).toEqual({ look: "server", text: message("outside.timeout") });
    expect(messageOf({ kind: "offline" })).toBeUndefined();
    expect(messageOf({ kind: "signed-out" })).toBeUndefined();
  });
});

describe("a refused OIDC sign-in", () => {
  it("shows each code's text from the catalogue on the form when the page loads with ?error=<code>, and focus moves to it (#132)", async () => {
    for (const [code, text] of [
      ["oidc-not-configured", t("oidc-login-refusal.oidc-not-configured")],
      ["sign-in-failed", t("oidc-login-refusal.sign-in-failed")],
      ["oidc-account-not-linked", t("oidc-login-refusal.oidc-account-not-linked")],
    ] as const) {
      const app = await renderApp(loginClient().client, `/login?error=${code}`);
      await expect.element(page.getByRole("alert").getByText(text)).toBeVisible();
      await expect.element(page.getByRole("alert")).toHaveFocus();
      await app.shown.unmount();
    }
  });

  it("shows nothing for a code that is not one of them", async () => {
    await renderApp(loginClient().client, "/login?error=made-up-code");
    await expect.element(submit()).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });
});

describe("the methods (L1)", () => {
  it("offer the password alone when the install has no provider, with no divider", async () => {
    await renderApp(loginClient().client, "/login");
    await expect.element(submit()).toBeVisible();
    expect(page.getByText(t("login.or"), { exact: true }).elements()).toEqual([]);
    expect(page.getByRole("button", { name: t("login.with-bankid") }).elements()).toEqual([]);
    expect(document.querySelectorAll("[data-sign-in]")).toHaveLength(0);
  });

  it("offer a button for each OIDC provider, which goes to its start through goToServer, and the divider", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const loginMethods: LoginMethods = { bankId: false, oidcProviders: [{ id: "login-example", name: "Login Example", kind: "oidc" }], logos: [] };
    await renderApp(loginClient({ loginMethods }).client, "/login");
    await page.getByRole("button", { name: t("login.with-provider", { name: "Login Example" }) }).click();
    expect(to).toHaveBeenCalledExactlyOnceWith("/v1/auth/oidc/login-example/start");
    await expect.element(page.getByText(t("login.or"), { exact: true })).toBeVisible();
    expect(page.getByRole("button", { name: t("login.with-bankid") }).elements()).toEqual([]);
  });

  it("offer BankID only when the install has a BankID provider", async () => {
    await renderApp(loginClient({ loginMethods: { bankId: true, oidcProviders: [], logos: [] } }).client, "/login");
    await expect.element(page.getByRole("button", { name: t("login.with-bankid") })).toBeVisible();
  });

  it("show the password form alone, with no error, when the methods cannot be read", async () => {
    await renderApp(loginClient({ getLoginMethods: () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) }).client, "/login");
    await expect.element(submit()).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(document.querySelectorAll("[data-sign-in]")).toHaveLength(0);
  });
});

describe("offline", () => {
  it("shows the bar, and every sign-in action needs a connection, until the browser is online again", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const loginMethods: LoginMethods = { bankId: false, oidcProviders: [{ id: "login-example", name: "Login Example", kind: "oidc" }], logos: [] };
    await renderApp(loginClient({ loginMethods }).client, "/login");
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(submit()).toHaveAttribute("aria-disabled", "true");
    await expect.element(submit()).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expect.element(page.getByRole("button", { name: t("login.with-provider", { name: "Login Example" }) })).toHaveAttribute("aria-disabled", "true");
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(page.getByText(t("outside.offline"))).not.toBeInTheDocument();
    await expect.element(submit()).not.toHaveAttribute("aria-disabled");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
  });

  it("sends nothing while the browser is offline, also on Enter", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const loginWithPassword = vi.fn();
    await renderApp(loginClient({ loginWithPassword }).client, "/login");
    await fillPassword();
    await userEvent.keyboard("{Enter}");
    await submit().click({ force: true });
    expect(loginWithPassword).not.toHaveBeenCalled();
  });

  it("gives Försök igen of the server-failed look the reason too, in each step, and it sends nothing while offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const loginWithPassword = vi
      .fn()
      .mockRejectedValueOnce(refusal(500, "internal-error", t("problem.internal-error"), { errorId: ERROR_ID }))
      .mockResolvedValue({ outcome: "totp-required", challenge: CHALLENGE });
    const verifyTotp = vi.fn(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await renderApp(loginClient({ loginWithPassword, verifyTotp }).client, "/login");
    const retry = () => page.getByRole("button", { name: t("outside.retry") });
    await fillPassword();
    await submit().click();
    await expect.element(retry()).toBeVisible();
    await expect.element(retry()).not.toHaveAttribute("aria-disabled");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(retry()).toHaveAttribute("aria-disabled", "true");
    await expect.element(retry()).toHaveAccessibleDescription(t("outside.needs-connection"));
    await retry().click({ force: true });
    expect(loginWithPassword).toHaveBeenCalledTimes(1);
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed"))).toBeVisible();
    // Online again, Försök igen sends; the code step's server-failed look has the reason too.
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(retry()).not.toHaveAttribute("aria-disabled");
    await retry().click();
    await page.getByLabelText(t("login.code")).fill("123456");
    await submit().click();
    await expect.element(retry()).toBeVisible();
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(retry()).toHaveAttribute("aria-disabled", "true");
    await retry().click({ force: true });
    expect(verifyTotp).toHaveBeenCalledTimes(1);
  });

  it("shows the bar when a call fails because the browser went offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    await renderApp(
      loginClient({
        loginWithPassword: () => {
          online.mockReturnValue(false);
          return Promise.reject(new TypeError("Failed to fetch"));
        },
      }).client,
      "/login",
    );
    await fillPassword();
    await submit().click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });
});

describe("the privacy notice's link (issue #245)", () => {
  /** A client whose sign-in asks for the code, and then shows the picker's page, with the test's answer of the operator's links. */
  function noticeClient(getOperatorLinks: Operations["getOperatorLinks"], more: Parameters<typeof loginClient>[0] = {}) {
    const { client, signIn } = loginClient({
      loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }),
      verifyTotp: () => {
        signIn();
        return Promise.resolve();
      },
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      getOperatorLinks,
      ...more,
    });
    return client;
  }
  const code = () => page.getByLabelText(t("login.code"));
  const answers = (links: OperatorLinks) => () => Promise.resolve(links);

  it("is the last line of the page, in Swedish, in the step with the password and in the one with the code", async () => {
    await renderApp(noticeClient(answers(BOTH_LINKS)), "/login");
    await expectLastLine();
    expect(noticeLink().element().compareDocumentPosition(page.getByRole("link", { name: t("login.use-recovery-code") }).element())).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    await fillPassword();
    await submit().click();
    await expect.element(code()).toBeVisible();
    await expectLastLine();
    expect(noticeLink().element().compareDocumentPosition(page.getByRole("button", { name: t("login.back") }).element())).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    await page.getByRole("button", { name: t("login.back") }).click();
    await expect.element(password()).toBeVisible();
    await expectLastLine();
  });

  it("is the last Tab stop, after Använd återställningskod", async () => {
    await renderApp(noticeClient(answers(BOTH_LINKS)), "/login");
    await expect.element(noticeLink()).toBeVisible();
    (page.getByRole("link", { name: t("login.use-recovery-code") }).element() as HTMLElement).focus();
    await userEvent.tab();
    await expect.element(noticeLink()).toHaveFocus();
  });

  it.each([
    ["nothing is set", NO_LINKS],
    ["the terms alone are set", { terms: BOTH_LINKS.terms }],
  ] as const)("is not there when %s, in either step", async (_case, links) => {
    const getOperatorLinks = vi.fn(answers(links));
    await renderApp(noticeClient(getOperatorLinks), "/login");
    await fillPassword();
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
    expect(linksOut()).toEqual([]);
    expect(page.getByRole("link").elements().map((link) => link.textContent)).toEqual([t("outside.skip"), t("login.forgot"), t("login.use-recovery-code")]);
    await submit().click();
    await expect.element(code()).toBeVisible();
    expect(linksOut()).toEqual([]);
  });

  it.each([320, 1280])("a late answer moves nothing above the link, and leaves the focus and what was typed, in both steps: at %i px", async (width) => {
    await page.viewport(width, 1600);
    const loginMethods: LoginMethods = { bankId: true, oidcProviders: [{ id: "login-example", name: "Login Example", kind: "oidc" }], logos: [] };
    for (const step of ["password", "code"] as const) {
      const held = deferred<OperatorLinks>();
      const app = await renderApp(noticeClient(() => held.promise, { loginMethods }), "/login");
      await expect.element(page.getByRole("button", { name: t("login.with-bankid") })).toBeVisible();
      await drawn();
      await fillPassword();
      if (step === "code") {
        await submit().click();
        await code().fill("123");
      }
      const typed = step === "code" ? code() : password();
      await expect.element(typed).toHaveFocus();
      const before = placesAbove();
      expect(before.length).toBeGreaterThan(5);
      expect(linksOut()).toEqual([]);
      held.resolve(BOTH_LINKS);
      await expectLastLine();
      expect(placesAbove()).toEqual(before);
      await expect.element(typed).toHaveFocus();
      await userEvent.keyboard("4");
      await expect.element(typed).toHaveValue(step === "code" ? "1234" : "made-up password of the test4");
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await app.shown.unmount();
    }
    await page.viewport(414, 896);
  });

  it("the page works before the answer has come: the sign-in goes through", async () => {
    const app = await renderApp(noticeClient(() => new Promise(() => undefined)), "/login");
    await fillPassword();
    await submit().click();
    await code().fill("123456");
    await submit().click();
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
  });

  it.each(NO_ANSWER)("with %s there is no link and no error, the sign-in works, and only the next visit asks again", async (way) => {
    const { getOperatorLinks, settled } = noAnswerFirst(way);
    const app = await renderApp(noticeClient(getOperatorLinks), "/login");
    await settled();
    expect(linksOut()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
    vi.restoreAllMocks();
    if (way === "a browser that is offline") {
      goOnline();
      await expect.element(page.getByText(t("outside.offline"))).not.toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    await fillPassword();
    await submit().click();
    await code().fill("123456");
    expect(linksOut()).toEqual([]);
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
    await submit().click();
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
    await app.shown.unmount();
    await renderApp(noticeClient(getOperatorLinks), "/login");
    await expectLastLine();
    expect(getOperatorLinks).toHaveBeenCalledTimes(2);
  });
});
