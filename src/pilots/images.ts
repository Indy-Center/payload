import type { PayloadRequest } from 'payload'
import { recordIdOf } from '@/courseware/ids'
import type { Media } from '@/payload-types'
import type { Image } from './document'

function imageOf({ url, alt, width, height, sizes }: Media): Image | null {
  if (!url) return null
  return {
    url,
    alt,
    width: width ?? null,
    height: height ?? null,
    sizes: Object.fromEntries(
      // Payload lists every size it knows, with nulls for the copies this picture doesn't have.
      Object.entries(sizes ?? {}).flatMap(([name, copy]) =>
        copy?.url && copy.width && copy.height
          ? [[name, { url: copy.url, width: copy.width, height: copy.height }]]
          : [],
      ),
    ),
  }
}

/**
 * Looks up the named `media` records, and gives each as an `Image`: null for none, a deleted one or
 * a value that is no id, which a rich text may hold.
 */
export async function loadImages(
  req: PayloadRequest,
  named: unknown[],
): Promise<(media: unknown) => Image | null> {
  const ids = [...new Set(named.map(recordIdOf).filter((id) => id !== null))]
  const { docs } =
    ids.length === 0
      ? { docs: [] }
      : await req.payload.find({
          collection: 'media',
          where: { id: { in: ids } },
          depth: 0,
          pagination: false,
          overrideAccess: true,
          req,
        })
  const images = new Map(docs.map((media) => [media.id, imageOf(media)]))
  return (media) => images.get(recordIdOf(media) ?? '') ?? null
}
