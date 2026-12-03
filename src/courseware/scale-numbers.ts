/**
 * A grading scale point's number, which grades are averaged by (training-app decision 0047).
 * Whole, 0 or more, each higher than the point before it; points with none are skipped. Empty until
 * a Training Admin enters it, and required on every point to publish an edition on the scale.
 */
type NumberedPoint = { id?: string | null; number?: number | null }

export const NUMBERS_OUT_OF_ORDER =
  "Each point's number must be a whole number, higher than the one before it."

export const NUMBER_LOCKED =
  "A published course version uses this scale, so a point's number can't change once set."

/** Whether every number is whole, 0 or more, and higher than the last number before it. */
export function numbersInOrder(points: readonly NumberedPoint[]): boolean {
  let last = -1
  for (const { number } of points) {
    if (number == null) continue
    if (!Number.isInteger(number) || number <= last) return false
    last = number
  }
  return true
}

/**
 * Whether a number set before is changed or cleared in `after`, matching points by id. Filling in
 * an empty one is not a change.
 */
export function setNumberChanged(
  before: readonly NumberedPoint[],
  after: readonly NumberedPoint[],
): boolean {
  return before.some(
    (point) =>
      point.number != null &&
      (after.find((candidate) => candidate.id === point.id)?.number ?? null) !== point.number,
  )
}

/** Whether a scale's points lack a number anywhere. */
export const hasUnnumberedPoint = (points: readonly NumberedPoint[]): boolean =>
  points.some((point) => point.number == null)
