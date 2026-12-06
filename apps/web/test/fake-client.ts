// SPDX-License-Identifier: AGPL-3.0-only

// The web app's tests call a made-up client in place of the server: each
// test gives the methods it expects, and any other method fails the test.
// A refusal is the client's own ApiError with made-up problem details. The
// people and companies are made up, with test values only.

import { ApiError, type Company, type LoginMethods, type Operations, type Problem, type Session } from "@nortfox/client";

/** A client whose methods are those given; a call of any other fails the test. */
export function fakeClient(methods: Partial<Operations>): Operations {
  return new Proxy(methods, {
    get(target, name) {
      if (typeof name === "string" && name in target) {
        return target[name as keyof Operations];
      }
      return () => {
        throw new Error(`The test's client has no ${String(name)}.`);
      };
    },
  }) as Operations;
}

/** A refusal of the server, as the client throws it. */
export function refusal(status: number, code: string, detail: string, extra: Partial<Problem> = {}): ApiError {
  return new ApiError(status, `answered ${String(status)} ${code}.`, { type: "about:blank", title: "Made up", status, detail, code, ...extra });
}

/** The 401 of a session that has ended. */
export const SIGNED_OUT = (): ApiError => refusal(401, "authentication-required", "Made-up detail of authentication-required.");

export const COMPANY: Company = { id: "4b1d7e2a-9c3f-4e8a-8b5d-6f0a1c2e3d4f", name: "Testbolaget Lambda AB", organizationNumber: "556000-0167", databaseNumber: 1 };

export const SESSION: Session = {
  user: { id: "6a2c4e8f-1b3d-4f5a-9c7e-0d2b4f6a8c1e", number: 7, name: "Elin Sten Kilvant", email: "elin@example.com", language: "sv" },
  method: "password-email",
};

export const SESSION_IN_COMPANY: Session = { ...SESSION, company: COMPANY };

export const NO_METHODS: LoginMethods = { bankId: false, oidcProviders: [], logos: [] };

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
