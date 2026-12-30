import type { CollectionConfig, TextField, TextFieldSingleValidation, Where } from 'payload'
import { airportAccess, routingFieldAccess } from '@/airports/access'
import { pagesFollowFaa, refuseDeleteWithPages } from '@/airports/pages'
import { forPilots, showToPilotsField } from '@/airports/pilot-fields'
import { hasText } from '@/has-text'
import { airportCode } from '@/routing/airport'
import {
  editedSinceUploadField,
  markEdited,
  refuseDeleteWhileUsed,
} from '@/routing/edited-since-upload'

/** The fields an upload fills in; editing one marks the airport (routing decision 0004). */
const UPLOADED_FIELDS = ['icao', 'faa', 'latitude', 'longitude', 'artcc']

const NEEDS_A_CODE = 'Give the airport an ICAO or an FAA identifier.'

/** Stored upper-case and trimmed; an empty one is no identifier, so two airports may both lack it. */
const identifier = (
  name: 'icao' | 'faa' | 'iata',
  extra: Pick<TextField, 'admin'> & { validate?: TextFieldSingleValidation } = {},
): TextField => ({
  name,
  label: name.toUpperCase(),
  type: 'text',
  unique: true,
  index: true,
  access: routingFieldAccess,
  hooks: {
    beforeValidate: [
      ({ value }) => {
        if (typeof value !== 'string') return value
        return value.trim().toUpperCase() || null
      },
    ],
  },
  ...extra,
})

const degrees = (limit: number, message: string) => (value: number | null | undefined) =>
  value == null || (value >= -limit && value <= limit) ? true : message

/**
 * An airport a route starts or ends at (routing decision 0003), edited by hand or filled from an
 * upload. Served to ICT only, by the guarded read `/api/routing/v1/airports` (payload decision
 * 0006): never publicly.
 */
export const Airports: CollectionConfig = {
  slug: 'airports',
  admin: {
    useAsTitle: 'code',
    defaultColumns: ['code', 'name', 'state', 'artcc'],
    listSearchableFields: ['icao', 'faa', 'iata', 'name'],
    group: 'Airports',
  },
  access: airportAccess,
  hooks: {
    beforeChange: [
      ({ data, originalDoc, operation, context }) =>
        markEdited({ data, originalDoc, operation, context, counts: UPLOADED_FIELDS }),
    ],
    beforeDelete: [
      refuseDeleteWhileUsed('airports', airportCode, (id): Where => ({
        or: [{ departures: { equals: id } }, { arrivals: { equals: id } }],
      })),
      refuseDeleteWithPages,
    ],
    afterChange: [pagesFollowFaa],
  },
  fields: [
    // The airport's title in the admin, kept in step with its identifiers on every save.
    {
      name: 'code',
      type: 'text',
      index: true,
      admin: { hidden: true },
      hooks: {
        beforeChange: [
          ({ data, originalDoc }) =>
            airportCode({
              icao: data && 'icao' in data ? data.icao : originalDoc?.icao,
              faa: data && 'faa' in data ? data.faa : originalDoc?.faa,
            }) || null,
        ],
      },
    },
    identifier('icao', {
      validate: (value: string | null | undefined, { siblingData }) =>
        hasText(value) || hasText((siblingData as { faa?: string | null }).faa)
          ? true
          : NEEDS_A_CODE,
      admin: { description: 'Upper-case. An airport needs an ICAO or an FAA identifier.' },
    }),
    identifier('faa', { admin: { description: 'Upper-case.' } }),
    identifier('iata', { admin: { description: 'Upper-case. Optional.' } }),
    { name: 'name', type: 'text', access: routingFieldAccess },
    {
      name: 'state',
      type: 'text',
      access: routingFieldAccess,
      admin: { description: 'Two letters, for US airports.' },
    },
    {
      name: 'latitude',
      type: 'number',
      access: routingFieldAccess,
      validate: degrees(90, 'Latitude is between -90 and 90.'),
      admin: { description: 'Decimal degrees.' },
    },
    {
      name: 'longitude',
      type: 'number',
      access: routingFieldAccess,
      validate: degrees(180, 'Longitude is between -180 and 180.'),
      admin: { description: 'Decimal degrees.' },
    },
    { name: 'artcc', label: 'Owning center', type: 'text', access: routingFieldAccess },
    { name: 'logo', type: 'upload', relationTo: 'media', access: routingFieldAccess },
    { ...editedSinceUploadField, access: routingFieldAccess },
    showToPilotsField,
    forPilots,
  ],
}
