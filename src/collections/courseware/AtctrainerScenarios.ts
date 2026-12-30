import type { CollectionConfig } from 'payload'
import { ATCTRAINER_DIFFICULTIES } from '@/atctrainer/aircraft'

const fromVnas = { readOnly: true }
const hidden = { readOnly: true, hidden: true }

/**
 * ZID's ATCTrainer scenarios, copied from vNAS by the sync (`src/atctrainer/`), every one it lists
 * (courseware decision 0081). What vNAS supplies is shown, never edited: a fix goes to vNAS, where
 * ATCTrainer gets it too. A scenario vNAS drops, or an aircraft gone from one, is marked removed,
 * never deleted, so records that name it still read.
 *
 * Every CMS account reads them; nobody creates, edits or deletes one by hand. The sync writes below
 * access.
 */
export const AtctrainerScenarios: CollectionConfig = {
  slug: 'atctrainer-scenarios',
  labels: { singular: 'ATCTrainer scenario', plural: 'ATCTrainer scenarios' },
  defaultSort: 'name',
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'airportCode', 'studentPosition', 'removed'],
    group: 'Training',
    components: {
      beforeListTable: ['/components/admin/atctrainer/SyncScenariosButton#SyncScenariosButton'],
    },
  },
  access: {
    read: ({ req }) => Boolean(req.user),
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'name', type: 'text', required: true, admin: fromVnas },
    {
      type: 'row',
      fields: [
        // vNAS's code as given; `airport` is the record it names.
        { name: 'airportCode', label: 'Airport', type: 'text', admin: fromVnas },
        {
          name: 'studentPosition',
          label: 'Student position',
          type: 'relationship',
          relationTo: 'positions',
          admin: fromVnas,
        },
        { name: 'minimumRating', label: 'Minimum rating', type: 'text', admin: fromVnas },
      ],
    },
    {
      // The form's read-only table of `aircraft`, which is hidden.
      name: 'aircraftTable',
      type: 'ui',
      admin: {
        disableListColumn: true,
        components: { Field: '/components/admin/atctrainer/ScenarioAircraft#ScenarioAircraft' },
      },
    },
    { name: 'airport', type: 'relationship', relationTo: 'airports', admin: hidden },
    // Kept when Positions has no such position, so a later sync can find it.
    { name: 'studentPositionVnasId', type: 'text', required: true, admin: hidden },
    {
      // vNAS's order, then the removed ones. Read it through `aircraftOf`, which types the json.
      name: 'aircraft',
      type: 'array',
      admin: hidden,
      fields: [
        { name: 'vnasId', type: 'text', required: true },
        { name: 'callsign', type: 'text', required: true },
        { name: 'aircraftType', type: 'text', required: true },
        {
          name: 'difficulty',
          type: 'select',
          required: true,
          options: [...ATCTRAINER_DIFFICULTIES],
        },
        { name: 'start', type: 'json' },
        { name: 'presetCommands', type: 'json' },
        { name: 'flightPlan', type: 'json' },
        { name: 'removed', type: 'checkbox', defaultValue: false },
      ],
    },
    {
      name: 'vnasId',
      label: 'vNAS id',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: { ...fromVnas, position: 'sidebar' },
    },
    {
      name: 'removed',
      type: 'checkbox',
      defaultValue: false,
      index: true,
      admin: {
        ...fromVnas,
        position: 'sidebar',
        description:
          'vNAS no longer lists it. The sync sets this, and clears it if vNAS restores it.',
      },
    },
    // The whole scenario as vNAS gave it: what the sync compares, and the parts nothing reads yet.
    { name: 'raw', type: 'json', admin: hidden },
  ],
}
