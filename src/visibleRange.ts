export type Range = { first: number; last: number }

// Which items of a list to put in the page: the ones in sight and `spare` more
// on either side. `last` is the one after them. Every item takes up `size`,
// `scrolled` is how much of the list is out of sight before them, and `space`
// how much of it can be seen at once. A page with thousands of photos in it
// would be slow, and use a lot of memory.
export function rangeInSight({ count, size, scrolled, space, spare }: { count: number; size: number; scrolled: number; space: number; spare: number }): Range {
  if (count === 0 || size <= 0) return { first: 0, last: 0 }
  const within = (item: number) => Math.min(count, Math.max(0, item))
  return { first: within(Math.floor(scrolled / size) - spare), last: within(Math.ceil((scrolled + space) / size) + spare) }
}

// How far to scroll so that all of one item is in sight, with `room` before and
// after it. Stays where it is if it can.
export function scrollTo(item: number, { size, scrolled, space, room }: { size: number; scrolled: number; space: number; room: number }): number {
  const start = item * size - room
  const end = (item + 1) * size + room
  if (start < scrolled || end - start > space) return start
  return Math.max(scrolled, end - space)
}

export const columnsIn = (width: number, least: number, gap: number) => Math.max(1, Math.floor((width + gap) / (least + gap)))
