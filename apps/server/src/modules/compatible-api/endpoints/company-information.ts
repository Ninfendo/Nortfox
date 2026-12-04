// SPDX-License-Identifier: AGPL-3.0-only

// GET /3/companyinformation (issue #14, The compatible endpoints; plan
// 2.19): the established company read, over getCompany, the operation of
// GET /v1/company, with its scope companyinformation. It answers
// {"CompanyInformation":{...}} with eleven keys in the established order.
// DatabaseNumber is the company's tenant id, a JSON number, and
// OrganizationNumber has its hyphen, as NortFox stores it. A field that the
// company has not filled in is "" for Address, City and VisitCity, and null
// for the other five address fields, as seen for a company with no address
// (check point 14). getCompany's phone and e-mail have no key here.
//
// It takes no query parameter of its own. As the established read does, it
// checks the values of limit, page, offset and lastmodified, uses none, and
// ignores every other name whatever its value (plan D43): limit=abc gets
// 2002585 and lastmodified=abc 2000734, as seen; page=abc and offset=abc get
// 2002585 by the same rule, not seen there.

import { getCompany } from "@nortfox/contract";
import { compatibleRoute } from "../route.ts";

export const companyInformationRoute = compatibleRoute({
  method: "GET",
  path: "/3/companyinformation",
  operation: getCompany,
  query: { names: ["limit", "page", "offset", "lastmodified"], others: "ignore" },
  input: () => ({ query: {}, body: undefined }),
  output: (company) => ({
    CompanyInformation: {
      Address: company.address ?? "",
      City: company.city ?? "",
      CountryCode: company.countryCode ?? null,
      DatabaseNumber: company.databaseNumber,
      CompanyName: company.name,
      OrganizationNumber: company.organizationNumber,
      VisitAddress: company.visitAddress ?? null,
      VisitCity: company.visitCity ?? "",
      VisitCountryCode: company.visitCountryCode ?? null,
      VisitZipCode: company.visitZipCode ?? null,
      ZipCode: company.zipCode ?? null,
    },
  }),
});
