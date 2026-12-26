// SPDX-License-Identifier: AGPL-3.0-only

// The suite's people and companies, made once before the specs run, through
// the client and the mail sink (plan 2.18, D40). The owner is the person
// that the compose test set up, with the company it made, Testbolaget Alfa
// AB. It signs in once with a TOTP code, keeps its device cookie for the
// specs, and makes thirteen more companies, so it has fourteen: one of them
// with the organisation number that no other company has. In Alfa it
// invites a member, and in the second company an auditor, with the Revisor
// program. Each accepts its invitation from the link that the mail sink
// holds, with a new NortFox ID, and keeps its TOTP secret. A speaker,
// whose language session.spec.ts changes, is a person of its own, so no
// other spec sees the change: invited to Alfa with a new NortFox ID, and to
// the second company, whose invitation it accepts signed in, so it keeps
// its device cookie. A stylist, whose appearance the specs of the theme
// switcher change, is one of its own too, invited to Alfa. All of it is made
// up, at example.org.

import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import type { Company, Operations } from "@nortfox/client";
import { namesOf } from "./names.ts";
import { saveWorld, freshCode, type Someone, type World } from "./people.ts";
import { person } from "./person.ts";
import { DEVICE_COOKIE, Jar, mailedLink, setting } from "./stack.ts";

const key = () => ({ idempotencyKey: randomUUID() });

/** Invites a made-up person to the company the owner's session works in, and accepts the invitation with a new NortFox ID. */
async function invite(owner: Operations, name: string, email: string, password: string): Promise<{ readonly someone: Someone; readonly memberId: string }> {
  const member = await owner.inviteUser({ ...namesOf(name), email }, key());
  const link = await mailedLink(email, "/invitations/");
  const token = link.slice(link.lastIndexOf("/") + 1);
  const accepted = await new Jar().client().acceptInvitation({ token, newIdentity: { ...namesOf(name), password } });
  const uri = accepted.totpEnrolment?.otpauthUri;
  const secret = uri === undefined ? null : new URL(uri).searchParams.get("secret");
  if (secret === null) {
    throw new Error(`The new NortFox ID of ${email} got no TOTP secret.`);
  }
  return { someone: { name, email, password, totpSecret: secret, totpStepUsed: 0 }, memberId: member.id };
}

/** The link of a mail to `address` that is not `old`: a later invitation's, once its mail has come. */
async function laterLink(address: string, old: string): Promise<string> {
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    const link = await mailedLink(address, "/invitations/");
    if (link !== old) {
      return link;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No second invitation to ${address} came to the mail sink within 30 seconds.`);
}

/** Invites a person who has a NortFox ID to the company the owner's session works in, and accepts it signed in, with a TOTP code: the person, with its step and device cookie. */
async function inviteSignedIn(owner: Operations, someone: Someone, oldLink: string): Promise<Someone> {
  await owner.inviteUser({ ...namesOf(someone.name), email: someone.email }, key());
  const link = await laterLink(someone.email, oldLink);
  const jar = new Jar();
  const client = jar.client();
  const started = await client.loginWithPassword({ identifier: someone.email, password: someone.password });
  if (started.challenge === undefined) {
    throw new Error(`The sign-in of ${someone.email} answered ${started.outcome}, not the TOTP step.`);
  }
  const fresh = await freshCode(someone);
  await client.verifyTotp({ challenge: started.challenge, code: fresh.code });
  await client.acceptInvitation({ token: link.slice(link.lastIndexOf("/") + 1) });
  const device = jar.cookies.get(DEVICE_COOKIE);
  await client.logout(key());
  return { ...someone, totpStepUsed: fresh.step, ...(device === undefined ? {} : { device }) };
}

export default async function globalSetup(): Promise<void> {
  const setUp = person();
  const jar = new Jar();
  const owner = jar.client();
  const signIn = await owner.loginWithPassword({ identifier: setUp.email, password: setUp.password });
  if (signIn.outcome !== "totp-required" || signIn.challenge === undefined) {
    throw new Error(`The owner's sign-in answered ${signIn.outcome}, not the TOTP step.`);
  }
  const fresh = await freshCode(setUp);
  await owner.verifyTotp({ challenge: signIn.challenge, code: fresh.code });
  const device = jar.cookies.get(DEVICE_COOKIE);

  const [alfa] = (await owner.listCompanies()).items.map((choice) => choice.company);
  if (alfa === undefined) {
    throw new Error("The owner has no company: the compose test makes Testbolaget Alfa AB.");
  }
  const beta: Company = await owner.createCompany({ name: "Testbolaget Beta AB", organizationNumber: "599999-0129" }, key());
  const others: Company[] = [];
  for (let number = 1; number <= 12; number += 1) {
    others.push(await owner.createCompany({ name: `Testbolaget Nummer ${String(number)} AB`, organizationNumber: "556000-0167" }, key()));
  }

  await owner.selectCompany({ companyId: alfa.id }, key());
  const member = await invite(owner, "Nora Vik", "nora.vik@example.org", "nora-viks-lösenord-i-testet");
  await owner.selectCompany({ companyId: beta.id }, key());
  const auditor = await invite(owner, "Tove Ek", "tove.ek@example.org", "tove-eks-lösenord-i-testet");
  await owner.assignProgram({ memberId: auditor.memberId, program: "auditor", full: true }, key());
  await owner.selectCompany({ companyId: alfa.id }, key());
  const stylist = await invite(owner, "Vera Strand", "vera.strand@example.org", "vera-strands-lösenord-i-testet");
  const speakerInAlfa = await invite(owner, "Ines Holm", "ines.holm@example.org", "ines-holms-lösenord-i-testet");
  await owner.selectCompany({ companyId: beta.id }, key());
  const speaker = await inviteSignedIn(owner, speakerInAlfa.someone, await mailedLink("ines.holm@example.org", "/invitations/"));
  await owner.logout(key());

  const made: World = {
    alfa: { id: alfa.id, name: alfa.name, organizationNumber: alfa.organizationNumber, databaseNumber: alfa.databaseNumber },
    beta,
    others,
    owner: {
      name: "Elsa Lind",
      email: setUp.email,
      password: setUp.password,
      totpSecret: setUp.totpSecret,
      totpStepUsed: fresh.step,
      ...(device === undefined ? {} : { device }),
    },
    member: member.someone,
    auditor: auditor.someone,
    speaker,
    stylist: stylist.someone,
  };
  saveWorld(made);
  // login.spec.ts signs the owner in with a code too: it takes a later step.
  writeFileSync(setting("NORTFOX_E2E_PERSON"), JSON.stringify({ ...setUp, totpStepUsed: fresh.step }), { mode: 0o600 });
}
