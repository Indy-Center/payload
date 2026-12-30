import type { CollectionConfig } from 'payload'
import { scenarioAccess, staffOnlyField } from '@/courseware/access'
import {
  nameFromPick,
  pickableScenarios,
  requiredPick,
  studentPositionFromPick,
  takeFromPick,
} from '@/courseware/atctrainer-pick'
import { hideRetiredUnlessAsked } from '@/courseware/retired'
import { positionPickerComponents, pickedPosition } from '@/courseware/position-picker'
import { rowLabelComponent } from '@/courseware/row-label-component'

/**
 * A setup a teacher may pick for a lesson plan; it holds no tasks, which are all on the lesson
 * plan (decision 0065). It belongs to one course, and any lesson plan in any version of that
 * course may offer it (decision 0026). It picks an ATCTrainer scenario, which gives it its name,
 * airport and student position (decision 0081); its teacher position is picked from Positions
 * (decision 0060).
 */
export const Scenarios: CollectionConfig = {
  slug: 'scenarios',
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'course', 'studentPosition', 'retired'],
    // Out of the nav: scenarios are worked on from their course page's Scenarios tab, as editions
    // and lesson plans are from Content (0056). The collection's pages still open by link, and its
    // access is unchanged.
    group: false,
    baseFilter: hideRetiredUnlessAsked,
  },
  access: scenarioAccess,
  hooks: { beforeChange: [takeFromPick] },
  fields: [
    {
      name: 'course',
      type: 'relationship',
      relationTo: 'courses',
      required: true,
      index: true,
      admin: {
        // Fixed text once set, as "+ Add scenario" on the course page sets it.
        components: { Field: '/components/admin/courses/ScenarioCourse#ScenarioCourse' },
      },
    },
    {
      // More than one scenario may pick the same one. None: a scenario from before there were picks,
      // or a retired one.
      name: 'atctrainerScenario',
      label: 'ATCTrainer scenario',
      type: 'relationship',
      relationTo: 'atctrainer-scenarios',
      index: true,
      filterOptions: pickableScenarios,
      validate: requiredPick,
    },
    // These three are the pick's, set by `takeFromPick` on every save.
    {
      name: 'name',
      type: 'text',
      required: true,
      validate: nameFromPick,
      admin: { readOnly: true },
    },
    { name: 'airport', type: 'text', admin: { readOnly: true } },
    {
      name: 'studentPosition',
      label: 'Student position',
      type: 'relationship',
      relationTo: 'positions',
      required: true,
      index: true,
      validate: studentPositionFromPick,
      admin: { readOnly: true, components: positionPickerComponents() },
    },
    {
      name: 'teacherPosition',
      label: 'Teacher position',
      type: 'relationship',
      relationTo: 'positions',
      required: true,
      index: true,
      validate: pickedPosition('teacherPosition'),
      admin: { components: positionPickerComponents() },
    },
    {
      name: 'description',
      label: 'Description',
      type: 'textarea',
      admin: {
        description:
          "For the teacher: what this scenario sets up, and how its difficulties differ. Students don't see it.",
      },
    },
    {
      // One scenario per setup: its difficulties are the events, each tagged with the level it first
      // appears at (decision 0070).
      name: 'events',
      type: 'array',
      label: 'Scenario events',
      labels: { singular: 'Scenario event', plural: 'Scenario events' },
      admin: {
        components: { RowLabel: rowLabelComponent('scenario-event') },
        description:
          'In the order they happen. Each is tagged with the difficulty it first appears at; harder levels keep everything easier ones have.',
      },
      fields: [
        {
          // The vNAS id of one of the pick's aircraft, whose callsign, type and difficulty the event
          // then takes; empty when the event is made by hand. An id the pick lacks is kept.
          name: 'aircraft',
          type: 'text',
          admin: {
            components: { Field: '/components/admin/courses/EventAircraft#EventAircraft' },
          },
        },
        {
          name: 'difficulty',
          type: 'select',
          required: true,
          defaultValue: 'easy',
          admin: {
            components: { Field: '/components/admin/courses/EventAircraft#EventDifficulty' },
          },
          options: [
            { label: 'Easy', value: 'easy' },
            { label: 'Medium', value: 'medium' },
            { label: 'Hard', value: 'hard' },
          ],
        },
        {
          name: 'callsign',
          type: 'text',
          admin: {
            description: 'Such as AAL1423.',
            components: { Field: '/components/admin/courses/EventAircraft#EventText' },
          },
        },
        {
          name: 'aircraftType',
          label: 'Aircraft type',
          type: 'text',
          admin: {
            description: 'Such as A321.',
            components: { Field: '/components/admin/courses/EventAircraft#EventText' },
          },
        },
        {
          name: 'description',
          type: 'textarea',
          required: true,
          admin: {
            description:
              "What happens: an aircraft's request, or a coordination such as a TMU ground stop.",
          },
        },
      ],
    },
    {
      // Read-only: which lesson plans offer this scenario, which is set on each lesson plan.
      name: 'offeredBy',
      type: 'ui',
      admin: {
        components: { Field: '/components/admin/courses/ScenarioOfferedBy#ScenarioOfferedBy' },
      },
    },
    {
      name: 'retired',
      type: 'checkbox',
      defaultValue: false,
      index: true,
      access: { create: staffOnlyField, update: staffOnlyField },
      admin: {
        position: 'sidebar',
        description: 'Retired scenarios stay where they are offered but are not offered anew.',
      },
    },
  ],
}
