// SPDX-License-Identifier: AGPL-3.0-only

// The parts of oidc-provider that the test identity provider uses
// (test/identity-provider.ts). The package ships no types of its own, and
// the test needs no more than these, so no package of types is added.

declare module "oidc-provider" {
  import type { IncomingMessage, ServerResponse } from "node:http";

  /** One account as findAccount gives it. */
  export interface Account {
    readonly accountId: string;
    claims(use: string, scope: string): Promise<Record<string, unknown>> | Record<string, unknown>;
  }

  /** One prompt of an interaction policy. */
  export class Prompt {
    constructor(options: { readonly name: string; readonly requestable: boolean });
    readonly name: string;
  }

  export const interactionPolicy: {
    readonly Prompt: typeof Prompt;
    base(): Prompt[];
  };

  /** An interaction, as interactionDetails gives it. */
  export interface InteractionDetails {
    readonly uid: string;
    readonly prompt: { readonly name: string };
    readonly params: Readonly<Record<string, unknown>>;
    readonly grantId?: string;
  }

  /** A grant, which a consent saves. */
  export interface Grant {
    addOIDCScope(scope: string): void;
    save(): Promise<string>;
  }

  /** What the context of a request gives an event's listener. */
  export interface EventContext {
    readonly oidc: { readonly params: Readonly<Record<string, unknown>> };
  }

  export interface Configuration {
    readonly clients: readonly Readonly<Record<string, unknown>>[];
    readonly jwks: { readonly keys: readonly Readonly<Record<string, unknown>>[] };
    readonly cookies: { readonly keys: readonly string[] };
    readonly claims: Readonly<Record<string, readonly string[]>>;
    readonly conformIdTokenClaims: boolean;
    readonly ttl?: Readonly<Record<string, number>>;
    readonly features: Readonly<Record<string, { readonly enabled: boolean }>>;
    readonly responseTypes: readonly string[];
    /** The client authentications that the token endpoint takes, which discovery lists. */
    readonly clientAuthMethods?: readonly string[];
    readonly pkce?: { readonly required: () => boolean };
    readonly interactions: { readonly policy: readonly Prompt[]; readonly url: (ctx: unknown, interaction: { readonly uid: string }) => string };
    readonly discovery?: Readonly<Record<string, unknown>>;
    readonly findAccount: (ctx: unknown, id: string) => Promise<Account | undefined>;
    readonly renderError?: (ctx: { type: string; body: unknown }, out: Readonly<Record<string, unknown>>, error: unknown) => void;
  }

  export default class Provider {
    constructor(issuer: string, configuration: Configuration);
    readonly issuer: string;
    proxy: boolean;
    readonly Grant: new (properties: { readonly accountId: string; readonly clientId: string }) => Grant;
    callback(): (request: IncomingMessage, response: ServerResponse) => void;
    use(
      middleware: (
        ctx: { readonly path: string; body: unknown; readonly method: string; readonly oidc?: { readonly body?: Readonly<Record<string, unknown>> } },
        next: () => Promise<void>,
      ) => Promise<void>,
    ): void;
    on(event: "authorization.success", listener: (ctx: EventContext, out: Record<string, unknown>) => void): void;
    on(event: string, listener: (...args: unknown[]) => void): void;
    interactionDetails(request: IncomingMessage, response: ServerResponse): Promise<InteractionDetails>;
    interactionFinished(request: IncomingMessage, response: ServerResponse, result: Readonly<Record<string, unknown>>, options?: { readonly mergeWithLastSubmission: boolean }): Promise<void>;
  }
}
