import type { Field, GlobalConfig } from 'payload'
import { editorsOnly } from '@/routing/access'
import { RELEASES } from '@/routing/adaptation/form'

const releaseOf = ({ key, name }: (typeof RELEASES)[number]): Field => ({
  name: key,
  label: name,
  type: 'group',
  fields: [
    { name: 'releaseVersion', type: 'text', admin: { description: 'Unknown when empty.' } },
    {
      name: 'releaseDate',
      type: 'text',
      admin: {
        description:
          'As the file states it, year first; for what the NASR bundle supplies, the date its cycle takes effect. Unknown when empty.',
      },
    },
    { name: 'uploadedAt', type: 'date', admin: { date: { pickerAppearance: 'dayAndTime' } } },
    { name: 'uploadedBy', type: 'relationship', relationTo: 'users' },
  ],
})

/**
 * The release each of ERAM's files, and each thing the NASR bundle supplies, was last uploaded
 * from, and when and by whom (routing decision 0004). Routing editors read it; only an upload
 * writes it, below access. Its entry in the Routing group opens the upload screen, which shows
 * these values above its form.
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
  fields: [
    ...RELEASES.map(releaseOf),
    {
      // When a NASR upload first showed airports to pilots; from then on that is the editors' to
      // choose (payload decision 0007).
      name: 'pilotAirportsSwitchedOn',
      type: 'date',
      admin: { hidden: true },
    },
  ],
}
