import type { TextFieldSingleValidation } from 'payload'

/**
 * Whether a courseware link is acceptable: it starts with `https://`. A source's link and a
 * citation's own link are both held to this (decisions 0053, 0072).
 */
export const isHttpsLink = (value: string): boolean => value.startsWith('https://')

/**
 * A link training-tools puts in an `href`. Only `https`, which training-tools checks again: the
 * pages it links to are other sites, and nothing else, such as `javascript:`, may run in a
 * teacher's browser.
 */
export const httpsAddress: TextFieldSingleValidation = (value) => {
  try {
    if (new URL(value ?? '').protocol === 'https:') return true
  } catch {
    // Not an address at all
  }
  return 'Enter a web address starting with https://.'
}
