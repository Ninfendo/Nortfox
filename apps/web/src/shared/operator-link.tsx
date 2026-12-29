// SPDX-License-Identifier: AGPL-3.0-only

// The link to an address on another site that whoever runs the install has
// set (issue #245; docs/design/rules.md, section 7): the profile page's two
// sections and the pages before sign-in show it. It opens in a new tab, so
// the page stays with what the person has typed. noopener cuts the new tab
// from this page, and noreferrer keeps this page's address from the other
// site, also with no Caddy before the app: the invitation page's address
// lets a person join. The icon after the words shows that a new tab opens,
// and the link's name says it to a screen reader.
//
// This module and bankid/app-link.tsx are the only ones that give a link an
// address that is not written as it stands (eslint.config.js), but for the
// recovery code's file, which the page makes itself
// (me/security/code-file.tsx). The server gives https alone
// (apps/server/src/modules/status/operator-links.ts), and this module reads
// the address once more, as the browser does: anything else gives no link.

import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { useTexts } from "../app/texts.tsx";
import { parseUrl } from "../url.ts";

export interface OperatorLinkProps {
  /** The address, as getOperatorLinks gives it. */
  readonly address: string;
  /** The link's words. */
  readonly children: ReactNode;
}

/** A link to `address` in a new tab, or nothing when the browser does not read the address as https. */
export function OperatorLink({ address, children }: OperatorLinkProps) {
  const { t } = useTexts();
  const url = parseUrl(address);
  if (url?.protocol !== "https:") {
    return null;
  }
  return (
    <a href={url.href} target="_blank" rel="noopener noreferrer" className="flex w-fit max-w-full items-center gap-1 rounded-sm text-link underline-offset-4 hover:underline">
      <span className="min-w-0 wrap-anywhere">{children}</span>
      <ExternalLink aria-hidden className="size-4 shrink-0" />{" "}
      <span className="sr-only">{t("outside.new-tab")}</span>
    </a>
  );
}
