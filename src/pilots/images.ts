import type { PayloadRequest } from 'payload'
import { idOf } from '@/courseware/ids'
import type { Media } from '@/payload-types'
import type { Image } from './document'

type MediaValue = string | { id: string } | null | undefined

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

/** Looks up the named `media` records, and gives each as an `Image`: null for none or a deleted one. */
export async function loadImages(
  req: PayloadRequest,
  named: MediaValue[],
): Promise<(media: MediaValue) => Image | null> {
  const ids = [...new Set(named.map(idOf).filter((id) => id !== null))]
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
  return (media) => images.get(idOf(media) ?? '') ?? null
}
