import type {
  ArrayFieldValidation,
  CheckboxField,
  CollapsibleField,
  Field,
  RichTextFieldValidation,
  TextareaFieldValidation,
} from 'payload'
import { array, richText } from 'payload/shared'
import {
  BoldFeature,
  HeadingFeature,
  InlineToolbarFeature,
  ItalicFeature,
  lexicalEditor,
  LinkFeature,
  OrderedListFeature,
  ParagraphFeature,
  UnorderedListFeature,
} from '@payloadcms/richtext-lexical'
import { isHttpsLink } from '@/courseware/https-link'
import { hasText } from '@/has-text'
import { CARRIER_PATTERN, normaliseTypes } from '@/routing/aircraft-class'
import { airportsEditorFieldAccess, pilotFieldAccess, uploadFieldAccess } from './access'
import { LINK_MESSAGE, sceneryField } from './scenery'

/** What an airport tells pilots (payload decision 0007), apart from what routing keeps on it. */

const MOST_IMAGES = 12
const MOST_DESCRIPTION = 300

/** Top-level, because the form's sidebar takes only top-level fields. */
export const showToPilotsField: CheckboxField = {
  name: 'showToPilots',
  label: 'Show to pilots',
  type: 'checkbox',
  defaultValue: false,
  access: airportsEditorFieldAccess,
  // Its page's address is built from the FAA identifier.
  validate: (value, { data }) =>
    !value || hasText((data as { faa?: unknown }).faa)
      ? true
      : 'An airport needs an FAA identifier to be shown to pilots.',
  admin: { position: 'sidebar' },
}

/** Prose only: no uploads, tables, blocks or links to records. */
const historyEditor = lexicalEditor({
  features: [
    ParagraphFeature(),
    HeadingFeature({ enabledHeadingSizes: ['h2', 'h3', 'h4'] }),
    BoldFeature(),
    ItalicFeature(),
    UnorderedListFeature(),
    OrderedListFeature(),
    // A typed email address or http:// address stays text, not a link the save would refuse.
    LinkFeature({ enabledCollections: [], disableAutoLinks: true }),
    InlineToolbarFeature(),
  ],
})

type LexicalNode = { type?: string; fields?: { url?: unknown }; children?: LexicalNode[] }

const linksAreHttps = (nodes: LexicalNode[]): boolean =>
  nodes.every(({ type, fields, children }) => {
    if (type === 'link' || type === 'autolink') {
      const url = fields?.url
      if (typeof url !== 'string' || !isHttpsLink(url)) return false
    }
    return linksAreHttps(children ?? [])
  })

/** Checked here, not on the link's own field: Lexical reports only which field is wrong. */
const history: RichTextFieldValidation = (value, options) =>
  linksAreHttps((value as { root?: LexicalNode } | null | undefined)?.root?.children ?? [])
    ? richText(value, options)
    : LINK_MESSAGE

const description: TextareaFieldValidation = (value) =>
  (value?.length ?? 0) <= MOST_DESCRIPTION
    ? true
    : `Keep the description to ${MOST_DESCRIPTION} characters.`

const images: ArrayFieldValidation = (value, options) =>
  Array.isArray(value) && value.length > MOST_IMAGES
    ? `An airport has at most ${MOST_IMAGES} images.`
    : array(value, options)

const parkingFields: Field[] = [
  { name: 'name', type: 'text', required: true },
  {
    name: 'for',
    label: "Who it's for",
    type: 'select',
    hasMany: true,
    required: true,
    options: [
      { label: 'Airline', value: 'airline' },
      { label: 'Cargo', value: 'cargo' },
      { label: 'General aviation', value: 'general-aviation' },
      { label: 'Business and charter', value: 'business' },
      { label: 'Military', value: 'military' },
      { label: 'Helicopter', value: 'helicopter' },
      { label: 'Other', value: 'other' },
    ],
  },
  {
    name: 'rows',
    type: 'array',
    maxRows: 60,
    admin: { description: 'Who parks where, in words.' },
    fields: [
      { name: 'who', type: 'text', required: true, maxLength: 200 },
      { name: 'where', type: 'text', required: true, maxLength: 200 },
      {
        name: 'airlines',
        label: 'ICAO airline codes',
        type: 'text',
        hasMany: true,
        hooks: { beforeValidate: [({ value }) => normaliseTypes(value)] },
        validate: (value: unknown) =>
          ((value ?? []) as string[]).every((code) => CARRIER_PATTERN.test(code))
            ? true
            : 'Airline codes are three letters, such as AAL.',
        admin: { description: 'Optional. Three letters, such as AAL.' },
      },
    ],
  },
  { name: 'notes', type: 'textarea', maxLength: 500 },
  { name: 'image', type: 'upload', relationTo: 'media' },
]

/** The form's "For pilots" part. Every field in it is optional. */
export const forPilots: CollapsibleField = {
  type: 'collapsible',
  label: 'For pilots',
  fields: [
    {
      name: 'editors',
      label: 'Editors (VATSIM CIDs)',
      type: 'text',
      hasMany: true,
      access: airportsEditorFieldAccess,
      validate: (value: unknown) =>
        ((value ?? []) as string[]).every((cid) => /^\d+$/.test(cid))
          ? true
          : 'A CID is digits only.',
      admin: {
        description:
          "These people may edit this airport's pilot information and write drafts of its pages.",
      },
    },
    {
      name: 'facilityKind',
      label: 'Facility kind',
      type: 'select',
      options: [
        { label: 'Airport', value: 'airport' },
        { label: 'Heliport', value: 'heliport' },
        { label: 'Seaplane base', value: 'seaplane-base' },
        { label: 'Balloonport', value: 'balloonport' },
        { label: 'Gliderport', value: 'gliderport' },
        { label: 'Ultralight', value: 'ultralight' },
      ],
      access: uploadFieldAccess,
      admin: { readOnly: true, description: 'From the FAA.' },
    },
    {
      // No default: empty until an upload says.
      name: 'publicUse',
      label: 'Public use',
      type: 'checkbox',
      access: uploadFieldAccess,
      admin: { readOnly: true, description: 'From the FAA.' },
    },
    { name: 'city', type: 'text', access: pilotFieldAccess },
    {
      name: 'description',
      type: 'textarea',
      access: pilotFieldAccess,
      validate: description,
      admin: { description: `At most ${MOST_DESCRIPTION} characters.` },
    },
    {
      name: 'history',
      type: 'richText',
      access: pilotFieldAccess,
      editor: historyEditor,
      validate: history,
    },
    {
      name: 'images',
      type: 'array',
      access: pilotFieldAccess,
      maxRows: MOST_IMAGES,
      validate: images,
      admin: { description: `The first is the main photo. At most ${MOST_IMAGES}.` },
      fields: [
        { name: 'image', type: 'upload', relationTo: 'media', required: true },
        { name: 'caption', type: 'text', maxLength: 200 },
        { name: 'credit', type: 'text', maxLength: 100 },
      ],
    },
    {
      name: 'parking',
      label: 'Parking areas',
      labels: { singular: 'Parking area', plural: 'Parking areas' },
      type: 'array',
      access: pilotFieldAccess,
      maxRows: 10,
      fields: parkingFields,
    },
    sceneryField,
  ],
}
