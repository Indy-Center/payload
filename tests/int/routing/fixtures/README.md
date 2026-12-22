# Adaptation file fixtures

These files are invented. They follow the layout of ERAM's adaptation files so the upload can be tested, but no release, facility, class list or comment in them comes from real adaptation data, which is not published here. Airport codes and ICAO aircraft types are real names used as examples.

- `accriteria-first.xml`: release `t101a101` of 2027-01-15. Three national classes with types (NATJ, NATK, NATP), and four skipped: `NATALL`, `NATNONE`, a national class with only a carrier filter (NATC), and another facility's class.
- `accriteria-second.xml`: release `t102a102` of 2027-02-12. NATJ's types changed, NATK's the same, NATP left out.
- `accriteria-no-release.xml`: one class (NATL) and no header, so its release is unknown.
- `not-accriteria.xml`: an airports file, refused as an ACCriteria file.
