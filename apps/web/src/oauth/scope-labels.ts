// SPDX-License-Identifier: AGPL-3.0-only

// The label of each scope on screen (plan D37): packages/i18n's text of the
// scope's name, scope.<name>. The map holds every scope of the client's
// ConsentScope, an MCP client's and a compatible client's, so a scope that
// the contract adds and the map lacks fails the type check. A screen writes
// a label with its translator's text(), since lint takes no key that is
// built at run time. The consent page uses it.

import type { ConsentScope } from "@nortfox/client";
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
  article: message("scope.article"),
  assets: message("scope.assets"),
  customer: message("scope.customer"),
  developerapi: message("scope.developerapi"),
  invoice: message("scope.invoice"),
  offer: message("scope.offer"),
  order: message("scope.order"),
  price: message("scope.price"),
  print: message("scope.print"),
  salary: message("scope.salary"),
  timereporting: message("scope.timereporting"),
  warehouse: message("scope.warehouse"),
  warehousecustomdocument: message("scope.warehousecustomdocument"),
} as const satisfies Record<ConsentScope, Message>;
