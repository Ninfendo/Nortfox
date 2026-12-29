# The BAS chart

NortFox ships none of the BAS chart: not its accounts, not its names, and not the SRU codes that its publisher ties to them. Each install loads the publisher's file itself, once, as a chart template ([README.md](README.md#chart-templates)). No law says which chart a company uses, so an install may as well load another.

**The publisher.** The BAS chart is a standard for account numbers and names in Sweden. BAS-kontogruppen i Stockholm AB publishes it, and offers it on <https://www.bas.se/kontoplaner/>.

**The free files.** The page offers the chart of the year as a PDF and as a spreadsheet, free of charge. The download asks for a sign-up to the publisher's newsletter first. The page states no terms for these files (read on 2026-12-01).

**The machine-readable file.** The publisher also sells the chart as a JSON file. Its terms are of 2026-04-14: <https://www.bas.se/wp-content/uploads/2026/04/Allmanna-Villkor-2026.pdf>. In short, and in our words:

- the buyer may use the chart in its own business, and the maker of an accounting system may build it into its system (2.1, 4.3);
- the right is the buyer's alone, and any other use needs the publisher's written consent (4.4);
- nobody may copy, spread or rework the chart without that right (4.5);
- the publisher's notices stay where they are (6.2).

The terms themselves count, not this summary.

**Why it is not here.** What this repository holds, anyone may copy and change under the AGPL. The publisher has not given that right to its chart. A chart of about 1 300 numbered names is also likely a protected catalogue in Swedish law (upphovsrättslagen 49 §). With the publisher's written consent, for this repository, its forks and every install, a later change may add the chart.

**A file that an install loads** stays under its publisher's terms, not under the AGPL. The person who loads it states the publisher, the version, the address, the day it was fetched and the terms, and the install keeps them with the chart. A company that refers to the chart has it as a part of its systemdokumentation, so a loaded chart is never changed or taken away.

**The VAT codes are not the publisher's.** The list of VAT codes (`vat-codes/`) and the map from an account number to a code (`vat-code-map/`) are no part of the BAS chart. The map copies the established system's own default codes, and names its source.
