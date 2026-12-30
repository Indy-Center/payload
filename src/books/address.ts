import type { TextFieldSingleValidation } from 'payload'
import { text } from 'payload/shared'

/** Where the library may show a book (payload decision 0008): its address, stored as `path`. */

/** Whether an address is the other or sits under it, segment by segment: `/ab` isn't under `/a`. */
const isWithin = (address: string, other: string) => `${address}/`.startsWith(`${other}/`)

/** The check on a book's address. A withdrawn book keeps its own, so it counts as any other. */
export const bookAddress: TextFieldSingleValidation = async (value, options) => {
  const valid = await text(value, options)
  if (valid !== true) return valid
  const address = value as string
  if (!/^(\/[a-z0-9-]+)+$/.test(address)) return 'An address looks like /docs/atc-handbook.'
  if (isWithin(address, '/pilots')) return 'Addresses under /pilots belong to airports.'

  const { id, req } = options
  const { docs: others } = await req.payload.find({
    collection: 'books',
    where: id === undefined ? {} : { id: { not_equals: id } },
    select: { title: true, path: true },
    sort: 'path',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const overlapping = others.find(({ path }) => isWithin(address, path) || isWithin(path, address))
  return overlapping
    ? `${overlapping.title} is at ${overlapping.path}. One book's address can't sit inside another's.`
    : true
}
