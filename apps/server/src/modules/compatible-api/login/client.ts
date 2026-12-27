// SPDX-License-Identifier: AGPL-3.0-only

// How a program proves which client it is, at the token step and at the
// revoke endpoint (plan 2.14, 2.16, D36): HTTP Basic, with its client id and
// its secret (RFC 6749, 2.3.1). One database function finds the client,
// access.compatible_client_by_secret, by the id and the secret's hash, and
// never a deleted one.
//
// A header that is missing, or that names no client in its form, an unknown
// client and a wrong secret all come to nothing here, and so to one answer
// (answers.ts), which never tells what was wrong. Letters and digits are all
// that an id and a secret hold after their prefix, so a program that
// percent-encodes the two first, as RFC 6749 asks, sends the same text as one
// that does not.

import { tokenHash } from "../../../auth/tokens.ts";
import { commit, type Database, type Ending, type LookupQueryable, type Queryable } from "../../../db/database.ts";
import { invalidClient, invalidRequest, tooLarge } from "./answers.ts";
import { formOf, readFormBody, type FormParameters } from "./form.ts";

/** HTTP Basic in Authorization (RFC 7617): the scheme in any letter case, one or more spaces, and base64. */
const BASIC = /^basic +([A-Za-z0-9+/]+={0,2})$/i;

/** A client id and a secret in their forms (auth/client-credentials.ts), with the colon between them. */
const CREDENTIALS = /^(nfg_[A-Za-z0-9]{8}):(nfx_[A-Za-z0-9]{28})$/;

/** What a program sent to prove its client. */
export interface SentCredentials {
  readonly clientId: string;
  readonly secret: string;
}

/** The client id and the secret that a request's Authorization holds, or undefined when it holds none in that form. */
export function sentCredentials(headers: Headers): SentCredentials | undefined {
  const encoded = BASIC.exec(headers.get("authorization") ?? "")?.[1];
  const [, clientId, secret] = CREDENTIALS.exec(Buffer.from(encoded ?? "", "base64").toString("latin1")) ?? [];
  return clientId === undefined || secret === undefined ? undefined : { clientId, secret };
}

/** A client that proved itself: its row's id, and its client id. */
export interface ProvenClient {
  readonly id: string;
  readonly client_id: string;
}

/** The live client that the credentials prove, or undefined. */
async function provenClient(tx: Queryable, sent: SentCredentials): Promise<ProvenClient | undefined> {
  const found = await tx.query<ProvenClient>("SELECT id, client_id FROM access.compatible_client_by_secret($1, $2)", [sent.clientId, tokenHash(sent.secret)]);
  return found.rows[0];
}

/** The work of an endpoint for a client that proved itself, with the form and the headers it sent. */
export type ClientWork = (tx: LookupQueryable, client: ProvenClient, form: FormParameters, headers: Headers) => Promise<Ending<Response>>;

/**
 * Answers a form that a client sent, by `work`, in one lookup transaction on
 * the channel of the compatible API. It reads the body first, up to 1 MiB,
 * then asks for the client, and then reads the form, so a program that did
 * not prove its client learns nothing of what else was wrong (D36). A body
 * past the limit, one that ended early, and a request with no credentials
 * ask the database nothing.
 */
export async function answerClient(database: Database, request: Request, work: ClientWork): Promise<Response> {
  const body = await readFormBody(request);
  if (body.kind !== "read") {
    return body.kind === "cut" ? invalidRequest("cut") : tooLarge();
  }
  const sent = sentCredentials(request.headers);
  if (sent === undefined) {
    return invalidClient();
  }
  return database.lookup("compatible", async (tx) => {
    const client = await provenClient(tx, sent);
    if (client === undefined) {
      return commit(invalidClient());
    }
    const form = formOf(request.headers.get("content-type"), body.bytes);
    return typeof form === "string" ? commit(invalidRequest(form)) : work(tx, client, form, request.headers);
  });
}
