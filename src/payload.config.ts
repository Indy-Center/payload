import { postgresAdapter } from '@payloadcms/db-postgres'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import path from 'path'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import sharp from 'sharp'

import { Users } from './collections/Users'
import { Media } from './collections/Media'
import { PrivateMedia } from './collections/PrivateMedia'
import { Courses } from './collections/courseware/Courses'
import { CourseVersions } from './collections/courseware/CourseVersions'
import { LessonPlans } from './collections/courseware/LessonPlans'
import { Frameworks } from './collections/courseware/Frameworks'
import { Competencies } from './collections/courseware/Competencies'
import { Sources } from './collections/courseware/Sources'
import { Credentials } from './collections/courseware/Credentials'
import { Tasks } from './collections/courseware/Tasks'
import { GradingScales } from './collections/courseware/GradingScales'
import { Scenarios } from './collections/courseware/Scenarios'
import { Positions } from './collections/courseware/Positions'
import { AtctrainerScenarios } from './collections/courseware/AtctrainerScenarios'
import { OptionalCourses } from './collections/training/OptionalCourses'
import { PartnerCategories } from './collections/partners/PartnerCategories'
import { Partners } from './collections/partners/Partners'
import { Adars } from './collections/routing/Adars'
import { Adrs } from './collections/routing/Adrs'
import { AircraftClasses } from './collections/routing/AircraftClasses'
import { Airports } from './collections/routing/Airports'
import { Airways } from './collections/routing/Airways'
import { ArrivalProcedures } from './collections/routing/ArrivalProcedures'
import { Cdrs } from './collections/routing/Cdrs'
import { DepartureProcedures } from './collections/routing/DepartureProcedures'
import { Fixes } from './collections/routing/Fixes'
import { NavCriteria } from './collections/routing/NavCriteria'
import { AirportPages } from './collections/airports/AirportPages'
import { Simulators } from './collections/airports/Simulators'
import { BookPages } from './collections/books/BookPages'
import { BookRevisions } from './collections/books/BookRevisions'
import { Books } from './collections/books/Books'
import { AdaptationData } from './globals/AdaptationData'
import { TeacherResources } from './globals/TeacherResources'
import { ADAPTATION_UPLOAD_PATH } from './routing/adaptation/form'
import { adaptationEndpoints } from './routing/adaptation/upload'
import { atctrainerEndpoints } from './atctrainer/endpoints'
import { booksEndpoints } from './books/endpoints'
import { routingEndpoints } from './routing/endpoints'
import { coursewareEndpoints } from './courseware/endpoints'
import { IMPORT_FRAMEWORKS_PATH } from './courseware/import/form'
import { partnersEndpoints } from './partners/endpoints'
import { pilotsEndpoints } from './pilots/endpoints'
import { positionsEndpoints } from './positions/endpoints'
import { jobs } from './positions/jobs'
import { publicEndpoints } from './public/endpoints'
import { trainingEndpoints } from './training/endpoints'
import { migrations } from './migrations'
import { storagePlugins } from './storage'
import { branding } from './branding'
import { leaveGuard } from './leave-guard'
import { nestedArrayRelations } from './nested-arrays'
import { staleSaves } from './stale-save'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
    components: {
      views: {
        // Opened from the Competencies list, for the Training Admin; not in the nav.
        importFrameworks: {
          Component: '/components/admin/ImportFrameworksView#ImportFrameworksView',
          path: IMPORT_FRAMEWORKS_PATH,
          exact: true,
        },
        // Opened from the Routing group's "Adaptation data", for routing editors.
        adaptationUpload: {
          Component: '/components/admin/routing/AdaptationUploadView#AdaptationUploadView',
          path: ADAPTATION_UPLOAD_PATH,
          exact: true,
        },
      },
    },
  },
  collections: [
    Users,
    Media,
    PrivateMedia,
    Frameworks,
    Competencies,
    Sources,
    Credentials,
    Tasks,
    GradingScales,
    Courses,
    CourseVersions,
    LessonPlans,
    Scenarios,
    Positions,
    AtctrainerScenarios,
    OptionalCourses,
    PartnerCategories,
    Partners,
    Airports,
    AirportPages,
    AircraftClasses,
    Adars,
    Cdrs,
    NavCriteria,
    Adrs,
    Fixes,
    Airways,
    DepartureProcedures,
    ArrivalProcedures,
    Simulators,
    Books,
    BookPages,
    BookRevisions,
  ],
  globals: [TeacherResources, AdaptationData],
  endpoints: [
    ...adaptationEndpoints,
    ...atctrainerEndpoints,
    ...booksEndpoints,
    ...coursewareEndpoints,
    ...partnersEndpoints,
    ...pilotsEndpoints,
    ...positionsEndpoints,
    ...publicEndpoints,
    ...routingEndpoints,
    ...trainingEndpoints,
  ],
  jobs,
  editor: lexicalEditor(),
  secret: process.env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: postgresAdapter({
    pool: {
      connectionString: process.env.DATABASE_URL || '',
    },
    // Other systems store these ids (training-tools, Jira), and a counter gives the same number to
    // different records in different databases. A UUID stays with its record wherever it's copied.
    // Version 7 sorts by creation time.
    idType: 'uuidv7',
    // The production image has no Payload CLI to run `payload migrate` with, so the app applies new
    // migrations itself when it first connects. Development ignores these and syncs the schema live.
    prodMigrations: migrations,
    beforeSchemaInit: [nestedArrayRelations],
  }),
  sharp,
  plugins: [...storagePlugins, branding, leaveGuard, staleSaves],
})
