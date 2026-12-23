// SPDX-License-Identifier: AGPL-3.0-only

import type { Handler } from "../../api/operation.ts";
import { listMyActivityHandler } from "../users/activity.ts";
import { cancelBankIdVerificationHandler, collectBankIdVerificationHandler, startBankIdVerificationHandler } from "../users/bankid-verification.ts";
import { deleteMeHandler } from "../users/delete-me.ts";
import { getMeHandler } from "../users/get-me.ts";
import { linkOidcHandler, startOidcLinkHandler, unlinkOidcHandler } from "../users/oidc-link.ts";
import { addPersonalIdentityNumberHandler, confirmPersonalEmailHandler, updateMeHandler } from "../users/profile.ts";
import { createRecoveryCodeHandler, useRecoveryCodeHandler } from "../users/recovery.ts";
import { cancelBankIdLoginHandler, collectBankIdLoginHandler, confirmBankIdLoginHandler, startBankIdLoginHandler } from "./bankid-login.ts";
import { changePasswordHandler } from "./change-password.ts";
import { completeSetupHandler } from "./complete-setup.ts";
import { getSessionHandler } from "./get-session.ts";
import { loginWithPasswordHandler } from "./login.ts";
import { logoutHandler } from "./logout.ts";
import { completeOidcLoginHandler, startOidcLoginHandler } from "./oidc-login.ts";
import { requestPasswordResetHandler, resetPasswordHandler } from "./password-reset.ts";
import { selectCompanyHandler } from "./select-company.ts";
import { confirmTotpHandler, enrolTotpHandler } from "./totp-enrolment.ts";
import { updateTwoStepHandler } from "./two-step-setting.ts";
import { verifyTotpHandler } from "./verify-totp.ts";

/** The handlers of the browser's sign-in and of the person's own operations: the person, the person's own login data, the recovery code, the password reset, Kontoaktivitet, the deletion of the identity, BankID and OIDC. */
export const authHandlers: readonly Handler[] = [
  completeSetupHandler,
  loginWithPasswordHandler,
  verifyTotpHandler,
  logoutHandler,
  getSessionHandler,
  getMeHandler,
  selectCompanyHandler,
  updateMeHandler,
  confirmPersonalEmailHandler,
  addPersonalIdentityNumberHandler,
  changePasswordHandler,
  enrolTotpHandler,
  confirmTotpHandler,
  updateTwoStepHandler,
  createRecoveryCodeHandler,
  useRecoveryCodeHandler,
  requestPasswordResetHandler,
  resetPasswordHandler,
  listMyActivityHandler,
  deleteMeHandler,
  startBankIdVerificationHandler,
  collectBankIdVerificationHandler,
  cancelBankIdVerificationHandler,
  startBankIdLoginHandler,
  collectBankIdLoginHandler,
  cancelBankIdLoginHandler,
  confirmBankIdLoginHandler,
  startOidcLoginHandler,
  completeOidcLoginHandler,
  startOidcLinkHandler,
  linkOidcHandler,
  unlinkOidcHandler,
];
