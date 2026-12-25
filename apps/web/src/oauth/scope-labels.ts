// SPDX-License-Identifier: AGPL-3.0-only

// The label of each scope on screen (plan D37): packages/i18n's text of the
// scope's name, scope.<name>. The map holds every scope of the client's
// Scope, so a scope that the contract adds and the map lacks fails the type
// check. A screen writes a label with its translator's text(), since lint
// takes no key that is built at run time. The consent page uses it, and so
// does slice 2g's Kontoaktivitet (its G14).

import type { Scope } from "@nortfox/client";
import { message, type Message } from "@nortfox/i18n";

export const SCOPE_LABELS = {
  companyinformation: message("scope.companyinformation"),
  profile: message("scope.profile"),
  companies: message("scope.companies"),
  users: message("scope.users"),
  tokens: message("scope.tokens"),
  bookkeeping: message("scope.bookkeeping"),
  settings: message("scope.settings"),
  costcenter: message("scope.costcenter"),
  project: message("scope.project"),
  currency: message("scope.currency"),
  supplier: message("scope.supplier"),
  supplierinvoice: message("scope.supplierinvoice"),
  payment: message("scope.payment"),
  connectfile: message("scope.connectfile"),
  inbox: message("scope.inbox"),
  archive: message("scope.archive"),
  deletevoucher: message("scope.deletevoucher"),
  integrations: message("scope.integrations"),
} as const satisfies Record<Scope, Message>;
