// SPDX-License-Identifier: AGPL-3.0-only

// The web app's tests call a made-up client in place of the server: each
// test gives the methods it expects. A call of any other method throws, and
// the test fails once it ends (test/setup.ts, #209), so no test passes
// while the page shows the failure of a call that the test did not give. A
// refusal is the client's own ApiError with made-up problem details. The
// people and companies are made up, with test values only.

import { ApiError, type Company, type CompanyChoice, type LoginMethods, type Me, type MyAppearance, type Operations, type OperatorLinks, type Problem, type Session, type SysAdmin, type User } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";

/** The methods that the page called and the test's client lacks, since the last test ended. */
const missingCalls: string[] = [];

/** The methods that the page called and the test's client lacks; the list starts empty again. */
export function takeMissingCalls(): readonly string[] {
  return missingCalls.splice(0);
}

/** A client whose methods are those given. A call of any other throws, and the test fails when it ends (#209). */
export function fakeClient(methods: Partial<Operations>): Operations {
  return new Proxy(methods, {
    get(target, name) {
      if (typeof name === "string" && name in target) {
        return target[name as keyof Operations];
      }
      return () => {
        missingCalls.push(String(name));
        throw new Error(`The test's client has no ${String(name)}.`);
      };
    },
  }) as Operations;
}

/** A refusal of the server, as the client throws it; `retryAfterSeconds` is its Retry-After. */
export function refusal(status: number, code: string, detail: string, extra: Partial<Problem> = {}, retryAfterSeconds?: number): ApiError {
  return new ApiError(status, `answered ${String(status)} ${code}.`, { type: "about:blank", title: "Made up", status, detail, code, ...extra }, retryAfterSeconds);
}

/** The 401 of a session that has ended. */
export const SIGNED_OUT = (): ApiError => refusal(401, "authentication-required", "Made-up detail of authentication-required.");

export const COMPANY: Company = { id: "4b1d7e2a-9c3f-4e8a-8b5d-6f0a1c2e3d4f", name: "Testbolaget Lambda AB", organizationNumber: "556000-0167", databaseNumber: 1 };

/** The person of SESSION with only the whole name, as a person from before the first and the last name (issue #243). */
export const WHOLE_NAME_ONLY: User = { id: "6a2c4e8f-1b3d-4f5a-9c7e-0d2b4f6a8c1e", number: 7, name: "Elin Sten Kilvant", email: "elin@example.com", language: "sv" };

export const SESSION: Session = {
  user: { ...WHOLE_NAME_ONLY, firstName: "Elin", lastName: "Sten Kilvant" },
  method: "password-email",
  idleTimeout: 120,
};

export const SESSION_IN_COMPANY: Session = { ...SESSION, company: COMPANY };

/** Another made-up person, in the same company: a change of person with no change of company. */
export const ANOTHER_IN_COMPANY: Session = {
  user: { id: "3f5b7d9a-2c4e-4a6b-8d0f-1e3a5c7b9d2f", number: 8, name: "Måns Ek Fjällsta", firstName: "Måns", lastName: "Ek Fjällsta", email: "mans@example.com", language: "sv" },
  method: "password-email",
  idleTimeout: 120,
  company: COMPANY,
};

/** A second company of the same person, for a switch. */
export const COMPANY_B: Company = { id: "8d3f5a7c-2e4b-4c6d-9e8f-1a3b5c7d9e0f", name: "Testbolaget My AB", organizationNumber: "599999-0129", databaseNumber: 2 };

export const SESSION_IN_B: Session = { ...SESSION, company: COMPANY_B };

/** A company as a list of companies gives it, with the person's admin level there when the person has one. */
export function choiceOf({ id, name, organizationNumber, databaseNumber }: Company, adminLevel?: SysAdmin): CompanyChoice {
  const company = { id, name, organizationNumber, databaseNumber };
  return adminLevel === undefined ? { company } : { company, adminLevel };
}

/** Made-up companies, each with a name of its own and one of the two test organisation numbers. */
export function madeUpCompanies(count: number, from = 1): Company[] {
  return Array.from({ length: count }, (_, index) => {
    const number = from + index;
    const hex = number.toString(16).padStart(12, "0");
    return {
      id: `0c0ffee0-0000-4000-8000-${hex}`,
      name: `Testbolaget Nummer ${String(number)} AB`,
      organizationNumber: number % 2 === 0 ? "599999-0129" : "556000-0167",
      databaseNumber: 100 + number,
    };
  });
}

/** One page of listCompanies: the given companies, the total and the next page's cursor. */
export function companiesPage(companies: readonly Company[], total = companies.length, nextCursor?: string) {
  const items = companies.map((company) => choiceOf(company));
  return nextCursor === undefined ? { items, total } : { items, total, nextCursor };
}

/** getMe in the session's company, with the given permissions. */
export function meIn(session: Session, permissions: readonly string[]): Me {
  return session.company === undefined
    ? { user: session.user, twoStep: "new_device_90_days", permissions: [] }
    : { user: session.user, twoStep: "new_device_90_days", company: session.company, permissions };
}

export const NO_METHODS: LoginMethods = { bankId: false, oidcProviders: [], logos: [] };

/** getOperatorLinks of an install that has set neither address. */
export const NO_LINKS: OperatorLinks = {};

/** getOperatorLinks of an install that has set both: made-up addresses on another site. */
export const BOTH_LINKS: Required<OperatorLinks> = { privacyNotice: "https://operator.example/integritet", terms: "https://operator.example/villkor" };

/** getMyAppearance of a person who has saved no values: the default, with the one-key shortcuts on, which the frame reads at its start. */
export const MY_APPEARANCE: MyAppearance = { source: "company", values: DEFAULT_APPEARANCE };

/** getMyAppearance of a person who has chosen Läge System, and nothing else: the frame follows the browser's dark setting, as the pages outside it do. */
export const SYSTEM_APPEARANCE: MyAppearance = { source: "own", values: { ...DEFAULT_APPEARANCE, mode: "system" } };

/** A promise and the functions that settle it, for a call that the test answers later. */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}
