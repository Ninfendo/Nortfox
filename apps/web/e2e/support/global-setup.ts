// SPDX-License-Identifier: AGPL-3.0-only

// The suite's people and companies, made once before the specs run, through
// the client and the mail sink (plan 2.18, D40). The owner is the person
// that the compose test set up, with the company it made, Testbolaget Alfa
// AB. It signs in once with a TOTP code, keeps its device cookie for the
// specs, and makes thirteen more companies, so it has fourteen: one of them
// with the organisation number that no other company has. In Alfa it
// invites a member, and in the second company an auditor, with the Revisor
// program. Each accepts its invitation from the link that the mail sink
// holds, with a new NortFox ID, and keeps its TOTP secret. All of it is
// made up, at example.org.

import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import type { Company, Operations } from "@nortfox/client";
import { saveWorld, freshCode, type Someone, type World } from "./people.ts";
import { person } from "./person.ts";
import { DEVICE_COOKIE, Jar, mailedLink, setting } from "./stack.ts";

const key = () => ({ idempotencyKey: randomUUID() });

/** Invites a made-up person to the company the owner's session works in, and accepts the invitation with a new NortFox ID. */
async function invite(owner: Operations, name: string, email: string, password: string): Promise<{ readonly someone: Someone; readonly memberId: string }> {
  const member = await owner.inviteUser({ name, email }, key());
  const link = await mailedLink(email, "/invitations/");
  const token = link.slice(link.lastIndexOf("/") + 1);
  const accepted = await new Jar().client().acceptInvitation({ token, newIdentity: { name, password } });
  const uri = accepted.totpEnrolment?.otpauthUri;
  const secret = uri === undefined ? null : new URL(uri).searchParams.get("secret");
  if (secret === null) {
    throw new Error(`The new NortFox ID of ${email} got no TOTP secret.`);
  }
  return { someone: { name, email, password, totpSecret: secret, totpStepUsed: 0 }, memberId: member.id };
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
  };
  saveWorld(made);
  // login.spec.ts signs the owner in with a code too: it takes a later step.
  writeFileSync(setting("NORTFOX_E2E_PERSON"), JSON.stringify({ ...setUp, totpStepUsed: fresh.step }), { mode: 0o600 });
}
