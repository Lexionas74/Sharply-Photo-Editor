import { useRef, type RefObject } from 'react'
import { Flag, Heart, SlidersHorizontal, Star } from 'lucide-react'
import { revealed } from './Filmstrip'
import type { Library, Marks } from './library'
import { howToSelect } from './selection'
import { useInSight } from './useInSight'

function MarkIcons({ marks, edited }: { marks: Marks; edited: boolean }) {
  return (
    <span className="photo-marks">
      {edited && <SlidersHorizontal size={14} aria-label="Edited" />}
      {marks.flagged && <Flag size={14} fill="currentColor" aria-label="Flagged" />}
      {marks.favorite && <Heart size={14} fill="currentColor" aria-label="Favorite" />}
      {marks.rating > 0 && <span aria-label={`Rated ${marks.rating}`}><Star size={14} fill="currentColor" /> {marks.rating}</span>}
    </span>
  )
}

// `columns` gets how many photos are next to each other, for the arrow keys.
export function PhotoGrid({ library, layout, columns }: { library: Library; layout: 'grid' | 'list'; columns: RefObject<number> }) {
  const { visible, selected, isSelected, reveal } = library
  const list = useRef<HTMLDivElement>(null)
  const isGrid = layout === 'grid'
  const inSight = useInSight(list, {
    count: visible.length,
    ...(isGrid ? { estimate: 250, gap: 4, narrowest: 250 } : { estimate: 65, gap: 0 }),
    reveal: revealed(visible, selected, reveal),
    reason: reveal,
  })
  columns.current = inSight.columns

  return (
    <div className={`photo-${layout}`} ref={list} style={{ paddingTop: inSight.before, paddingBottom: inSight.after, ...(isGrid && { gridTemplateColumns: `repeat(${inSight.columns}, minmax(0, 1fr))` }) }}>
      {visible.slice(inSight.first, inSight.last).map((photo) => (
        <button className="photo-card" aria-pressed={isSelected(photo)} aria-current={photo === selected ? 'true' : undefined} key={photo.key} onClick={(event) => library.select(photo.key, howToSelect(event))}>
          <span className="photo-image"><img src={photo.thumbnail} alt="" decoding="async" /><span className="badge">{photo.kind}</span></span>
          <span className="photo-source">{photo.location}</span>
          <MarkIcons marks={library.marksOf(photo)} edited={library.isEdited(photo)} />
          <span className="photo-title">{isGrid ? photo.title : photo.fileName}</span>
        </button>
      ))}
    </div>
  )
}
