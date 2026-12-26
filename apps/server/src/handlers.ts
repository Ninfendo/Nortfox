// SPDX-License-Identifier: AGPL-3.0-only

import type { Handler } from "./api/operation.ts";
import { appearanceHandlers } from "./modules/appearance/handlers.ts";
import { authHandlers } from "./modules/auth/handlers.ts";
import { clientHandlers } from "./modules/clients/handlers.ts";
import { getLoginMethodsHandler } from "./modules/auth/login-methods.ts";
import { companyHandlers } from "./modules/companies/handlers.ts";
import { oauthHandlers } from "./modules/oauth/handlers.ts";
import { healthHandler } from "./modules/status/health.ts";
import { getOperatorLinksHandler } from "./modules/status/operator-links.ts";
import { tokenHandlers } from "./modules/tokens/handlers.ts";
import { userHandlers } from "./modules/users/handlers.ts";

/** The handler of every operation in the registry. */
export function serverHandlers(version: string): Handler[] {
  return [healthHandler(version), getOperatorLinksHandler, ...companyHandlers, ...authHandlers, getLoginMethodsHandler, ...userHandlers, ...tokenHandlers, ...clientHandlers, ...oauthHandlers, ...appearanceHandlers];
}
