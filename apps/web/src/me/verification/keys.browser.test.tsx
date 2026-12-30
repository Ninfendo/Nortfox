// SPDX-License-Identifier: AGPL-3.0-only

// The key of each change, from the person's side (issue #148, V4): a retry
// after a wrong password keeps the change's key, a new change takes a new
// one, each write of a change in two steps has its own, and a change that
// is saved ends its key, so the same form's next change is no repeat of it.
// 429 and 503 show their texts with no countdown. The forms here are made
// up, as the pages' own forms use the dialog (verify-dialog.tsx) and the
// hook (use-change.ts), but for Byt lösenord, whose key knows neither of its
// passwords (security/password-card.tsx), for Byt autentiseringsapp and
// Skapa en ny återställningskod, whose writes know nothing but proofs
// (security/authenticator-card.tsx, security/recovery-card.tsx), and for
// Koppla and Koppla bort, which a person may do again for the same provider
// (security/linked-accounts.tsx).
// The client sends the key that it is given as the Idempotency-Key header
// (packages/client/src/client.test.ts).

import type { Operations, Profile } from "@nortfox/client";
import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, fakeClient, refusal } from "../../../test/fake-client.ts";
import { ME_TEXTS } from "../../../test/profile.ts";
import { LINK_LOCATION, PROVIDERS, card, linkOf, securityServer, showSecurity } from "../../../test/security-cards.ts";
import { renderInLanguage } from "../../../test/texts.tsx";
import { leaving } from "../../api/navigate.ts";
import { CodeField, TextField } from "../../shared/fields.tsx";
import { useChange } from "./use-change.ts";
import { VerifyDialog } from "./verify-dialog.tsx";

const { t } = ME_TEXTS.sv;
const PASSWORD = "made-up-password-of-elin";
const DETAIL = "Made-up detail: wait the 37 seconds that Retry-After gives.";

const PROFILE: Profile = { user: SESSION.user, twoStep: "new_device_90_days" };

/** The two writes of a new personal e-mail address, whose every call is kept with its key, and answered from the lists in turn: an error, or else a success. */
function clientOf({ updates = [], confirms = [] }: { readonly updates?: (Error | undefined)[]; readonly confirms?: (Error | undefined)[] } = {}) {
  const calls: { readonly operation: "updateMe" | "confirmPersonalEmail"; readonly input: object; readonly key: string }[] = [];
  const answer = (error: Error | undefined) => (error === undefined ? Promise.resolve(PROFILE) : Promise.reject(error));
  const client = fakeClient({
    updateMe: (input, { idempotencyKey: key }) => {
      calls.push({ operation: "updateMe", input, key });
      return answer(updates.shift());
    },
    confirmPersonalEmail: (input, { idempotencyKey: key }) => {
      calls.push({ operation: "confirmPersonalEmail", input, key });
      return answer(confirms.shift());
    },
  });
  return { calls, client, keys: () => calls.map(({ key }) => key) };
}

/** What the made-up row's text changes: the address, and the name of a person whose last name stays. */
const ADDRESS = (email: string): object => ({ email });
const NAME = (firstName: string): object => ({ firstName, lastName: "Sten Kilvant" });

/** A made-up row: a new address, which the dialog verifies, and then its code in a step of its own; or another change, as `changeOf` makes it of the row's text. */
function Address({ client, changeOf = ADDRESS }: { readonly client: Operations; readonly changeOf?: typeof ADDRESS }) {
  const [email, setEmail] = useState("elin@example.org");
  const [verifies, setVerifies] = useState(false);
  const [waits, setWaits] = useState(false);
  const save = useRef<HTMLButtonElement>(null);
  return (
    <>
      <TextField label={t("me.personal.email")} value={email} onChange={setEmail} />
      <button
        ref={save}
        type="button"
        onClick={() => {
          setVerifies(true);
        }}
      >
        {t("me.personal.settings")}
      </button>
      <VerifyDialog
        session={SESSION}
        open={verifies}
        change={changeOf(email)}
        send={(change, verification, options) => client.updateMe({ ...change, verification }, options)}
        onDone={() => {
          setWaits(true);
        }}
        onClose={() => {
          setVerifies(false);
        }}
        finalFocus={() => save.current}
      />
      {waits && (
        <Code
          client={client}
          onDone={() => {
            setWaits(false);
          }}
        />
      )}
    </>
  );
}

/** The code step: a change of its own. */
function Code({ client, onDone }: { readonly client: Operations; readonly onDone: () => void }) {
  const [code, setCode] = useState("");
  const { run, failure } = useChange((input: { readonly code: string }, options) => client.confirmPersonalEmail(input, options));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void run({ code }).then(({ done }) => {
          if (done) {
            onDone();
          }
        });
      }}
    >
      <CodeField label={t("recovery.email-code")} value={code} onChange={setCode} error={failure === undefined ? undefined : t("recovery.email-code-wrong")} />
    </form>
  );
}

const dialog = () => page.getByRole("dialog", { name: t("me.verify.title"), exact: true });
const password = () => page.getByLabelText(t("login.password"), { exact: true });
const email = () => page.getByLabelText(t("me.personal.email"), { exact: true });
const code = () => page.getByLabelText(t("recovery.email-code"), { exact: true });
const save = () => userEvent.click(page.getByRole("button", { name: t("me.personal.settings"), exact: true }));
const verify = async (typed = PASSWORD) => {
  await userEvent.fill(password(), typed);
  await userEvent.keyboard("{Enter}");
};

const wrongPassword = () => refusal(422, "verification-failed", DETAIL, { pointer: "/verification" });
const wrongCode = () => refusal(422, "verification-failed", DETAIL, { pointer: "/code" });

describe("the key of a change", () => {
  it("a retry after a wrong password keeps the change's key", async () => {
    const { calls, client, keys } = clientOf({ updates: [wrongPassword(), refusal(429, "too-many-attempts", DETAIL)] });
    await renderInLanguage("sv", <Address client={client} />);
    await save();
    await verify("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await verify();
    await expect.element(page.getByRole("alert")).toHaveTextContent("För många försök. Vänta en stund och försök igen.");
    await verify();
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(calls.map(({ input }) => input)).toEqual([
      { email: "elin@example.org", verification: { password: "another-made-up-password" } },
      { email: "elin@example.org", verification: { password: PASSWORD } },
      { email: "elin@example.org", verification: { password: PASSWORD } },
    ]);
    expect(new Set(keys()).size).toBe(1);
  });

  it("a new change takes a new key", async () => {
    const { client, keys } = clientOf({ updates: [wrongPassword()] });
    await renderInLanguage("sv", <Address client={client} />);
    await save();
    await verify();
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await userEvent.fill(email(), "elin.sten@example.org");
    await save();
    await verify();
    await expect.element(code()).toBeVisible();
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it("each write of a two-step change has its own key", async () => {
    const { calls, client, keys } = clientOf({ confirms: [wrongCode()] });
    await renderInLanguage("sv", <Address client={client} />);
    await save();
    await verify();
    // The dialog gives the focus back as it goes, a frame or more after the code step has come: Enter before that would press the button that opened it.
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: t("me.personal.settings"), exact: true })).toHaveFocus();
    await userEvent.fill(code(), "123457");
    await userEvent.keyboard("{Enter}");
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    await userEvent.fill(code(), "123458");
    await userEvent.keyboard("{Enter}");
    await expect.element(code()).not.toBeInTheDocument();
    expect(calls.map(({ operation, input }) => [operation, input])).toEqual([
      ["updateMe", { email: "elin@example.org", verification: { password: PASSWORD } }],
      ["confirmPersonalEmail", { code: "123457" }],
      ["confirmPersonalEmail", { code: "123458" }],
    ]);
    const [update, first, second] = keys();
    expect(first).not.toBe(update);
    // The right code after a wrong one is the same change.
    expect(second).toBe(first);
  });

  it.each([
    ["the name saved twice", NAME],
    ["the same address given twice, which mails a new code", ADDRESS],
  ])("after a success, the same form's next change sends a new Idempotency-Key: %s", async (_, changeOf) => {
    const { calls, client, keys } = clientOf();
    await renderInLanguage("sv", <Address client={client} changeOf={changeOf} />);
    for (const count of [1, 2]) {
      await save();
      await verify();
      await expect.poll(() => calls).toHaveLength(count);
      await expect.element(dialog()).not.toBeInTheDocument();
    }
    // The same change, with the same password: the first key would bring the first answer back, and change nothing.
    expect(calls[1]?.input).toEqual(calls[0]?.input);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it("after a success, Byt lösenord's next change sends a new Idempotency-Key, or the server would say that a second new password is saved, and keep the first", async () => {
    const { client, changePassword } = securityServer();
    await showSecurity(client());
    const passwords = [PASSWORD, "a-made-up-new-password", "another-made-up-password"];
    for (const count of [1, 2]) {
      await userEvent.fill(page.getByLabelText("Nuvarande lösenord", { exact: true }), passwords[count - 1] ?? "");
      await userEvent.fill(page.getByLabelText("Nytt lösenord", { exact: true }), passwords[count] ?? "");
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => changePassword.mock.calls).toHaveLength(count);
      await expect.element(card("Byt lösenord").getByRole("button", { name: "Byt lösenord", exact: true })).toHaveFocus();
    }
    const [first, second] = changePassword.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey);
    expect(second).not.toBe(first);
  });

  it("after a success, Byt autentiseringsapp's next change sends new Idempotency-Keys for the secret and for its code, or the server would say that a second app is confirmed, and keep the first", async () => {
    const { client, enrolTotp, confirmTotp } = securityServer();
    await showSecurity(client());
    const button = page.getByRole("button", { name: "Byt autentiseringsapp", exact: true });
    for (const count of [1, 2]) {
      await userEvent.click(button);
      await verify();
      await expect.element(card("Autentiseringsapp").getByRole("heading", { level: 4 })).toHaveFocus();
      await userEvent.fill(page.getByLabelText("Kod", { exact: true }), "123458");
      await userEvent.keyboard("{Enter}");
      await expect.element(button).toHaveFocus();
      expect(confirmTotp).toHaveBeenCalledTimes(count);
    }
    const keys = [...enrolTotp.mock.calls, ...confirmTotp.mock.calls].map(([, { idempotencyKey }]) => idempotencyKey);
    expect(new Set(keys).size).toBe(4);
  });

  it("after a success, Skapa en ny återställningskod's next change sends a new Idempotency-Key, or the server would say that its code has been shown", async () => {
    const { client, createRecoveryCode } = securityServer();
    await showSecurity(client());
    const button = page.getByRole("button", { name: "Skapa en ny återställningskod", exact: true });
    const shown = page.getByRole("dialog", { name: "Återställningskod", exact: true });
    for (const count of [1, 2]) {
      await userEvent.click(button);
      await verify();
      await expect.element(shown.getByRole("heading")).toHaveFocus();
      await userEvent.click(shown.getByRole("checkbox"));
      await userEvent.click(shown.getByRole("button", { name: "Fortsätt", exact: true }));
      await expect.element(button).toHaveFocus();
      expect(createRecoveryCode).toHaveBeenCalledTimes(count);
    }
    expect(new Set(createRecoveryCode.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(2);
  });

  it("after a success, Koppla bort's next change of the same provider sends a new Idempotency-Key, or the server would say that the account is unlinked, and keep the link", async () => {
    const linked = [linkOf("google", "elin.sten@example.com")];
    const server = securityServer(SESSION, { oidcLinks: linked });
    await showSecurity(server.client({ getLoginMethods: () => Promise.resolve(PROVIDERS) }));
    const unlink = page.getByRole("button", { name: "Koppla bort Google", exact: true });
    for (const count of [1, 2]) {
      await userEvent.click(unlink);
      await verify();
      await expect.element(page.getByRole("button", { name: "Koppla Google", exact: true })).toHaveFocus();
      expect(server.unlinkOidc).toHaveBeenCalledTimes(count);
      // The person has linked the account again, in another tab.
      server.becomes({ ...server.me(), oidcLinks: linked });
      window.dispatchEvent(new Event("focus"));
      await expect.element(unlink).toBeVisible();
    }
    const [first, second] = server.unlinkOidc.mock.calls;
    expect(second?.[0]).toEqual(first?.[0]);
    expect(second?.[1].idempotencyKey).not.toBe(first?.[1].idempotencyKey);
  });

  it("after a success, Koppla's next start for the same provider sends a new Idempotency-Key, or the server would say that its address has been shown", async () => {
    const went: string[] = [];
    const { to } = leaving;
    leaving.to = (address) => {
      went.push(address);
    };
    try {
      const { client, startOidcLink } = securityServer();
      await showSecurity(client({ getLoginMethods: () => Promise.resolve(PROVIDERS) }));
      for (const count of [1, 2]) {
        await userEvent.click(page.getByRole("button", { name: "Koppla Google", exact: true }));
        await expect.poll(() => went).toHaveLength(count);
        // The person comes back from the provider with the browser's Back, to the page as it was.
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      }
      expect(went).toEqual([LINK_LOCATION, LINK_LOCATION]);
      expect(new Set(startOidcLink.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(2);
    } finally {
      leaving.to = to;
    }
  });
});

describe("a change that must wait", () => {
  it("429 and 503 show their texts with no countdown", async () => {
    const { client } = clientOf({ updates: [refusal(429, "too-many-attempts", DETAIL), refusal(503, "server-busy", DETAIL)] });
    await renderInLanguage("sv", <Address client={client} />);
    await save();
    for (const text of ["För många försök. Vänta en stund och försök igen.", "Servern är upptagen just nu. Vänta en stund och försök igen."]) {
      await verify();
      const said = page.getByRole("alert");
      await expect.element(said).toHaveTextContent(text);
      await expect.element(said).toHaveAttribute("data-look", "warning");
      // It names no time, its own words or the server's, and stands still: the person tries again when they like.
      expect(dialog().element().textContent).not.toMatch(/\d|Retry-After/u);
      await expect.element(page.getByRole("button", { name: t("recovery.verify"), exact: true })).not.toHaveAttribute("aria-disabled");
    }
  });
});
