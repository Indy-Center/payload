/**
 * Where a lesson plan can be taught : any of the classroom, the live
 * network and the sweatbox. This is the one place that fixes the three and their order, which the
 * form's choices, the document and the publishing check all read. A plan that names none can be
 * taught anywhere, as far as readers go, except an exam, which needs none to publish.
 */
export const LOCATIONS = [
  { value: 'classroom', label: 'Classroom' },
  { value: 'live', label: 'Live network' },
  { value: 'sweatbox', label: 'Sweatbox' },
] as const

export type Location = (typeof LOCATIONS)[number]['value']

/** What a lesson plan stores, put in the order of `LOCATIONS`, each once; [] when none. */
export function locationsInOrder(stored: readonly string[] | null | undefined): Location[] {
  return LOCATIONS.map(({ value }) => value).filter((value) => stored?.includes(value))
}
