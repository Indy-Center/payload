import type { Call } from '@/components/admin/useEndpoint'

/** The pages shown on a book's form (payload decision 0008). */

export type TreePage = {
  id: string
  title: string
  /** The pages directly beneath it. */
  beneath: TreePage[]
}

type Stored = { id: string; title: string; parent?: string | null }

/** A book's pages nested as they are, in order at each level, or why they were refused. */
export async function readPageTree(
  call: Call,
  book: string,
): Promise<{ pages: TreePage[] } | { refused: string }> {
  const answer = await call(
    `/book-pages?where[book][equals]=${book}&sort=order,title&select[title]=true&select[parent]=true&depth=0&pagination=false`,
    'get',
  )
  if (!answer.ok) return { refused: answer.messages[0] }

  const stored = answer.body.docs as Stored[]
  const nodes = new Map(
    stored.map(({ id, title }): [string, TreePage] => [id, { id, title, beneath: [] }]),
  )
  const top: TreePage[] = []
  // In the order they were read, which each level keeps.
  for (const { id, parent } of stored) {
    const siblings = parent ? nodes.get(parent)?.beneath : top
    siblings?.push(nodes.get(id)!)
  }
  return { pages: top }
}
