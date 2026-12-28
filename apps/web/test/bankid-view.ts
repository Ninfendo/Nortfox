// SPDX-License-Identifier: AGPL-3.0-only

// The login page's BankID view, as a test opens it: the whole app at /login
// on a made-up server (test/bankid.ts) whose install has BankID, and a press
// on "Logga in med BankID". The test holds the clock before it opens the
// view (test/order-clock.ts), and moves it with pass.

import type { LoginMethods, Operations } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { expect, vi } from "vitest";
import { page } from "vitest/browser";
import { SECOND_CLICK_MS } from "../src/shared/second-click.ts";
import type { BankIdServer } from "./bankid.ts";
import { COMPANY, NO_LINKS, NO_METHODS, SIGNED_OUT, companiesPage, fakeClient } from "./fake-client.ts";
import { settle } from "./held-clock.ts";
import { renderApp } from "./render-app.tsx";
import { holdKey } from "./still-press.ts";

const { t } = withBankIdTexts(translator("sv", sv));

/** An install with BankID alone. */
export const WITH_BANKID: LoginMethods = { ...NO_METHODS, bankId: true };

/** The parts of the page and of the view. */
export const bankId = {
  /** "Logga in med BankID" of the login page, which opens the view. */
  opens: () => page.getByRole("button", { name: t("login.with-bankid") }),
  heading: () => page.getByRole("heading", { name: t("login.with-bankid") }),
  /** The QR code, which is a button. */
  code: () => page.getByRole("button", { name: t("bankid-view.qr-code") }),
  /** What the QR code draws now. */
  drawn: () => bankId.code().element().querySelector("path")?.getAttribute("d"),
  /** The time left as the screen shows it, or none. */
  time: () => /\d:\d\d/u.exec(document.querySelector("main")?.textContent ?? "")?.[0],
  extend: () => page.getByRole("button", { name: t("bankid-view.extend") }),
  /** The QR code in full screen, and what it holds: the code, "Förläng tiden" and "Stäng". The view's own stay behind it. */
  fullScreen: () => page.getByRole("dialog", { name: t("bankid-view.full-screen") }),
  fullCode: () => bankId.fullScreen().getByRole("button", { name: t("bankid-view.full-screen-code") }),
  fullExtend: () => bankId.fullScreen().getByRole("button", { name: t("bankid-view.extend") }),
  close: () => bankId.fullScreen().getByRole("button", { name: t("dialog.close"), exact: true }),
  /** "Hjälp att skanna QR-koden", and the help that it opens. */
  scanHelp: () => page.getByRole("button", { name: t("bankid-view.scan-help") }),
  scanHelpText: () => page.getByText(t("bankid-view.scan-help-text")),
  /** The link that opens the BankID app on this device. */
  app: () => page.getByRole("link", { name: t("bankid-view.start-app") }),
  /** The switch from the QR code to this device, and the one back. */
  useThisDevice: () => page.getByRole("button", { name: t("bankid-view.use-this-device") }),
  useOtherDevice: () => page.getByRole("button", { name: t("bankid-view.use-other-device") }),
  retry: () => page.getByRole("button", { name: t("outside.retry") }),
  cancel: () => page.getByRole("button", { name: t("outside.cancel") }),
  /** The status line: the offline bar is a status too. */
  status: (): HTMLElement => one("[role=status]:not([data-look])"),
  /** What a screen reader hears of the time left. */
  spoken: (): HTMLElement => one("[aria-live]"),
  /** The message in place of the code or over the password, or none. */
  alert: () => page.getByRole("alert"),
  /** The password step of a person's first sign-in with BankID: its heading, its field and its button. */
  passwordStep: () => page.getByRole("heading", { name: t("bankid-view.password-step") }),
  password: () => page.getByLabelText(t("login.password"), { exact: true }),
  verify: () => page.getByRole("button", { name: t("bankid-view.verify") }),
};

/** The one element of the page that `selector` names: fails when it has none, or more. */
function one(selector: string): HTMLElement {
  const found = document.querySelectorAll<HTMLElement>(selector);
  const [first] = found;
  if (first === undefined || found.length > 1) {
    throw new Error(`The page has ${String(found.length)} of ${selector}.`);
  }
  return first;
}

/** Lets the time pass in which the page takes no click: after the view or its full screen has opened or closed, and after "Försök igen", "Förläng tiden", "Verifiera", the help and the switch between the devices (src/shared/second-click.ts). */
export const secondClickPassed = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, SECOND_CLICK_MS);
  });

/** Holds Enter down on what has the focus, for so long that the page takes a click again before each time that the key repeats. That is four presses, so what each of them opened or closed would not be as after the first. */
export async function holdEnter(): Promise<void> {
  await secondClickPassed();
  await holdKey("Enter", "down");
  for (let time = 0; time < 3; time += 1) {
    await settle();
    await secondClickPassed();
    await holdKey("Enter", "repeat");
  }
  await holdKey("Enter", "up");
  await settle();
}

/** Presses "Avbryt", once the page takes the click. */
export async function pressCancel(): Promise<void> {
  await secondClickPassed();
  await bankId.cancel().click();
}

/** Presses "Försök igen", once the page takes the click. */
export async function pressRetry(): Promise<void> {
  await secondClickPassed();
  await bankId.retry().click();
}

/** Shows the QR code in full screen by a press on it, once the page takes the click, and waits until the page takes the next one. */
export async function openFullScreen(): Promise<void> {
  await secondClickPassed();
  await bankId.code().click();
  await expect.element(bankId.fullScreen()).toBeVisible();
  await secondClickPassed();
}

/** Presses "Verifiera", once the page takes the click. */
export async function pressVerify(): Promise<void> {
  await secondClickPassed();
  await bankId.verify().click();
}

/** The made-up client of the page. It has no session: a test that signs the person in gives its own getSession, and the person then has a company. */
export function loginClient(server: BankIdServer, methods: Partial<Operations> = {}) {
  return fakeClient({
    getSession: () => Promise.reject(SIGNED_OUT()),
    getLoginMethods: () => Promise.resolve(WITH_BANKID),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
    listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
    listRecentCompanies: () => Promise.resolve({ companies: [] }),
    ...server.operations,
    ...methods,
  });
}

/** Opens the login page at `path`, in a memory router or as `render` does, and BankID's view on it by a `press`: its first order has started and answered, as far as the server lets it, and the page takes the next click. */
export async function openBankId(
  server: BankIdServer,
  { path = "/login", methods = {}, press = "click", render = renderApp }: { readonly path?: string; readonly methods?: Partial<Operations>; readonly press?: "click" | "dblClick"; readonly render?: (client: Operations, address: string) => ReturnType<typeof renderApp> } = {},
) {
  const app = await render(loginClient(server, methods), path);
  await bankId.opens()[press]();
  const taken = secondClickPassed();
  // "Avbryt" shows before the view's file has come; this region comes with the view.
  await vi.waitFor(() => bankId.spoken(), { timeout: 10_000 });
  await taken;
  await settle();
  return app;
}
