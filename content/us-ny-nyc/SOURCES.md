# Sources for the us-ny-nyc corpus

Each section in `corpus.json` was checked against the source below on 2026-12-15.
This is legal information, not legal advice.

## Topic choice

- NYCLU, "What to do if you're stopped by the police" (car part): https://www.nyclu.org/resources/know-your-rights/what-do-if-youre-stopped-police
- ACLU, "Know Your Rights: Stopped by police": https://www.aclu.org/know-your-rights/stopped-by-police (the fetched page had no readable car part, so topics come mostly from the NYCLU guide)

## Sections

- `show-license`: https://www.nysenate.gov/legislation/laws/VAT/507 (subd. 2), checked 2026-12-15
- `show-registration`: https://www.nysenate.gov/legislation/laws/VAT/401 (subd. 4), checked 2026-12-15
- `show-insurance`: https://www.nysenate.gov/legislation/laws/VAT/319 (subd. 3), checked 2026-12-15
- `reason-for-stop`: https://www.law.cornell.edu/supremecourt/text/440/648, checked 2026-12-15
- `pretext-stop`: https://www.law.cornell.edu/supremecourt/text/517/806, checked 2026-12-15
- `pretext-stop-ny`: https://www.law.cornell.edu/nyctap/I01_0143.htm, checked 2026-12-15
- `order-driver-out`: https://www.law.cornell.edu/supremecourt/text/434/106, checked 2026-12-15
- `order-passengers-out`: https://www.law.cornell.edu/supct/html/95-1268.ZO.html, checked 2026-12-15
- `passenger-seized`: https://www.law.cornell.edu/supremecourt/text/06-8120, checked 2026-12-15 (page gives no U.S. Reports page; 551 U.S. 249 confirmed from later court citations)
- `right-to-stay-silent`: https://www.law.cornell.edu/supremecourt/text/468/420, checked 2026-12-15
- `stop-length`: https://www.law.cornell.edu/supremecourt/text/13-9972, checked 2026-12-15 (575 U.S. 348 confirmed from later citations)
- `free-to-go`: https://www.law.cornell.edu/supremecourt/text/07-1122, checked 2026-12-15 (555 U.S. 323 confirmed from later citations)
- `frisk`: https://www.law.cornell.edu/supremecourt/text/07-1122, checked 2026-12-15
- `weapon-search-in-car`: https://www.law.cornell.edu/supremecourt/text/463/1032, checked 2026-12-15
- `weapons-question-ny`: https://caselaw.findlaw.com/ny-court-of-appeals/1618463.html, checked 2026-12-15 (the official nycourts.gov copy, https://www.nycourts.gov/Reporter/3dseries/2012/2012_08670.htm, refused the fetch)
- `consent-search`: https://www.law.cornell.edu/supremecourt/text/412/218, checked 2026-12-15
- `consent-search-nyc`: Local Law 56 of 2018, https://legistar.council.nyc.gov/LegislationDetail.aspx?ID=2015555&GUID=652280A4-40A6-44C4-A6AF-8EF4717BD8D6 (enacted text, adds § 14-173), checked 2026-12-15
- `probable-cause-search`: https://www.law.cornell.edu/supremecourt/text/267/132, checked 2026-12-15
- `cannabis-odor`: https://www.nysenate.gov/legislation/laws/PEN/222.05 (subds. 3 and 4), checked 2026-12-15
- `search-after-arrest`: https://www.law.cornell.edu/supremecourt/text/07-542, checked 2026-12-15 (556 U.S. 332 confirmed from the govinfo.gov U.S. Reports record)
- `breath-screening-test`: https://www.nysenate.gov/legislation/laws/VAT/1194 (subd. 1(b)), checked 2026-12-15
- `chemical-test-refusal`: https://www.nysenate.gov/legislation/laws/VAT/1194 (subd. 2), checked 2026-12-15
- `record-police-ny`: https://www.nysenate.gov/legislation/laws/CVR/79-P, checked 2026-12-15
- `record-police-nyc`: Local Law 67 of 2020, https://intro.nyc/local-laws/2020-67 (enacted text, adds § 14-189), checked 2026-12-15
- `officer-id-nyc`: Local Law 54 of 2018, https://legistar.council.nyc.gov/LegislationDetail.aspx?ID=1681129&GUID=F650527A-AA60-49DB-8A02-97E9C4A0CBDE (enacted text, adds § 14-174), checked 2026-12-15
- `dog-sniff-ny`: https://www.law.cornell.edu/nyctap/I10_0101.htm, checked 2026-12-17 (the page is the slip opinion, 2010 NY Slip Op 04828; 15 N.Y.3d 106 confirmed from later court citations). Extends `stop-length` (Rodriguez, which stops a stop from being made longer for a dog): New York also needs founded suspicion for the sniff itself.
- `phone-search`: https://www.law.cornell.edu/supremecourt/text/13-132, checked 2026-12-17 (573 U.S. 373 confirmed from https://supreme.justia.com/cases/federal/us/573/373/). No New York rule on phone searches beyond Riley was found.
- `immigration-status-nyc`: Executive Order 41 of 2003, official scan https://www.nyc.gov/assets/immigrants/downloads/pdf/eo-41.pdf (image only, no text layer); text read from the AILA copy https://www.aila.org/library/nyc-exec-order-prohibits-inquiries-imm-status, checked 2026-12-17. Described in the present tense, with no note of repeal, on https://www.nyc.gov/site/immigrants/about/legal-library.page. The "you can stay silent" part rests on `right-to-stay-silent` (Berkemer).
- `traffic-ticket-nyc`: https://www.nysenate.gov/legislation/laws/VAT/226 and https://dmv.ny.gov/tickets/plead-or-pay-new-york-city-nyc-tvb-traffic-tickets, checked 2026-12-17. No source was found on whether the driver must sign the ticket at the roadside, so the section says nothing about signing.
- `false-citizenship-claim`: https://www.law.cornell.edu/uscode/text/18/911, checked 2026-12-17 (only amendment listed is 1994, to the fine wording)
- `alien-registration-card`: https://www.law.cornell.edu/uscode/text/8/1304 (subsec. (e)), checked 2026-12-17 (no listed amendment changes subsec. (e); it names no one the document must be shown to)

## Notes

- The official NYC Administrative Code site (codelibrary.amlegal.com) refused the fetch. The three NYC sections were checked against the enacted local laws on the NYC Council site instead. Later amendments to these sections may not be shown there.
- Immigration rules in NYC are in flux in 2026: the US sued the City over its sanctuary laws, and Int. 515-2026 (in committee) would repeal Admin. Code §§ 9-131, 9-205, 10-178 and 14-154. `immigration-status-nyc` cites only EO 41. Check it again before each release.
