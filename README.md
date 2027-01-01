# payload

The [Payload](https://payloadcms.com) content management system for Indy Center, run in Docker on the ALEXANDRIA VPS at <https://cms.flyindycenter.com>. Staff edit content in its admin panel; other Indy Center sites read that content over its REST API.

[![Build and Deploy](https://github.com/Indy-Center/payload/actions/workflows/build-and-deploy.yml/badge.svg)](https://github.com/Indy-Center/payload/actions/workflows/build-and-deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

It holds Indy Center's courseware, ZID's positions and ATCTrainer scenarios (copied from vNAS), routing data, what airports tell pilots, books (handbooks, policies and guides), partners, and uploads. indy-library, training-tools, ICT and the community site each read their part with a token of their own; a few lists are public. It signs people in with Payload's own email and password accounts, not yet with identity.

## Documentation

**The reference is [the wiki](https://github.com/Indy-Center/payload/wiki).** This README is a summary. A change to an endpoint or a rule updates its wiki page in the same piece of work.

- **How an app reads the CMS** (tokens, errors, caching, versions): [API overview](https://github.com/Indy-Center/payload/wiki/API-overview).
- **What a read answers, field by field:** [Public](https://github.com/Indy-Center/payload/wiki/API-Public), [Routing](https://github.com/Indy-Center/payload/wiki/API-Routing), [Courseware](https://github.com/Indy-Center/payload/wiki/API-Courseware), [Training](https://github.com/Indy-Center/payload/wiki/API-Training), [Pilots](https://github.com/Indy-Center/payload/wiki/API-Pilots), [Library](https://github.com/Indy-Center/payload/wiki/API-Library), [Community](https://github.com/Indy-Center/payload/wiki/API-Community).
- **What the admin panel's screens call, and the collections' own API:** [Admin endpoints](https://github.com/Indy-Center/payload/wiki/API-Admin), [Collections](https://github.com/Indy-Center/payload/wiki/API-Collections).
- **Who may do what:** [Accounts and roles](https://github.com/Indy-Center/payload/wiki/Accounts-and-roles).
- **The rules each kind of content follows:** [Courseware](https://github.com/Indy-Center/payload/wiki/Courseware), [Positions and ATCTrainer](https://github.com/Indy-Center/payload/wiki/Positions-and-ATCTrainer), [Teacher resources and optional courses](https://github.com/Indy-Center/payload/wiki/Teacher-resources-and-optional-courses), [Routing data](https://github.com/Indy-Center/payload/wiki/Routing-data), [Adaptation upload](https://github.com/Indy-Center/payload/wiki/Adaptation-upload), [Airports](https://github.com/Indy-Center/payload/wiki/Airports), [Books](https://github.com/Indy-Center/payload/wiki/Books), [Partners](https://github.com/Indy-Center/payload/wiki/Partners).
- **How it is built, run, deployed and backed up:** [Architecture](https://github.com/Indy-Center/payload/wiki/Architecture), [Admin panel](https://github.com/Indy-Center/payload/wiki/Admin-panel), [Local development](https://github.com/Indy-Center/payload/wiki/Local-development), [Deployment](https://github.com/Indy-Center/payload/wiki/Deployment), [Data and backups](https://github.com/Indy-Center/payload/wiki/Data-and-backups).

## HTTP surface

Every route, in brief. Each family's wiki page has the request, the statuses and the fields.

**The admin and Payload's own API** ([Collections](https://github.com/Indy-Center/payload/wiki/API-Collections))

- `GET /` — redirects to `/admin`. The CMS has no frontend of its own.
- `GET /admin` — the admin panel. On an empty database it asks whoever opens it to create the first admin account.
- `/api/<collection>` and `/api/globals/<slug>` — Payload's REST API for each collection and Global, for signed-in accounts, by each one's rules.
- `GET /api/users/init`, `POST /api/users/login`, `POST /api/users/logout`, `GET /api/users/me` — whether the first admin exists (the deploy's health check), sign in, sign out, and the signed-in user.
- `GET /api/media/file/<filename>`, `GET /api/private-media/file/<filename>` — an upload. Public uploads are served from <https://media.flyindycenter.com> in production; private ones need a sign-in.
- `POST /api/graphql` — the same data over GraphQL. `GET /api/graphql-playground` is off in production.

**Public reads: no sign-in, no token, cached five minutes** ([Public](https://github.com/Indy-Center/payload/wiki/API-Public)). No readers yet; an app that starts reading one adds itself here.

- `GET /api/public/v1/credentials` — the credentials Indy issues.
- `GET /api/public/v1/positions` — ZID's positions.

**ICT's reads: `Authorization: Bearer <ICT_API_TOKEN>`, never cached** ([Routing](https://github.com/Indy-Center/payload/wiki/API-Routing))

- `GET /api/routing/v1/adars` — ZID's routes (`?departure=`, `?arrival=`), without [what v1 leaves out](#what-the-adaptation-upload-stores).
- `GET /api/routing/v1/aircraft-classes` — the national aircraft classes, and those a served route or ADR names.
- `GET /api/routing/v1/nav-criteria` — what each of ZID's navigation criteria requires.
- `GET /api/routing/v1/adrs` — ZID's adapted departure routes (`?departure=`), without what v1 leaves out.
- `GET /api/routing/v1/cdrs` — the FAA's coded departure routes departing ZID (`?departure=`, `?arrival=`).
- `GET /api/routing/v1/fixes` — fixes and navaids (`?inArea=true`, `?ids=`).
- `GET /api/routing/v1/airways`, `/departure-procedures` — the airways of the contiguous US, and the departure procedures ZID controls.
- `GET /api/routing/v1/arrival-procedures`, `/airports` — every arrival procedure, and every airport that has a position, with its FAA and ICAO identifiers and owning center.
- `GET /api/routing/v1/scenarios`, `/scenarios/<id>` — the ATCTrainer scenarios, and one with its aircraft.
- `GET /api/routing/v2/adars` — every center's routes in ERAM's terms, whatever their shape, and the release of each center's file.
- `GET /api/routing/v2/adrs` — every center's adapted departure routes, in the same way.
- `GET /api/routing/v2/aircraft-classes` — the national aircraft classes, and those a v2 route, ADR or crossing line names, with every filter.
- `GET /api/routing/v2/nav-criteria` — the navigation criteria a v2 route or ADR names, whichever center's.

**The library's and training-tools' reads** ([Courseware](https://github.com/Indy-Center/payload/wiki/API-Courseware), [Training](https://github.com/Indy-Center/payload/wiki/API-Training), [Pilots](https://github.com/Indy-Center/payload/wiki/API-Pilots), [Library](https://github.com/Indy-Center/payload/wiki/API-Library))

- `GET /api/courseware/courses`, `/courses/<code>/current`, `/versions/<id>`, `/catalogue` — the course list, a whole published edition, and the task tree with frameworks, credentials and positions. `LIBRARY_API_TOKEN` or `TRAINING_API_TOKEN`.
- `GET /api/courseware/courses/<code>/draft` — a course's draft edition. `LIBRARY_API_TOKEN` only.
- `GET /api/training/resources`, `/api/training/optional-courses` — the teacher resources and the optional courses. `TRAINING_API_TOKEN`.
- `GET /api/pilots/airports`, `/airports/<faa>`, `/airports/<faa>/pages/<slug>`, `/api/pilots/simulators` — the airports shown to pilots, one of them, one of its pages (`?preview=true` for its draft), and the simulators. `LIBRARY_API_TOKEN`, never cached.
- `GET /api/library/books`, `/books/<slug>`, `/api/library/pages?path=<path>` — the published books, one with its page tree and revisions, and one page (`?preview=true` for the working copy). `LIBRARY_API_TOKEN`, never cached.

**The community site's read** ([Community](https://github.com/Indy-Center/payload/wiki/API-Community))

- `GET /api/community/partners` — the published partners, grouped by category. `COMMUNITY_API_TOKEN`.

**What the admin panel's screens call: a signed-in account with the right role** ([Admin endpoints](https://github.com/Indy-Center/payload/wiki/API-Admin))

- `POST /api/vnas/positions/sync`, `POST /api/vnas/scenarios/sync` — "Sync from vNAS", for the CMS admin.
- `POST /api/courseware/courses/<id>/editions`, `GET /api/courseware/course-versions/<id>/publishing-check`, `POST …/publish`, `POST …/discard` — start, check, publish and discard an edition.
- `POST /api/courseware/course-versions/<id>/modules`, `…/modules/<module id>`, `…/<module id>/move`, `…/<module id>/delete` — add, reword, move and delete a module.
- `POST /api/courseware/lesson-plans/<id>/move`, `…/module`, `…/tasks` — move a lesson plan, change its module, and save its task grid.
- `POST /api/courseware/task-grid`, `POST /api/courseware/tasks/<id>/move`, `GET /api/courseware/tasks/<id>/number`, `GET /api/courseware/task-options`, `GET /api/courseware/position-options` — the Tasks grid's save, a task's move, its number, and the task and position pickers.
- `GET /api/courseware/competency-tree`, `GET /api/courseware/row-labels` — the Competencies list, and the names of collapsed rows.
- `POST /api/courseware/framework-import/check`, `POST /api/courseware/framework-import` — check and import a framework edition, for the Training Admin.
- `POST /api/routing/adaptation-upload/check`, `POST /api/routing/adaptation-upload`, `POST /api/routing/airports/fill-details` — check and upload adaptation files, and fill airports' missing details, for routing editors. Only those who hold ZID, and the CMS admin, send any file but `ADAR.xml` and `ADR.xml`, or fill details; those two are taken from an editor of the center the file's header names.
- `POST /api/library/books/<id>/publish`, `GET /api/library/books/<id>/status` — publish a book, and whether it has been.

No collection may take the slug `public`, `routing`, `pilots` or `library`, or it would take those routes; tests guard each.

## Whose the routing data is

Each ADAR route and ADR belongs to a center (ARTCC), and an account lists the centers it edits for, as **Centers** (`artccs`), set by those who set its roles. [Accounts and roles](https://github.com/Indy-Center/payload/wiki/Accounts-and-roles) has the rest. The CMS admin may do all of this for every center.

- **A center's own.** A routing editor reads, changes and deletes the ADAR routes of their centers, and reads their ADRs; another center's are refused. A route made by hand takes its maker's center, and a maker who has several chooses one. The center can't be changed afterwards.
- **What every center shares.** Every routing editor reads airports, aircraft classes and navigation criteria. Only those who hold ZID make, change and delete aircraft classes, make and delete airports, change an airport's routing fields, fill airports' missing details, and upload the files every center shares: any but `ADAR.xml` and `ADR.xml`.
- **An `ADAR.xml` or `ADR.xml` belongs to the center its header names** (`Local SITE ID`). It is refused when it names none, or one its uploader doesn't hold. It matches, replaces and deletes that center's records alone, so two centers may each have a record with one id.
- **Releases.** The release of `ADAR.xml` and of `ADR.xml` is kept for each center, and the upload screen shows a person their own centers', beside those of the shared data.
- **The last check or upload** is kept for finding where one stopped. One of shared files alone, from someone who may send them, is shown to every routing editor; one with a center's own files, to that center's editors; any other, such as one refused for its center or one with two centers' files, to its sender. The CMS admin is shown them all.

## What the adaptation upload stores

The CMS stores ERAM's records as the files have them; what a record means for a flight is for the app that reads it. [Adaptation upload](https://github.com/Indy-Center/payload/wiki/Adaptation-upload) and [Routing data](https://github.com/Indy-Center/payload/wiki/Routing-data) have the rest.

- **`ACCriteria.xml` and `IERRCriteria.xml`** are loaded whole: every facility's aircraft classes, each with its type, carrier, engine and performance filters, and every facility's navigation criteria. A class is known by its facility and code, a criteria by its facility and id; where a file repeats one, its last record is kept and the others count as skipped. An upload deletes no class. It deletes a criteria the file no longer has, unless a route or an ADR names it.
- **`ADAR.xml` and `ADR.xml`** name classes, included or excluded, and criteria. One the CMS lacks is created with its facility and id alone and **Defined** off, and the report warns; the national file fills it in when it is next uploaded. A crossing line's classes are kept as written: they create nothing, but the report warns of them too. A record may be silent, with a silent route string in place of its route string.
- **A file is refused** when it isn't the file it was sent as, has no records, or has a record that can't be read, such as one with both kinds of route string or neither, or one that names a class or criteria without its facility. `NATNONE`, and `NATALL` excluded, are refused too: neither is a class the CMS can store.
- **The v1 reads serve ZID's routes and ADRs alone**, with the release of ZID's own file. Another center's are stored and not served there, nor is a class, other than a national one, that only they name.
- **The v1 reads also leave out what their shape can't carry**, and the check and the upload report count it, with the reason, for any center's file:
  - a silent ADAR;
  - a route or ADR that excludes a class, or a crossing line that does (the line alone);
  - a class or criteria no uploaded file defines;
  - a class with an engine or performance filter, with both types and carriers, or with neither. A national class with both is served with its types alone;
  - another center's criteria, unless its id is `RNAV-DEPARTURE`, `RNAV-ARRIVAL` or `POINT-TO-POINT`, which v1 serves by id whichever center's it is.

  A route or ADR that names one of those classes or criteria is left out with it. A crossing line is not: its class codes are served as written.

- **The v2 reads leave out only an event route that has ended**, as v1 does. A class or criteria no uploaded file defines is served with `defined` false and nothing in it.
- **A navigation criteria stored before the CMS kept them** has no group facility, surveillance list as written, or advanced navigation capabilities until the next `IERRCriteria.xml` upload. Until then v2 serves its `group` and `icaoSurvList` as null and its `advancedNavCapabilityList` empty.

## Project layout

[Architecture](https://github.com/Indy-Center/payload/wiki/Architecture#project-layout) has the folders one by one.

- `src/payload.config.ts` — the Payload config: collections, Globals, endpoints, jobs, database, storage.
- `src/collections/`, `src/globals/` — one file per collection and Global, grouped by area.
- `src/courseware/`, `src/positions/`, `src/atctrainer/`, `src/training/`, `src/partners/`, `src/routing/`, `src/airports/`, `src/page-collections/`, `src/books/`, `src/pilots/`, `src/public/` — each area's rules, access and reads.
- `src/bearer-token.ts` — the token check every app read shares.
- `src/components/admin/`, `src/app/(payload)/_styles/` — the admin's custom components and styles.
- `src/migrations/` — database migrations. In production the app applies new ones on its first request after a deploy.
- `scripts/` — `seed-check.ts` (made-up data for a local database) and `import-frameworks.ts`.
- `tests/int/` — tests that run against a real database. `tests/backup/round-trip.sh` checks backup and restore; never run it on the VPS.
- `Dockerfile`, `deploy/` — the image, and everything deployed to `/home/deploy/apps/payload/` on the VPS.
- `.github/workflows/` — `ci.yml` and `build-and-deploy.yml`.

**No real content in this repository.** It is public: tests and the seed use made-up content only, and real courseware, rubric wording, import sheets and adaptation files are never committed.

## Local development

Needs Node 22 and Docker. [Local development](https://github.com/Indy-Center/payload/wiki/Local-development) has the rest: local settings, the seed's accounts, and what to do when `migrate:create` stops.

```bash
npm install
cp .env.example .env   # then set PAYLOAD_SECRET to any long random string

# A local database matching the DATABASE_URL in .env.example
docker run --name payload-db -d -p 5432:5432 \
  -e POSTGRES_USER=payload -e POSTGRES_PASSWORD=payload -e POSTGRES_DB=payload \
  postgres:17-alpine

npm run dev                       # http://localhost:3000/admin
npx tsx scripts/seed-check.ts     # optional: made-up data and an account for each role
```

In development Payload changes the database to match the config as you edit it. Production only changes through migrations, so after changing a collection:

```bash
npm run generate:types
npm run payload migrate:create
```

and commit what both write. A collection change without a migration works locally and fails on the VPS.

## Tests

```bash
npm run format:check
npm run lint
npm run typecheck
npm test               # needs the local database
```

## Deployment

`build-and-deploy.yml` runs on every push to `main`, and by hand from **Actions → Build and Deploy → Run workflow**. It runs CI, pushes the image to `ghcr.io/indy-center/payload`, copies `deploy/` to the VPS, writes `.env` from the repository's `ENV_*` secrets and variables (`deploy/.env.example` describes each), runs `docker compose up -d`, and requests `/api/users/init`, which is when new migrations run. [Deployment](https://github.com/Indy-Center/payload/wiki/Deployment) has the settings and the steps before a first deploy; [Data and backups](https://github.com/Indy-Center/payload/wiki/Data-and-backups) has backups and restoring. [Deploying to the VPS](https://tech.flyindycenter.com/patterns/vps-apps/) describes the pipeline.

After the first deploy to a new server, open <https://cms.flyindycenter.com/admin> straight away and create the first admin account. Until someone does, anyone who finds the address can.

## Disclaimer

We are not affiliated with the FAA or any aviation governing body. This software is for flight simulation use on the [VATSIM](https://www.vatsim.net) network.
