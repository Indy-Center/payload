import type { GlobalConfig } from 'payload'
import { httpsAddress } from '@/courseware/https-link'
import { trainingAdministratorsOnly } from '@/training/access'
import { TEACHER_RESOURCE_ICONS } from '@/training/icons'

/**
 * The links every teacher sees on training-tools' `/teach` (training-app decision 0036). Only the
 * Training Admin and the CMS admin see or edit them; training-tools reads them through `GET
 * /api/training/resources`.
 */
export const TeacherResources: GlobalConfig = {
  slug: 'teacher-resources',
  label: 'Teacher resources',
  admin: { group: 'Training' },
  access: { read: trainingAdministratorsOnly, update: trainingAdministratorsOnly },
  fields: [
    {
      name: 'resources',
      type: 'array',
      admin: {
        components: {
          RowLabel: '/components/admin/TeacherResourceRowLabel#TeacherResourceRowLabel',
        },
      },
      fields: [
        { name: 'title', type: 'text', required: true },
        // Plain text: training-tools draws it as text, never as HTML.
        { name: 'description', type: 'textarea' },
        { name: 'url', label: 'URL', type: 'text', required: true, validate: httpsAddress },
        {
          name: 'newTab',
          label: 'Open in a new tab',
          type: 'checkbox',
          defaultValue: true,
        },
        {
          name: 'icon',
          type: 'select',
          required: true,
          defaultValue: 'link-variant',
          options: [...TEACHER_RESOURCE_ICONS],
        },
      ],
    },
  ],
}
