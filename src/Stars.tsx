import { Star } from 'lucide-react'

export function Stars({ rating, onRate }: { rating: number; onRate: (stars: number) => void }) {
  return (
    <div className="stars">
      {[1, 2, 3, 4, 5].map((stars) => (
        <button key={stars} aria-label={`${stars} ${stars === 1 ? 'star' : 'stars'}`} aria-pressed={rating >= stars} title={rating === stars ? 'Clear rating (0)' : `Rate (${stars})`} onClick={() => onRate(rating === stars ? 0 : stars)}><Star size={18} /></button>
      ))}
    </div>
  )
}
