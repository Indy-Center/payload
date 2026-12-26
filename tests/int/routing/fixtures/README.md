# Adaptation file fixtures

These files follow the layout of ERAM's adaptation files so the upload can be tested. Airport codes, the positions of the real airports (some rounded; S12's is made up) and the example route string in the route-string message are public aeronautical data. Everything else in them (the `ADAR_ID`s and `ADR_ID`s, fixes, crossing lines, comments, releases, class contents, criteria ids and equipment groups) is invented, and none of it comes from real adaptation data, which is not published here. ICAO aircraft types are real names used as examples.

- `accriteria-first.xml`: release `t101a101` of 2027-01-15. Three national classes with types (NATJ, NATK, NATP), and four skipped: `NATALL`, `NATNONE`, a national class with only a carrier filter (NATC), and another facility's class.
- `accriteria-second.xml`: release `t102a102` of 2027-02-12. NATJ's types changed, NATK's the same, NATP left out.
- `accriteria-carriers.xml`: release `t103a103` of 2027-03-12. NATJ, and four classes of another facility: XXLINES (carriers QQA and QQB, QQA twice), XXPROPS (types), XXMIXED (types and carriers) and XXENGINE (an engine filter only). The carrier codes are invented.
- `adar-carriers.xml`: release `t304a304` of 2027-03-12. One route, TSTE, for NATJ and XXLINES.
- `ierrcriteria.xml`: release `t401a401` of 2027-01-15. Three ZID criteria (TST-DEPART with two qualifications joined by `AND`, TST-ARRIVE with one by `OR` and a group owned by ZXX, TST-PLAIN with none), one of another facility, and four groups, one of them sharing its id with a ZID group.
- `accriteria-no-release.xml`: one class (NATL) and no header, so its release is unknown.
- `not-accriteria.xml`: an airports file, refused as an ACCriteria file.
- `airport-first.xml`: release `t201a201` of 2027-01-15. Three ZID airports (KCMH and KIND with ICAO identifiers, I69 with an FAA one), and three of other centres (KORD, KDAY, S12, the last in the southern and eastern hemispheres).
- `airport-second.xml`: release `t202a202` of 2027-02-12. KCMH's latitude moved, I69 the same.
- `adar-first.xml`: release `t301a301` of 2027-01-15. Three routes among the airports and classes above: TSTA (class NATJ, RNAV-DEPARTURE, a comment), TSTB (`NATALL`, POINT-TO-POINT, arrives at KDAY) and TSTC (NATJ and NATK, no comment). The route strings are made up.
- `adar-second.xml`: release `t302a302` of 2027-02-12, after the first. TSTA changed (route string, requirement, comment), TSTB left out, TSTC the same with its classes listed in another order, and TSTD added, leaving from XYZ, which no other fixture has.
- `adr-first.xml`: release `t501a501` of 2027-01-15. Two ADRs with invented ids, fixes, regions, lines and coordinates: MADEUP1 (classes NATJ and NATK, RNAV-DEPARTURE, each kind of transition fix, a line with a route list and one without; the first line names KDAY and class XXONLYLINE, which no record does), and MADEUP2, which is silent (`NATALL`, no lines).
- `adr-second.xml`: release `t502a502` of 2027-02-12, after the first. MADEUP1 the same with its airports and classes listed in another order, MADEUP2 changed (no longer silent, another transition fix, a line), and MADEUP3 added: silent with clearance text, leaving from KORD and from XY9, which no other fixture has.
- `cdrs-first.csv`: invented rows in the layout of the FAA's `codedswap_db.csv`, between real airport codes and made-up ones. Three routes departing ZID are kept (XAAXBBQ1, XAAXBBQ3 with commas inside quotes, XAAXBBQ4 with no departure fix or navigation equipment), and two rows are skipped: another centre's and one with no destination. It ends with a blank line.
- `cdrs-wrong-header.csv`: a CSV with fewer columns, refused as a CDR file.
- `adar-faults.xml`: one record for each way a file is refused: a class the CMS lacks (NATZ), an excluded class, an unknown IERR criteria, an `ADAR_ID` twice, and altitudes and a route string the Routes rules refuse.
