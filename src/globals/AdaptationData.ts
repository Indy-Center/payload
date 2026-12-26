import type { Access, Field, GlobalConfig } from 'payload'
import { mayActAs, type RoleHolder } from '@/cms-admin'
import { ROUTING_EDITOR } from '@/routing/access'
import { RELEASE_KEYS } from '@/routing/adaptation/form'

const editorsOnly: Access = ({ req }) => mayActAs(req.user as RoleHolder, ROUTING_EDITOR)

const LABELS: Record<(typeof RELEASE_KEYS)[number], string> = {
  accriteria: 'ACCriteria.xml',
  airport: 'Airport.xml',
  adar: 'ADAR.xml',
  ierrcriteria: 'IERRCriteria.xml',
  adr: 'ADR.xml',
  nasr: 'NASR CSV bundle',
  cdrs: 'codedswap_db.csv',
}

const releaseOf = (key: (typeof RELEASE_KEYS)[number]): Field => ({
  name: key,
  label: LABELS[key],
  type: 'group',
  fields: [
    { name: 'releaseVersion', type: 'text', admin: { description: 'Unknown when empty.' } },
    {
      name: 'releaseDate',
      type: 'text',
      admin: {
        description:
          'As the file states it, year first; for the NASR bundle, the date its cycle takes effect. Unknown when empty.',
      },
    },
    { name: 'uploadedAt', type: 'date', admin: { date: { pickerAppearance: 'dayAndTime' } } },
    { name: 'uploadedBy', type: 'relationship', relationTo: 'users' },
  ],
})

/**
 * The adaptation release each file was last uploaded from, and when and by whom (routing decision
 * 0004). Routing editors read it; only an upload writes it, below access. Its entry in the Routing
 * group opens the upload screen, which shows these values above its form.
 */
export const AdaptationData: GlobalConfig = {
  slug: 'adaptation-data',
  label: 'Adaptation data',
  admin: {
    group: 'Routing',
    components: {
      views: {
        edit: {
          root: {
            Component: '/components/admin/routing/AdaptationUploadView#AdaptationDataRedirect',
          },
        },
      },
    },
  },
  access: { read: editorsOnly, update: () => false },
  fields: RELEASE_KEYS.map(releaseOf),
}
