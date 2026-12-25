import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { columnsIn, rangeInSight, scrollTo } from './visibleRange'

type List = {
  // How many items there are, and how large one is until it can be measured.
  count: number
  estimate: number
  gap: number
  // Items sit next to each other instead of below each other.
  across?: boolean
  // In a grid, how narrow an item can get.
  narrowest?: number
  // The photo that has to be in sight. A new object asks for it again.
  reveal?: { index: number }
  reason?: object
}

// For lists that only put in the page what is in sight. `list` is inside
// something that scrolls, which has the class `scroller`. Returns which items to
// show, and how much room to leave for the ones before and after them.
export function useInSight(list: RefObject<HTMLElement | null>, { count, estimate, gap, across = false, narrowest, reveal, reason }: List) {
  const [layout, setLayout] = useState({ first: 0, last: 0, columns: 1, size: estimate + gap })
  const wanted = useRef(reveal)
  const focus = useRef(false)

  const measure = () => {
    const element = list.current!
    const scroller = element.closest('.scroller')!
    const [box, view] = [element.getBoundingClientRect(), scroller.getBoundingClientRect()]
    const item = element.firstElementChild?.getBoundingClientRect()
    const columns = narrowest ? columnsIn(box.width, narrowest, gap) : 1
    const size = (item ? (across ? item.width : item.height) : estimate) + gap
    const scrolled = across ? view.left - box.left : view.top - box.top
    const space = across ? scroller.clientWidth : scroller.clientHeight
    const { first, last } = rangeInSight({ count: Math.ceil(count / columns), size, scrolled, space, spare: Math.max(2, Math.ceil(space / size / 2)) })
    setLayout((current) => current.first === first && current.last === last && current.columns === columns && Math.abs(current.size - size) < .01 ? current : { first, last, columns, size })
    return { element, scroller, columns, size, scrolled, space, isMeasured: item !== undefined }
  }

  // The first photo, or the one the keyboard went to.
  useLayoutEffect(() => {
    if (!reason) return
    wanted.current = reveal
    focus.current ||= list.current!.contains(document.activeElement)
  }, [reason])

  useLayoutEffect(() => {
    const { element, scroller, columns, size, scrolled, space, isMeasured } = measure()
    if (wanted.current && isMeasured) {
      const row = Math.floor(wanted.current.index / columns)
      const by = scrollTo(row, { size, scrolled, space, room: across ? size : 12 }) - scrolled
      // All the way for the first one, to whatever comes before the list.
      const side = across ? 'scrollLeft' : 'scrollTop'
      scroller[side] = row === 0 ? 0 : scroller[side] + by
      wanted.current = undefined
    }
    const active = focus.current && element.querySelector<HTMLElement>('[aria-current]')
    if (active) {
      active.focus({ preventScroll: true })
      focus.current = false
    }
  })

  const latest = useRef(measure)
  latest.current = measure
  useLayoutEffect(() => {
    const measure = () => void latest.current()
    const scroller = list.current!.closest('.scroller')!
    const resize = new ResizeObserver(measure)
    resize.observe(list.current!)
    resize.observe(scroller)
    scroller.addEventListener('scroll', measure, { passive: true })
    return () => {
      resize.disconnect()
      scroller.removeEventListener('scroll', measure)
    }
  }, [])

  const { columns, size } = layout
  const rows = Math.ceil(count / columns)
  // The list can have got shorter since it was measured.
  const last = Math.min(rows, layout.last)
  const first = Math.min(layout.first, last)
  return { first: first * columns, last: Math.min(count, last * columns), columns, before: first * size, after: (rows - last) * size }
}
