// SPDX-License-Identifier: AGPL-3.0-only

// The install itself: whether its server is up, and the addresses of its
// operator's privacy notice and terms (issue 245). The operator is whoever
// runs the install, not the NortFox project, and writes both texts. Both
// operations are public: they hold nothing about anyone, and the login page
// and the invitation page read the notice's address before sign-in.

import { z } from "zod";
import { defineOperation } from "../operation.ts";

export const Health = z
  .strictObject({
    status: z.literal("ok").meta({ description: 'Always "ok" when the server answers.' }),
    version: z.string().meta({ description: "The version of the server that answered.", examples: ["0.0.0"] }),
  })
  .meta({ id: "Health", description: "Whether the server is up." });

export type Health = z.infer<typeof Health>;

export const getHealth = defineOperation({
  id: "getHealth",
  method: "get",
  path: "/v1/health",
  tags: ["status"],
  summary: "Check that the server is up",
  description: "Answers as soon as the server runs. It reads no data.",
  output: Health,
  permission: "public",
  tool: "Checks that the NortFox server is up, and gives its version. It reads no data.",
  writes: false,
});

/** The longest address of the operator's, in characters, as the settings take it. */
export const OPERATOR_LINK_MAX = 2000;

/** An address of the operator's: https, in visible ASCII. The server checks the whole address at its start. */
function operatorLink(description: string, example: string): z.ZodOptional<z.ZodString> {
  return z
    .string()
    .max(OPERATOR_LINK_MAX)
    .regex(/^https:\/\/[\x21-\x7e]+$/)
    .meta({ description, examples: [example] })
    .optional();
}

export const OperatorLinks = z
  .strictObject({
    privacyNotice: operatorLink(
      "Integritetsmeddelande: the address of the operator's privacy notice, which tells people how their personal data is handled. Absent when the install has not set it.",
      "https://operator.example/integritet",
    ),
    terms: operatorLink("Avtal och villkor: the address of the operator's terms for using NortFox. Absent when the install has not set it.", "https://operator.example/villkor"),
  })
  .meta({ id: "OperatorLinks", description: "The addresses of the texts that the operator, whoever runs the install, has written for its people." });

export type OperatorLinks = z.infer<typeof OperatorLinks>;

/** The addresses of the operator's privacy notice and terms, which the install sets (issue 245). */
export const getOperatorLinks = defineOperation({
  id: "getOperatorLinks",
  method: "get",
  path: "/v1/operator-links",
  tags: ["status"],
  summary: "Get the operator's links",
  description:
    "Gives the addresses of the privacy notice and the terms of the operator, whoever runs the install, each left out when the install has not set it. " +
    "NortFox holds only the addresses, and never opens them. It reads no data. Anyone may call it, also before sign-in.",
  output: OperatorLinks,
  permission: "public",
  tool: "Gives the addresses of the operator's privacy notice and terms, each only when the install has set it. The operator is whoever runs the install, and writes both texts.",
  writes: false,
});
