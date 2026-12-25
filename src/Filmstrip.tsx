import { memo, useRef } from 'react'
import { Plus } from 'lucide-react'
import type { Library, Photo } from './library'
import { howToSelect } from './selection'
import { useInSight } from './useInSight'

type FilmstripProps = Pick<Library, 'visible' | 'selected' | 'isSelected' | 'reveal' | 'select'> & { onImport?: () => void }

// Stays the same while a slider moves, or it would be gone over at every step.
export const Filmstrip = memo(function Filmstrip({ visible, selected, isSelected, reveal, select, onImport }: FilmstripProps) {
  const list = useRef<HTMLDivElement>(null)
  const { first, last, before, after } = useInSight(list, { count: visible.length, estimate: 108, gap: 8, across: true, reveal: revealed(visible, selected, reveal), reason: reveal })

  return (
    <div className="filmstrip scroller">
      <button className="film-import" disabled={!onImport} onClick={onImport}><Plus size={16} />Import</button>
      <div className="film-photos" ref={list} style={{ paddingLeft: before, paddingRight: after }}>
        {visible.slice(first, last).map((photo) => (
          <button className="film-thumb" aria-pressed={isSelected(photo)} aria-current={photo === selected ? 'true' : undefined} key={photo.key} onClick={(event) => select(photo.key, howToSelect(event))}>
            <img src={photo.thumbnail} alt={photo.title} decoding="async" />
          </button>
        ))}
      </div>
    </div>
  )
})

// Where the list should be: at the photo the keyboard went to, or at first at
// the one on show.
export function revealed(visible: Photo[], selected?: Photo, reveal?: { key: string }) {
  const index = visible.findIndex(({ key }) => key === (reveal?.key ?? selected?.key))
  return index < 0 ? undefined : { index }
}
