/** Whether the value is text with something in it. */
export const hasText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''
