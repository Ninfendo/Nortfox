// SPDX-License-Identifier: AGPL-3.0-only

// Personlig e-post, the row of Personuppgifter whose change has two steps
// (issue #148, U3 and U4; docs/design/screens/profile.md, section 1): the
// new address with the password, and then the six-digit code that was
// mailed to it. The old address holds until the code is right. A change that
// waits shows its code step on load too, from getMe, and one that has ended
// says so. "Avbryt" only closes the row. The people are made up, with
// addresses at the reserved example domains, and so is the code.

import type { Me, Operations, Profile, Session } from "@nortfox/client";
import { formatInstant } from "@nortfox/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, deferred, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import {
  CODE,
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
import { BESIDE_THE_PROFILE, ME_TEXTS } from "../../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../../test/render-app.tsx";
import { browserZone } from "../activity/when.ts";

const { t } = ME_TEXTS.sv;

const LABEL = "Personlig e-post";
const CHANGE = "Ändra personlig e-post";
const OLD = SESSION.user.email;
const NEW = "elin.ny@example.org";
/** The change of the address that a page finds when it loads. */
const WAITING: Partial<Me> = { emailChange: { email: NEW, expiresAt: EXPIRES_AT } };
/** What the row says of a code: right after it was sent, and when the page finds the change. */
const SENT = (address: string) => `Vi har skickat en kod med sex siffror till ${address}. Den gäller i 20 minuter. Den gamla adressen gäller tills koden är rätt.`;
const WAITS = (address: string, expiresAt: string = EXPIRES_AT) =>
  `Vi har skickat en kod med sex siffror till ${address}. Den gäller till ${formatInstant(expiresAt, browserZone())}. Den gamla adressen gäller tills koden är rätt.`;
const ENDED = "Koden gäller inte längre, och e-postadressen är inte ändrad. Välj Ändra för att börja om.";

const code = () => field("Verifieringskod");
const verifyCode = () => button("Verifiera");
const valueIn = (label: string) => (field(label).element() as HTMLInputElement).value;
/** Whether the row shows its code step. */
const atCode = () => code().elements().length === 1;
const codeSent = (calls: readonly (readonly [{ readonly code: string }, ...unknown[]])[]) => calls.map(([body]) => body);

/** Shows Personuppgifter, once its rows are there. */
async function shown(client: Operations, path = "/me") {
  const app = await renderApp(client, path);
  await expect.poll(() => row(LABEL)).toBeDefined();
  return app;
}

/** Changes the address to `address` with the password, up to the code step. */
async function sendTo(address: string) {
  await open(CHANGE);
  await userEvent.fill(field(LABEL), address);
  await userEvent.keyboard("{Enter}");
  await verify();
  await expect.element(code()).toHaveFocus();
}

/** Types the code, and sends it with Enter. */
async function give(typed: string) {
  await userEvent.fill(code(), typed);
  await userEvent.keyboard("{Enter}");
}

/** Time for a call that must not come. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 100));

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

describe("the new address", () => {
  it("Ändra opens a field with the address, which a browser knows as an e-mail address, and an unchanged one closes the row", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    expect(valueOf(LABEL)).toBe(OLD);
    await open(CHANGE);
    await expect.element(field(LABEL)).toHaveFocus();
    expect(valueIn(LABEL)).toBe(OLD);
    await expect.element(field(LABEL)).toHaveAttribute("autocomplete", "email");
    await expect.element(field(LABEL)).toHaveAttribute("inputmode", "email");
    await userEvent.fill(field(LABEL), `  ${OLD} `);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => valueOf(LABEL)).toBe(OLD);
    await expect.element(button(CHANGE)).toHaveFocus();
    await open(CHANGE);
    await userEvent.fill(field(LABEL), NEW);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => valueOf(LABEL)).toBe(OLD);
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("an emptied field shows its text and opens no dialog", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    await open(CHANGE);
    await userEvent.fill(field(LABEL), "  ");
    await userEvent.click(save());
    await expect.element(field(LABEL)).toHaveFocus();
    await expect.element(field(LABEL)).toHaveAccessibleDescription("Ange en ny personlig e-post.");
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("goes trimmed with the password, and the row then asks for the code while the old address holds", async () => {
    const { client, updateMe, confirmPersonalEmail, me } = personServer();
    await shown(client());
    await open(CHANGE);
    await userEvent.fill(field(LABEL), `  ${NEW} `);
    await userEvent.keyboard("{Enter}");
    await expect.element(dialog()).toBeVisible();
    expect(updateMe).not.toHaveBeenCalled();
    await verify();
    await expect.element(page.getByText(SENT(NEW), { exact: true })).toBeVisible();
    await expect.element(code()).toHaveFocus();
    expect(updateMe.mock.calls.map(([body]) => body)).toEqual([{ email: NEW, verification: { password: PASSWORD } }]);
    // The row's label stands, with the code's field, its two buttons, and no "Ändra".
    expect(row(LABEL)?.querySelector("dt")?.textContent).toBe(LABEL);
    expect([...(row(LABEL)?.querySelectorAll("button") ?? [])].map((one) => one.textContent)).toEqual(["Avbryt", "Verifiera"]);
    await expect.element(code()).toHaveAttribute("autocomplete", "one-time-code");
    await expect.element(code()).toHaveAttribute("inputmode", "numeric");
    expect(me().user.email).toBe(OLD);
    expect(confirmPersonalEmail).not.toHaveBeenCalled();
    // Nothing is changed yet, so no notice says so.
    expect(page.getByRole("status").elements().map((one) => one.textContent).filter((text) => text !== "")).toEqual([]);
  });

  it("a dialog opened again for the address that is saved meanwhile closes, with the focus in the code's field, and one code is mailed", async () => {
    const server = personServer();
    const change = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => change.promise);
    await shown(server.client());
    await open(CHANGE);
    await userEvent.fill(field(LABEL), NEW);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    // The server is slow, since it sends the mail within the call: the person closes the dialog, and asks again.
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    server.becomes(changed(server.me(), { email: NEW }));
    change.resolve(profileOf(server.me()));
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await expect.element(code()).toHaveFocus();
    await give(CODE);
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    expect(server.updateMe).toHaveBeenCalledTimes(1);
  });

  it("an address with å, ä and ö goes as it was typed, trimmed", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    await open(CHANGE);
    await userEvent.clear(field(LABEL));
    await userEvent.type(field(LABEL), " elin@småländskaåkeriet.example ");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.element(page.getByText(SENT("elin@småländskaåkeriet.example"), { exact: true })).toBeVisible();
    expect(updateMe.mock.calls[0]?.[0].email).toBe("elin@småländskaåkeriet.example");
  });

  it("only the password, also in a BankID session", async () => {
    const { client } = personServer({ ...SESSION, method: "bankid" });
    await shown(client());
    await open(CHANGE);
    await userEvent.fill(field(LABEL), NEW);
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).toHaveAccessibleDescription("Den här ändringen kräver ditt lösenord.");
  });

  it("a wrong password shows on Lösenord and nothing changes, and the right one then sends the same change with its key (V1's half)", async () => {
    const { client, updateMe, me } = personServer();
    updateMe.mockImplementationOnce(() => Promise.reject(refusal(422, "verification-failed", "Made-up detail.", { pointer: "/verification" })));
    await shown(client());
    await open(CHANGE);
    await userEvent.fill(field(LABEL), NEW);
    await userEvent.keyboard("{Enter}");
    await verify("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    expect(me().emailChange).toBeUndefined();
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(code()).toHaveFocus();
    const keys = updateMe.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("mail-not-configured before anything is sent: the dialog says so, and the row asks for no code", async () => {
    const { client, updateMe, getMe } = personServer();
    updateMe.mockImplementationOnce(() => Promise.reject(refusal(422, "mail-not-configured", "Made-up detail.")));
    await shown(client());
    await open(CHANGE);
    await userEvent.fill(field(LABEL), NEW);
    await userEvent.keyboard("{Enter}");
    await verify();
    const text = "Den här installationen kan inte skicka e-post, så e-postadressen går inte att byta. Kontakta den som driver installationen.";
    await expect.element(page.getByRole("alert").filter({ hasText: text })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    expect(atCode()).toBe(false);
    expect(valueIn(LABEL)).toBe(NEW);
    expect(getMe).toHaveBeenCalledTimes(1);
  });

  it("bad-format at /email closes the dialog and shows on the field", async () => {
    const { client, updateMe } = personServer();
    updateMe.mockImplementationOnce(() => Promise.reject(refusal(400, "bad-format", "Made-up detail.", { errors: [{ pointer: "/email", code: "bad-format", detail: "Made-up detail." }] })));
    await shown(client());
    await open(CHANGE);
    await userEvent.fill(field(LABEL), "elin.ny");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await expect.element(field(LABEL)).toHaveFocus();
    await expect.element(field(LABEL)).toHaveAccessibleDescription("Ange en giltig e-postadress. Före @ får den inte ha å, ä eller ö.");
    expect(valueIn(LABEL)).toBe("elin.ny");
  });

  it("an answer that opened no change, as when the address became the person's meanwhile, closes the row and asks for no code", async () => {
    const server = personServer();
    server.updateMe.mockImplementationOnce(() => {
      server.becomes({ ...server.me(), user: { ...server.me().user, email: NEW } });
      return Promise.resolve(profileOf(server.me()));
    });
    await shown(server.client());
    await open(CHANGE);
    await userEvent.fill(field(LABEL), NEW);
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    expect(atCode()).toBe(false);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });
});

describe("the code step", () => {
  it("a waiting change from getMe shows the code step on load, with its address and its end time, and moves no focus", async () => {
    const { client, updateMe } = personServer(SESSION, WAITING);
    await shown(client());
    await expect.element(page.getByText(WAITS(NEW), { exact: true })).toBeVisible();
    await expect.element(code()).toBeVisible();
    await expect.element(verifyCode()).toBeVisible();
    expect(button(CHANGE).elements()).toEqual([]);
    expect(document.activeElement).toBe(document.body);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("the code field is described by what the row says of the code, so a screen reader reads where it went when the focus comes to the field", async () => {
    const { client } = personServer();
    const { shown: app } = await shown(client());
    await sendTo(NEW);
    await expect.element(code()).toHaveAccessibleDescription(SENT(NEW));
    await app.unmount();
    // On load no status says it: the person comes to the field when they like.
    await shown(client());
    await expect.element(code()).toHaveAccessibleDescription(WAITS(NEW));
    expect(page.getByRole("status").elements().map((one) => one.textContent).filter((text) => text !== "")).toEqual([]);
  });

  it("after the right code the code step goes and the new address shows, since the cache drops emailChange, and the notice says so", async () => {
    const { client, confirmPersonalEmail, getMe } = personServer(SESSION, WAITING);
    await shown(client());
    await give(CODE);
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    expect(atCode()).toBe(false);
    await expect.element(notice("Den personliga e-posten är ändrad.")).toBeVisible();
    await expect.element(button(CHANGE)).toHaveFocus();
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(codeSent(confirmPersonalEmail.mock.calls)).toEqual([{ code: CODE }]);
    expect(getMe).toHaveBeenCalledTimes(1);
    // The next change starts from the new address.
    await open(CHANGE);
    expect(valueIn(LABEL)).toBe(NEW);
  });

  it("after the right code the session holds the new address, and no getSession goes", async () => {
    const { client, getSession } = personServer(SESSION, WAITING);
    await shown(client(BESIDE_THE_PROFILE));
    const before = getSession.mock.calls.length;
    await give(CODE);
    await expect.element(notice("Den personliga e-posten är ändrad.")).toBeVisible();
    // The company picker's page says who is signed in, from the session.
    await userEvent.click(page.getByRole("link", { name: "Tillbaka till Välj företag", exact: true }));
    await expect.element(page.getByText(`${SESSION.user.name}, ${NEW}`, { exact: true })).toBeVisible();
    expect(getSession).toHaveBeenCalledTimes(before);
  });

  it("the code cannot be edited while it is checked, so what is then wrong is the code that was sent, and the field takes another after it", async () => {
    const server = personServer(SESSION, WAITING);
    const answer = deferred<Profile>();
    server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
    await shown(server.client());
    await give(WRONG_CODE);
    await expect.element(verifyCode()).toHaveAttribute("aria-busy", "true");
    // The person sees the slip, and corrects it.
    await userEvent.keyboard("{Backspace}5{Enter}");
    expect(valueIn("Verifieringskod")).toBe(WRONG_CODE);
    await expect.element(code()).toHaveFocus();
    answer.reject(refusal(422, "verification-failed", "Made-up detail.", { pointer: "/code" }));
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    expect(valueIn("Verifieringskod")).toBe(WRONG_CODE);
    await userEvent.keyboard("{Backspace}5{Enter}");
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    expect(codeSent(server.confirmPersonalEmail.mock.calls)).toEqual([{ code: WRONG_CODE }, { code: CODE }]);
  });

  it("a wrong code on its field: nothing changes, getMe is read again, and the right code then goes with the same key", async () => {
    const { client, confirmPersonalEmail, getMe, me } = personServer(SESSION, WAITING);
    await shown(client());
    await give(WRONG_CODE);
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    await expect.element(code()).toHaveAttribute("aria-invalid", "true");
    await expect.element(code()).toHaveFocus();
    expect(page.getByRole("alert").elements().map((one) => one.textContent)).toEqual(["Koden stämmer inte."]);
    expect(me().user.email).toBe(OLD);
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await expect.poll(() => document.querySelector("#content [data-slot=refreshing]")).toBeNull();
    // The change waits still, with what was typed.
    expect(valueIn("Verifieringskod")).toBe(WRONG_CODE);
    await give(CODE);
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    const keys = confirmPersonalEmail.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it.each(["", "41730"])("fewer than six digits shows its text on the field and makes no call: %j", async (typed) => {
    const { client, confirmPersonalEmail, getMe } = personServer(SESSION, WAITING);
    await shown(client());
    await userEvent.fill(code(), typed);
    await userEvent.click(verifyCode());
    await expect.element(code()).toHaveFocus();
    await expect.element(code()).toHaveAccessibleDescription("Ange koden med sex siffror.");
    await aWhile();
    expect(confirmPersonalEmail).not.toHaveBeenCalled();
    expect(getMe).toHaveBeenCalledTimes(1);
    // The whole code, pasted with the spaces of the mail, then goes.
    await userEvent.fill(code(), ` ${CODE.slice(0, 3)} ${CODE.slice(3)} `);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
  });

  it("email-taken only after the right code: the new address tells nothing, a wrong code says that it is wrong, and the right one says that the address is taken", async () => {
    const { client, confirmPersonalEmail, me } = personServer();
    await shown(client());
    await sendTo(NEW);
    const taken = "E-postadressen finns redan på ett annat NortFox ID.";
    expect(document.body.textContent).not.toContain(taken);
    await give(WRONG_CODE);
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    expect(document.body.textContent).not.toContain(taken);
    confirmPersonalEmail.mockImplementationOnce(() => Promise.reject(refusal(422, "email-taken", "Made-up detail.")));
    await give(CODE);
    const said = page.getByRole("alert").filter({ hasText: taken });
    await expect.element(said).toBeVisible();
    // It shows as one message, which the focus moves to, and not on the field.
    await expect.poll(() => document.activeElement?.contains(said.element())).toBe(true);
    await expect.element(code()).toHaveAttribute("aria-invalid", "false");
    expect(me().user.email).toBe(OLD);
    await userEvent.click(cancel());
    await expect.poll(() => valueOf(LABEL)).toBe(OLD);
  });

  it("an ended change says so and offers Ändra", async () => {
    const server = personServer(SESSION, WAITING);
    await shown(server.client());
    server.confirmPersonalEmail.mockImplementationOnce(() => {
      server.becomes(changeEnded(server.me(), "over"));
      return Promise.reject(refusal(422, "verification-failed", "Made-up detail.", { pointer: "/code" }));
    });
    await give(WRONG_CODE);
    const said = page.getByRole("alert").filter({ hasText: ENDED });
    await expect.element(said).toBeVisible();
    expect(atCode()).toBe(false);
    expect(row(LABEL)?.querySelector("dd")?.textContent).toBe(`${OLD}${ENDED}`);
    await expect.element(button(CHANGE)).toHaveFocus();
    // The next change takes its place.
    await sendTo(NEW);
    await expect.element(page.getByText(SENT(NEW), { exact: true })).toBeVisible();
    expect(said.elements()).toEqual([]);
    await give(CODE);
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
  });

  it("a change whose time ran out says so too, once getMe is read again", async () => {
    const server = personServer(SESSION, WAITING);
    await shown(server.client());
    server.becomes(changeEnded(server.me(), "over"));
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("alert").filter({ hasText: ENDED })).toBeVisible();
    await expect.element(button(CHANGE)).toBeVisible();
    expect(atCode()).toBe(false);
  });

  it("a change that another tab confirmed closes the code step with the new address, and says nothing of an end", async () => {
    const server = personServer(SESSION, WAITING);
    await shown(server.client());
    server.becomes(changeEnded(server.me(), "confirmed"));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("a change that another tab made in its place shows its own address, with an empty field and a new key", async () => {
    const server = personServer(SESSION, WAITING);
    await shown(server.client());
    await give(WRONG_CODE);
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    const later = "2026-12-30T10:31:00.000Z";
    server.becomes(changed(server.me(), { email: "elin.annan@example.org" }, later));
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByText(WAITS("elin.annan@example.org", later), { exact: true })).toBeVisible();
    expect(valueIn("Verifieringskod")).toBe("");
    await expect.element(code()).toHaveAccessibleDescription(WAITS("elin.annan@example.org", later));
    await expect.element(code()).toHaveAttribute("aria-invalid", "false");
    await give(CODE);
    await expect.poll(() => valueOf(LABEL)).toBe("elin.annan@example.org");
    const keys = server.confirmPersonalEmail.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it.each([
    { to: "the same address", email: NEW },
    { to: "another address", email: "elin.annan@example.org" },
  ])("a wrong code for a change that was begun again elsewhere, to $to, says so on the field of the new change's step, until the next try", async ({ email }) => {
    const later = "2026-12-30T10:31:00.000Z";
    const server = personServer(SESSION, WAITING);
    await shown(server.client());
    // Begun again on a phone, so this page has not read it.
    server.becomes(changed(server.me(), { email }, later));
    await give(WRONG_CODE);
    await expect.element(page.getByText(WAITS(email, later), { exact: true })).toBeVisible();
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    await expect.element(code()).toHaveAttribute("aria-invalid", "true");
    await expect.element(code()).toHaveFocus();
    expect(valueIn("Verifieringskod")).toBe("");
    // A code of fewer digits says that, and the next whole one starts clean.
    await give("41730");
    await expect.element(code()).toHaveAccessibleDescription("Ange koden med sex siffror.");
    const answer = deferred<Profile>();
    server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
    await give(CODE);
    await expect.poll(() => server.confirmPersonalEmail.mock.calls.length).toBe(2);
    await expect.element(code()).toHaveAttribute("aria-invalid", "false");
    await expect.element(code()).toHaveAccessibleDescription(WAITS(email, later));
    answer.resolve(profileOf(changeEnded(server.me(), "confirmed")));
    await expect.poll(() => valueOf(LABEL)).toBe(email);
  });

  describe("the old code of a change that was begun again elsewhere, whose refusal comes once the page has read the new change", () => {
    const later = "2026-12-30T10:31:00.000Z";
    const other = "elin.annan@example.org";
    const wrong = () => refusal(422, "verification-failed", "Made-up detail.", { pointer: "/code" });

    /** Sends a code whose answer waits, and reads the new change meanwhile, as when the tab comes back. Gives what brings the refusal. */
    async function readFirst(server = personServer(SESSION, WAITING)) {
      const answer = deferred<Profile>();
      server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
      await shown(server.client());
      await give(WRONG_CODE);
      await expect.poll(() => server.confirmPersonalEmail.mock.calls.length).toBe(1);
      server.becomes(changed(server.me(), { email: other }, later));
      window.dispatchEvent(new Event("focus"));
      return {
        server,
        refuse: () => {
          answer.reject(wrong());
        },
      };
    }

    it("says that the code was wrong on the field of the new change's step, until the next try", async () => {
      const { server, refuse } = await readFirst();
      await expect.element(page.getByText(WAITS(other, later), { exact: true })).toBeVisible();
      expect(valueIn("Verifieringskod")).toBe("");
      await expect.element(code()).toHaveAttribute("aria-invalid", "false");
      refuse();
      await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
      await expect.element(code()).toHaveAttribute("aria-invalid", "true");
      await expect.element(code()).toHaveFocus();
      await give(CODE);
      await expect.poll(() => valueOf(LABEL)).toBe(other);
      expect(codeSent(server.confirmPersonalEmail.mock.calls)).toEqual([{ code: WRONG_CODE }, { code: CODE }]);
    });

    it.each([
      ["begun to type", "4173", false],
      ["typed and sent", CODE, true],
    ])("says nothing of a code that the person has %s in the new step meanwhile", async (_what, typed, sends) => {
      const { server, refuse } = await readFirst();
      await expect.element(page.getByText(WAITS(other, later), { exact: true })).toBeVisible();
      const answer = deferred<Profile>();
      server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
      await userEvent.fill(code(), typed);
      if (sends) {
        await userEvent.keyboard("{Enter}");
        await expect.poll(() => server.confirmPersonalEmail.mock.calls.length).toBe(2);
      }
      const reads = server.getMe.mock.calls.length;
      refuse();
      // The refusal has been heard: the page has read whether the change waits still.
      await expect.poll(() => server.getMe.mock.calls.length).toBe(reads + 1);
      await aWhile();
      await expect.element(code()).toHaveAttribute("aria-invalid", "false");
      expect(page.getByRole("alert").elements()).toEqual([]);
      expect(valueIn("Verifieringskod")).toBe(typed);
    });

    it("says nothing when the person closed the old step before the refusal came", async () => {
      const server = personServer(SESSION, WAITING);
      const answer = deferred<Profile>();
      server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
      await shown(server.client());
      await give(WRONG_CODE);
      await expect.poll(() => server.confirmPersonalEmail.mock.calls.length).toBe(1);
      await userEvent.click(cancel());
      await expect.poll(() => valueOf(LABEL)).toBe(OLD);
      const reads = server.getMe.mock.calls.length;
      server.becomes(changed(server.me(), { email: other }, later));
      answer.reject(wrong());
      await aWhile();
      expect(server.getMe).toHaveBeenCalledTimes(reads);
      window.dispatchEvent(new Event("focus"));
      await expect.element(page.getByText(WAITS(other, later), { exact: true })).toBeVisible();
      await expect.element(code()).toHaveAttribute("aria-invalid", "false");
    });
  });

  it("the text of such a wrong code stands inside the window with its field, also when a longer address pushes both down", async () => {
    await page.viewport(320, 568);
    const later = "2026-12-30T10:31:00.000Z";
    const long = `elin.${"sten-kilvant-".repeat(4)}ny@example.org`;
    const server = personServer(SESSION, WAITING);
    await shown(server.client());
    server.becomes(changed(server.me(), { email: long }, later));
    await userEvent.fill(code(), WRONG_CODE);
    // The field as low as it can be, with its text under the window.
    window.scrollTo(0, window.scrollY + code().element().getBoundingClientRect().bottom + 4 - window.innerHeight);
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(WAITS(long, later), { exact: true })).toBeInTheDocument();
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    await expect.poll(() => (code().element().closest("form")?.querySelector("[role=alert]")?.getBoundingClientRect().bottom ?? Infinity) <= window.innerHeight).toBe(true);
  });

  it("a wrong code for the change that waits still moves the page once: the read after it leaves a person who has scrolled on where they are", async () => {
    await page.viewport(320, 568);
    const server = personServer(SESSION, WAITING);
    await shown(server.client());
    await userEvent.fill(code(), WRONG_CODE);
    const slow = deferred<undefined>();
    server.getMe.mockImplementationOnce(async () => {
      await slow.promise;
      return server.me();
    });
    const reads = server.getMe.mock.calls.length;
    await userEvent.keyboard("{Enter}");
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    await expect.poll(() => server.getMe.mock.calls.length).toBe(reads + 1);
    await aWhile();
    window.scrollTo(0, 0);
    expect(code().element().getBoundingClientRect().top).toBeGreaterThan(window.innerHeight);
    slow.resolve(undefined);
    await aWhile();
    expect(window.scrollY).toBe(0);
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
  });

  it("a late answer of another row, from before the change of the address, leaves the code step with what is typed in it, and says nothing of an end", async () => {
    const server = personServer();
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
    await sendTo(NEW);
    await userEvent.fill(code(), "4173");
    const typedIn = code().element();
    const alerts: string[] = [];
    const observer = new MutationObserver(() => {
      alerts.push(...page.getByRole("alert").elements().map((one) => one.textContent));
    });
    observer.observe(document.body, { subtree: true, childList: true });
    // The page reads the person again after it, and the server takes its time.
    const slow = deferred<undefined>();
    server.getMe.mockImplementationOnce(async () => {
      await slow.promise;
      return server.me();
    });
    const reads = server.getMe.mock.calls.length;
    late.resolve(saved);
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await expect.poll(() => server.getMe.mock.calls.length).toBe(reads + 1);
    await aWhile();
    expect(valueIn("Verifieringskod")).toBe("4173");
    slow.resolve(undefined);
    await aWhile();
    observer.disconnect();
    expect(alerts).toEqual([]);
    expect(code().element()).toBe(typedIn);
    expect(valueIn("Verifieringskod")).toBe("4173");
    await expect.element(code()).toHaveFocus();
    expect(valueOf("Namn")).toBe("Elina Sten Kilvant");
  });

  it("Avbryt on the code step sends nothing, and Esc neither: the row shows the old address", async () => {
    const { client, updateMe, confirmPersonalEmail, getMe } = personServer(SESSION, WAITING);
    const app = await shown(client());
    await userEvent.fill(code(), CODE);
    await userEvent.click(cancel());
    await expect.poll(() => valueOf(LABEL)).toBe(OLD);
    await expect.element(button(CHANGE)).toHaveFocus();
    expect(page.getByRole("alert").elements()).toEqual([]);
    // It stays closed while the page stands, also when getMe is read again.
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await aWhile();
    expect(valueOf(LABEL)).toBe(OLD);
    await app.shown.unmount();
    // A new visit has it again, and Esc closes it as Avbryt does.
    await shown(client());
    expect(valueIn("Verifieringskod")).toBe("");
    await userEvent.click(code());
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => valueOf(LABEL)).toBe(OLD);
    await expect.element(button(CHANGE)).toHaveFocus();
    await aWhile();
    expect(updateMe).not.toHaveBeenCalled();
    expect(confirmPersonalEmail).not.toHaveBeenCalled();
  });

  it("the end of a change whose code step the person closed says nothing", async () => {
    const server = personServer(SESSION, WAITING);
    await shown(server.client());
    await userEvent.click(cancel());
    server.becomes(changeEnded(server.me(), "over"));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    await aWhile();
    expect(valueOf(LABEL)).toBe(OLD);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("the same address again, after Avbryt, asks for the password and mails a new code", async () => {
    const { client, updateMe, confirmPersonalEmail } = personServer();
    await shown(client());
    await sendTo(NEW);
    await userEvent.click(cancel());
    await expect.poll(() => valueOf(LABEL)).toBe(OLD);
    await sendTo(NEW);
    await expect.element(page.getByText(SENT(NEW), { exact: true })).toBeVisible();
    expect(updateMe).toHaveBeenCalledTimes(2);
    const keys = updateMe.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(keys[1]).not.toBe(keys[0]);
    expect(confirmPersonalEmail).not.toHaveBeenCalled();
  });

  it("the two writes each have their own key", async () => {
    const { client, updateMe, confirmPersonalEmail } = personServer();
    await shown(client());
    await sendTo(NEW);
    await give(CODE);
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    expect(confirmPersonalEmail.mock.calls[0]?.[1].idempotencyKey).not.toBe(updateMe.mock.calls[0]?.[1].idempotencyKey);
  });

  it.each([
    [429, "too-many-attempts", "För många försök. Vänta en stund och försök igen."],
    [503, "server-busy", "Servern är upptagen just nu. Vänta en stund och försök igen."],
  ])("a %i shows its text over the code, and the change waits still", async (status, name, text) => {
    const { client, confirmPersonalEmail, getMe } = personServer(SESSION, WAITING);
    confirmPersonalEmail.mockImplementationOnce(() => Promise.reject(refusal(status, name, "Made-up detail.")));
    await shown(client());
    await give(CODE);
    await expect.element(page.getByRole("alert").filter({ hasText: text })).toHaveAttribute("data-look", "warning");
    await expect.element(code()).toHaveAttribute("aria-invalid", "false");
    expect(getMe).toHaveBeenCalledTimes(1);
    await give(CODE);
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
  });

  it("no answer: Försök igen sends the same key, and a code of fewer digits then shows its text in the failure's place", async () => {
    const { client, confirmPersonalEmail } = personServer(SESSION, WAITING);
    confirmPersonalEmail.mockImplementationOnce(() => Promise.reject(refusal(500, "internal-error", "Made-up detail."))).mockImplementationOnce(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await shown(client());
    await give(CODE);
    const retry = () => button(t("outside.retry"));
    await expect.element(page.getByRole("alert").filter({ hasText: "Ändringen är inte sparad." })).toBeVisible();
    await userEvent.click(retry());
    await expect.poll(() => confirmPersonalEmail.mock.calls.length).toBe(2);
    await expect.element(retry()).not.toHaveAttribute("aria-busy", "true");
    await userEvent.fill(code(), "41");
    await userEvent.click(retry());
    await expect.element(code()).toHaveAccessibleDescription("Ange koden med sex siffror.");
    expect(retry().elements()).toEqual([]);
    await give(CODE);
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    const keys = confirmPersonalEmail.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
  });

  it("a confirmation that got no answer is read again when the person closes the row, since it may be made: the row and the picker's page show the address that the server has", async () => {
    const server = personServer(SESSION, WAITING);
    server.confirmPersonalEmail.mockImplementationOnce(() => {
      server.becomes(changeEnded(server.me(), "confirmed"));
      return Promise.reject(dropped());
    });
    await shown(server.client(BESIDE_THE_PROFILE));
    await give(CODE);
    await expect.element(button(t("outside.retry"))).toBeVisible();
    expect(server.getMe).toHaveBeenCalledTimes(1);
    await userEvent.click(cancel());
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    expect(server.getMe).toHaveBeenCalledTimes(2);
    expect(page.getByRole("alert").elements()).toEqual([]);
    await userEvent.click(page.getByRole("link", { name: "Tillbaka till Välj företag", exact: true }));
    await expect.element(page.getByText(`${SESSION.user.name}, ${NEW}`, { exact: true })).toBeVisible();
  });

  it("a confirmation that got no answer brings the picker's page the server's address too when the person leaves the pages of /me with it", async () => {
    const server = personServer(SESSION, WAITING);
    server.confirmPersonalEmail.mockImplementationOnce(() => {
      server.becomes(changeEnded(server.me(), "confirmed"));
      return Promise.reject(dropped());
    });
    await shown(server.client(BESIDE_THE_PROFILE));
    await give(CODE);
    await expect.element(button(t("outside.retry"))).toBeVisible();
    await userEvent.click(page.getByRole("link", { name: "Tillbaka till Välj företag", exact: true }));
    await expect.element(page.getByText(`${SESSION.user.name}, ${NEW}`, { exact: true })).toBeVisible();
  });

  it("a row closed while its code runs is changed all the same, and the notice says so", async () => {
    const server = personServer(SESSION, WAITING);
    const answer = deferred<Profile>();
    server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
    await shown(server.client());
    await give(CODE);
    await expect.element(verifyCode()).toHaveAttribute("aria-busy", "true");
    await userEvent.click(cancel());
    await expect.poll(() => valueOf(LABEL)).toBe(OLD);
    server.becomes(changeEnded(server.me(), "confirmed"));
    answer.resolve(profileOf(server.me()));
    await expect.element(notice("Den personliga e-posten är ändrad.")).toBeVisible();
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
  });

  /** What a code that runs for long ends with, but for the right one, and what its row then says. */
  const LATE = [
    { how: "is wrong", ends: () => refusal(422, "verification-failed", "Made-up detail.", { pointer: "/code" }), says: "Koden stämmer inte." },
    { how: "gets no answer", ends: () => refusal(500, "internal-error", "Made-up detail."), says: "Servern svarade inte som väntat. Ändringen är inte sparad." },
    { how: "is one too many", ends: () => refusal(429, "too-many-attempts", "Made-up detail."), says: "För många försök. Vänta en stund och försök igen." },
  ];
  /** What the row's messages say, also behind an open dialog. */
  const says = () => [...(row(LABEL)?.querySelectorAll("[role=alert]") ?? [])].map((one) => one.textContent).join();

  it.each(LATE)("the focus stays in the other row where the person has gone while the code runs, when the code $how", async ({ ends, says: words }) => {
    const server = personServer(SESSION, WAITING);
    const answer = deferred<Profile>();
    server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
    await shown(server.client());
    await give(CODE);
    await open("Ändra mobilnummer");
    await userEvent.keyboard("070-174");
    answer.reject(ends());
    await expect.poll(says).toContain(words);
    await aWhile();
    await expect.element(field("Mobilnummer")).toHaveFocus();
    await userEvent.keyboard(" 06 07");
    expect(valueIn("Mobilnummer")).toBe("070-174 06 07");
  });

  it.each(LATE)("the focus stays in the dialog that the person has opened in another row while the code runs, when the code $how", async ({ ends, says: words }) => {
    const server = personServer(SESSION, WAITING);
    const answer = deferred<Profile>();
    server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
    await shown(server.client());
    await give(CODE);
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard(PASSWORD.slice(0, 8));
    answer.reject(ends());
    await expect.poll(says).toContain(words);
    await aWhile();
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard(`${PASSWORD.slice(8)}{Enter}`);
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    expect(server.updateMe.mock.calls.map(([body]) => body.verification)).toEqual([{ password: PASSWORD }]);
    // The code went once, and its step stands with what it says.
    expect(server.confirmPersonalEmail).toHaveBeenCalledTimes(1);
    expect(says()).toContain(words);
  });

  it.each(LATE)("the focus comes to what is wrong when the person has gone to no other control while the code runs, and it $how", async ({ ends, says: words }) => {
    const server = personServer(SESSION, WAITING);
    const answer = deferred<Profile>();
    server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
    await shown(server.client());
    await userEvent.fill(code(), CODE);
    await userEvent.click(verifyCode());
    // A press on the page's text gives the focus to the page's main part.
    document.querySelector<HTMLElement>("#content")?.focus();
    answer.reject(ends());
    await expect.poll(says).toContain(words);
    const at = page.getByRole("alert").filter({ hasText: words }).element();
    await expect.poll(() => document.activeElement === code().element() || (document.activeElement?.firstElementChild === at)).toBe(true);
  });

  it("the focus stays where the person has gone while the code runs", async () => {
    const server = personServer(SESSION, WAITING);
    const answer = deferred<Profile>();
    server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
    await shown(server.client());
    await give(CODE);
    await open("Ändra mobilnummer");
    await userEvent.type(field("Mobilnummer"), "070-174");
    server.becomes(changeEnded(server.me(), "confirmed"));
    answer.resolve(profileOf(server.me()));
    await expect.poll(() => valueOf(LABEL)).toBe(NEW);
    await expect.element(notice("Den personliga e-posten är ändrad.")).toBeVisible();
    await expect.element(field("Mobilnummer")).toHaveFocus();
    expect(valueIn("Mobilnummer")).toBe("070-174");
  });

  it("while the server works on an earlier try, the row says that the change runs", async () => {
    const { client, confirmPersonalEmail } = personServer(SESSION, WAITING);
    confirmPersonalEmail.mockImplementationOnce(() => Promise.reject(refusal(409, "idempotency-key-in-use", "Made-up detail.")));
    await shown(client());
    await give(CODE);
    await expect.element(notice("Ändringen pågår redan. Vänta en stund.")).toBeVisible();
    await expect.poll(() => valueOf(LABEL), { timeout: 5000 }).toBe(NEW);
  });

  it("offline, Verifiera says Kräver anslutning and Enter sends nothing, and Avbryt still closes the row", async () => {
    const { client, confirmPersonalEmail } = personServer(SESSION, WAITING);
    await shown(client());
    goOffline();
    await expect.element(verifyCode()).toHaveAttribute("aria-disabled", "true");
    await expect.element(verifyCode()).toHaveAccessibleDescription("Kräver anslutning");
    await give(CODE);
    await aWhile();
    expect(confirmPersonalEmail).not.toHaveBeenCalled();
    expect(valueIn("Verifieringskod")).toBe(CODE);
    await userEvent.click(cancel());
    await expect.poll(() => valueOf(LABEL)).toBe(OLD);
    goOnline();
  });

  it("a waiting change that shows first while the row stands open leaves what the person types, and shows when the row closes", async () => {
    const server = personServer();
    await shown(server.client());
    await open(CHANGE);
    await userEvent.fill(field(LABEL), "elin.sen@example.org");
    server.becomes(changed(server.me(), { email: NEW }));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    await aWhile();
    expect(valueIn(LABEL)).toBe("elin.sen@example.org");
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText(WAITS(NEW), { exact: true })).toBeVisible();
    await expect.element(code()).toHaveFocus();
  });

  it("shows its words in English to a person whose language is English", async () => {
    const session: Session = { ...SESSION, user: { ...SESSION.user, language: "en" } };
    const server = personServer(session, WAITING);
    await renderApp(server.client(), "/me");
    const time = formatInstant(EXPIRES_AT, browserZone());
    await expect.element(page.getByText(`We have sent a six-digit code to ${NEW}. It works until ${time}. The old address holds until the code is right.`, { exact: true })).toBeVisible();
    server.becomes(changeEnded(server.me(), "over"));
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("alert")).toHaveTextContent("The code no longer works, and the email address is not changed. Choose Change to start again.");
    await userEvent.click(button("Change personal email"));
    await userEvent.fill(field("Personal email"), NEW);
    await userEvent.keyboard("{Enter}");
    await userEvent.fill(field("Password"), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(`We have sent a six-digit code to ${NEW}. It works for 20 minutes. The old address holds until the code is right.`, { exact: true })).toBeVisible();
    await userEvent.fill(page.getByRole("textbox", { name: ME_TEXTS.en.t("recovery.email-code") }), CODE);
    await userEvent.keyboard("{Enter}");
    await expect.element(notice("The personal email is changed.")).toBeVisible();
  });

  it("the password and the code stand nowhere once the change is made (plan 2.17)", async () => {
    const { client } = personServer();
    await renderAppInHistory(client(), "/me");
    await sendTo(NEW);
    await expectNowhere(PASSWORD);
    await give(CODE);
    await expect.element(notice("Den personliga e-posten är ändrad.")).toBeVisible();
    for (const secret of [PASSWORD, CODE]) {
      await expectNowhere(secret);
      // Not the whole document: in its head the test runner writes numbers and ids of its own, which hold any digits.
      expect(document.body.outerHTML).not.toContain(secret);
      expect([...document.querySelectorAll("input")].map((one) => one.value)).not.toContain(secret);
    }
  });

  it.each([
    [320, 16],
    [360, 16],
    [320, 32],
    [768, 32],
    [1280, 16],
  ])("the code step and the end of a change stay in the window with a long address, at %i px with a browser font of %i px", async (width, font) => {
    const long = `${"elin.sten.kilvant.".repeat(3)}ny@ekonomiavdelningen.example.org`;
    await setDefaultFontSize(font);
    await page.viewport(width, 740);
    const server = personServer(SESSION, { emailChange: { email: long, expiresAt: EXPIRES_AT } });
    await shown(server.client());
    await expect.element(code()).toBeVisible();
    const inWindow = () => {
      const card = row(LABEL)?.querySelector("form")?.getBoundingClientRect() ?? { left: 0, right: width };
      for (const one of row(LABEL)?.querySelectorAll("form button, form input") ?? []) {
        const { left, right } = one.getBoundingClientRect();
        expect([left >= card.left, right <= card.right], one.textContent).toEqual([true, true]);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      for (const one of row(LABEL)?.querySelectorAll("button, input, p") ?? []) {
        const { left, right } = one.getBoundingClientRect();
        expect([left >= 0, right <= width], one.textContent).toEqual([true, true]);
      }
    };
    inWindow();
    // The look of a server that failed, with its two buttons.
    server.confirmPersonalEmail.mockImplementationOnce(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.", { errorId: "0f1e2d3c-4b5a-4697-8877-665544332211" })));
    await give(CODE);
    await expect.element(button(t("outside.copy-error-id"))).toBeVisible();
    inWindow();
    server.becomes(changeEnded(server.me(), "over"));
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("alert").filter({ hasText: ENDED })).toBeVisible();
    inWindow();
  });
});
