// SPDX-License-Identifier: AGPL-3.0-only

// What each change of the pages of /me sends as its proof (issue #148, The
// verification, item 4: V1's half in the browser). A row here for each row
// of that table: what the person does, what asks for the proof, and the
// whole body of each write, with its verification in the field that its
// operation takes it in. No write goes before the person has given the
// proof. "Språk" asks for nothing. The changes that BankID may verify too
// are here with both proofs. The server is made up, and so are the
// passwords and the codes.

import type { Me, Operations, Session } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { orderId } from "../../../test/bankid.ts";
import { BANKID_SESSION, NEW_NAME, choosesBankId, primary, choice, signs, verificationServer, type VerificationServer } from "../../../test/bankid-verification.ts";
import { NO_METHODS, SESSION } from "../../../test/fake-client.ts";
import type { HeldClock } from "../../../test/held-clock.ts";
import { holdOrderClock } from "../../../test/order-clock.ts";
import { CODE, PASSWORD, button, field, open, password } from "../../../test/personal-rows.ts";
import { renderApp, renderAppInHistory } from "../../../test/render-app.tsx";
import { CALLBACK, LINK_LOCATION, NEW_PASSWORD, PROVIDERS, callbackOf, card, linkOf, securityServer } from "../../../test/security-cards.ts";
import { leaving } from "../../api/navigate.ts";

/** Every write of the table. */
const WRITES = ["updateMe", "confirmPersonalEmail", "addPersonalIdentityNumber", "changePassword", "updateTwoStep", "enrolTotp", "confirmTotp", "createRecoveryCode", "startOidcLink", "linkOidc", "unlinkOidc", "deleteMe"] as const satisfies readonly (keyof Operations)[];

const MOBILE = "070-174 06 07";
const NEW_EMAIL = "elin.ny@example.com";
/** A test value of scripts/fixtures/test-values.txt. */
const PIN = "19900101-2385";

let clock: HeldClock;
let order: VerificationServer;
/** Each write of the test, with its body. */
let sent: (readonly [operation: string, body: unknown])[];

beforeEach(async () => {
  await page.viewport(1280, 800);
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  order = verificationServer();
  sent = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.lang = "sv";
});

/** A made-up client that writes down each write as it goes to the server. */
function writes(session: Session = SESSION, more: Partial<Me> = {}, methods = PROVIDERS): Operations {
  const client = securityServer(session, { oidcLinks: [linkOf("google", "elin.sten@example.com")], ...more }).client({ ...order.operations, getLoginMethods: () => Promise.resolve(methods), deleteMe: () => Promise.resolve() });
  return new Proxy(client, {
    get(target, name) {
      const call: unknown = Reflect.get(target, name);
      if (!(WRITES as readonly unknown[]).includes(name)) {
        return call;
      }
      return (...input: readonly unknown[]) => {
        // An operation with no body has its options first.
        sent.push([String(name), input.length === 1 ? undefined : input[0]]);
        return (call as (...input: readonly unknown[]) => unknown)(...input);
      };
    },
  });
}

/** Shows a page of /me, once what the test needs of it is there. */
async function shows(path: string, name: string, client: Operations = writes()) {
  await renderApp(client, path);
  await expect.element(button(name)).toBeVisible();
}

/** Types the proof in the field, once no write has gone, and sends it with Enter. */
async function proves(at = password(), typed: string = PASSWORD) {
  await expect.element(at).toBeVisible();
  const before = sent.length;
  await userEvent.fill(at, typed);
  expect(sent).toHaveLength(before);
  await userEvent.keyboard("{Enter}");
}

/** Has BankID verify the change of the dialog that is open. */
async function signsWithBankId(name?: string) {
  await choosesBankId();
  await userEvent.click(primary(name));
  await expect.element(choice.code()).toBeVisible();
  expect(sent).toEqual([]);
  signs(order);
  await clock.pass(1000);
}

interface Row {
  readonly change: string;
  /** What the person does, up to the last write, with the proof on the way. */
  readonly makes: () => Promise<void>;
  readonly bodies: typeof sent;
}

const BY_PASSWORD = { verification: { password: PASSWORD } };
const BY_BANKID = { verification: { bankIdOrderId: orderId(1) } };

const ROWS: readonly Row[] = [
  {
    change: "Språk, with none",
    makes: async () => {
      await shows("/me", "Ändra namn");
      await userEvent.click(page.getByRole("combobox", { name: "Språk", exact: true }));
      await userEvent.click(page.getByRole("option", { name: "Engelska", exact: true }));
    },
    bodies: [["updateMe", { language: "en" }]],
  },
  ...([[SESSION, () => proves(), BY_PASSWORD, "the password"], [BANKID_SESSION, signsWithBankId, BY_BANKID, "BankID"]] as const).flatMap(([session, gives, by, proof]): readonly Row[] => [
    {
      change: `Namn, with ${proof}`,
      makes: async () => {
        await shows("/me", "Ändra namn", writes(session));
        await open("Ändra namn");
        await userEvent.fill(field("Förnamn"), NEW_NAME.firstName);
        await userEvent.keyboard("{Enter}");
        await gives();
      },
      bodies: [["updateMe", { ...NEW_NAME, ...by }]],
    },
    {
      change: `Mobilnummer, with ${proof}`,
      makes: async () => {
        await shows("/me", "Ändra mobilnummer", writes(session));
        await open("Ändra mobilnummer");
        await userEvent.fill(field("Mobilnummer"), MOBILE);
        await userEvent.keyboard("{Enter}");
        await gives();
      },
      bodies: [["updateMe", { mobile: MOBILE, ...by }]],
    },
    {
      change: `Mobilnummer that goes, with ${proof}`,
      makes: async () => {
        await shows("/me", "Ändra mobilnummer", writes(session, { mobile: MOBILE }));
        await open("Ändra mobilnummer");
        await userEvent.click(button("Ta bort mobilnummer"));
        await gives();
      },
      bodies: [["updateMe", { mobile: null, ...by }]],
    },
    {
      change: `Koppla bort, with ${proof}`,
      makes: async () => {
        await shows("/me/security", "Koppla bort Google", writes(session));
        await userEvent.click(button("Koppla bort Google"));
        await gives();
      },
      bodies: [["unlinkOidc", { provider: "google", ...by }]],
    },
    {
      change: `Radera NortFox ID, with ${proof}`,
      makes: async () => {
        await shows("/me/privacy", "Radera NortFox ID", writes(session));
        await userEvent.click(button("Radera NortFox ID"));
        await gives("Radera NortFox ID");
      },
      bodies: [["deleteMe", { confirmation: true, ...by }]],
    },
  ]),
  {
    change: "Personlig e-post, with the password and then the code",
    makes: async () => {
      await shows("/me", "Ändra personlig e-post");
      await open("Ändra personlig e-post");
      await userEvent.fill(field("Personlig e-post"), NEW_EMAIL);
      await userEvent.keyboard("{Enter}");
      await proves();
      await proves(field("Verifieringskod"), CODE);
    },
    bodies: [
      ["updateMe", { email: NEW_EMAIL, ...BY_PASSWORD }],
      ["confirmPersonalEmail", { code: CODE }],
    ],
  },
  {
    change: "Lägg till personnummer, with the password beside the number",
    makes: async () => {
      await shows("/me", "Lägg till personnummer", writes(SESSION, {}, { ...NO_METHODS, bankId: true }));
      await userEvent.click(button("Lägg till personnummer"));
      await userEvent.fill(field("Personnummer"), PIN);
      await proves();
    },
    bodies: [["addPersonalIdentityNumber", { personalIdentityNumber: PIN, password: PASSWORD }]],
  },
  {
    change: "Byt lösenord, with the current password on the form",
    makes: async () => {
      await shows("/me/security", "Byt lösenord");
      await userEvent.fill(field("Nytt lösenord"), NEW_PASSWORD);
      await proves(field("Nuvarande lösenord"));
    },
    bodies: [["changePassword", { oldPassword: PASSWORD, newPassword: NEW_PASSWORD }]],
  },
  {
    change: "Tvåstegsverifiering, with the password",
    makes: async () => {
      await shows("/me/security", "Byt autentiseringsapp");
      await userEvent.click(page.getByRole("radio", { name: "Vid varje inloggning", exact: true }));
      await userEvent.click(card("Tvåstegsverifiering").getByRole("button", { name: "Spara", exact: true }));
      await proves();
    },
    bodies: [["updateTwoStep", { twoStep: "every_login", ...BY_PASSWORD }]],
  },
  {
    change: "Byt autentiseringsapp, with the password and then a code of the new app",
    makes: async () => {
      await shows("/me/security", "Byt autentiseringsapp");
      await userEvent.click(button("Byt autentiseringsapp"));
      await proves();
      await proves(card("Autentiseringsapp").getByRole("textbox"), CODE);
    },
    bodies: [
      ["enrolTotp", BY_PASSWORD],
      ["confirmTotp", { code: CODE }],
    ],
  },
  {
    change: "Skapa en ny återställningskod, with the password",
    makes: async () => {
      await shows("/me/security", "Skapa en ny återställningskod");
      await userEvent.click(button("Skapa en ny återställningskod"));
      await proves();
    },
    bodies: [["createRecoveryCode", BY_PASSWORD]],
  },
  {
    change: "Koppla, with nothing before the provider",
    makes: async () => {
      const { to } = leaving;
      const went = vi.fn();
      leaving.to = went;
      onTestFinished(() => {
        leaving.to = to;
      });
      await shows("/me/security", "Koppla Microsoft");
      await userEvent.click(button("Koppla Microsoft"));
      await expect.poll(() => went.mock.calls).toEqual([[LINK_LOCATION]]);
    },
    bodies: [["startOidcLink", { provider: "microsoft" }]],
  },
  {
    change: "Koppla, with the password on the link page",
    makes: async () => {
      await renderAppInHistory(writes(SESSION, { oidcLinks: [] }), callbackOf());
      await proves();
    },
    bodies: [["linkOidc", { provider: "google", code: CALLBACK.code, state: CALLBACK.state, ...BY_PASSWORD }]],
  },
];

describe("each change's body carries its verification in its own field (V1)", () => {
  it.each(ROWS)("$change", async ({ makes, bodies }) => {
    await makes();
    await expect.poll(() => sent).toEqual(bodies);
  });
});
