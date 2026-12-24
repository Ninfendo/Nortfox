// SPDX-License-Identifier: AGPL-3.0-only

// People of a spec's own (slice 2d, part 6): the owner invites them through
// the client, and the spec reads the invitation's link from the mail sink
// (stack.ts). A reset ends every session of its person and forgets every
// device, and the other specs share the global setup's people and their
// device cookies, so the specs of the reset and the invitation pages use
// people of their own, at new example.org addresses. Each call that the
// server limits before sign-in waits for its room (pace.ts). Everything is
// made up.

import { randomUUID } from "node:crypto";
import type { Company, Operations } from "@nortfox/client";
import { roomFor } from "./pace.ts";
import { freshCode, remember, world, type Someone } from "./people.ts";
import { DEVICE_COOKIE, Jar, mailedLink } from "./stack.ts";

const key = () => ({ idempotencyKey: randomUUID() });

/** A new made-up address at example.org, its own for each run of a spec. */
export function newAddress(name: string): string {
  return `${name}.${randomUUID().slice(0, 8)}@example.org`;
}

/** The owner's client, signed in through a browser of its own: with the device cookie, or with a TOTP code. */
export async function ownerClient(): Promise<Operations> {
  const { owner } = world();
  const jar = new Jar(owner.device === undefined ? {} : { [DEVICE_COOKIE]: owner.device });
  const client = jar.client();
  await roomFor(1);
  const signIn = await client.loginWithPassword({ identifier: owner.email, password: owner.password });
  if (signIn.challenge !== undefined) {
    await roomFor(1);
    const fresh = await freshCode(owner);
    await client.verifyTotp({ challenge: signIn.challenge, code: fresh.code });
    remember("owner", { totpStepUsed: fresh.step });
  }
  return client;
}

/** Invites a made-up person to the company, as the owner, and gives the link that the invitation's mail holds. */
export async function invite(owner: Operations, company: Company, name: string, email: string): Promise<string> {
  await owner.selectCompany({ companyId: company.id }, key());
  await owner.inviteUser({ name, email }, key());
  return mailedLink(email, "/invitations/");
}

/** The token of a link of the install. */
export function tokenOf(link: string): string {
  return link.slice(link.lastIndexOf("/") + 1);
}

/** Accepts an invitation's link with a new NortFox ID through the client, as a person of the spec's own: the person, with its TOTP secret. */
export async function joinWithNewIdentity(link: string, name: string, email: string, password: string): Promise<Someone> {
  await roomFor(1);
  const accepted = await new Jar().client().acceptInvitation({ token: tokenOf(link), newIdentity: { name, password } });
  const uri = accepted.totpEnrolment?.otpauthUri;
  const secret = uri === undefined ? null : new URL(uri).searchParams.get("secret");
  if (secret === null) {
    throw new Error(`The new NortFox ID of ${email} got no TOTP secret.`);
  }
  return { name, email, password, totpSecret: secret, totpStepUsed: 0 };
}
