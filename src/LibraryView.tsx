import { DragEventHandler, ReactNode, useState } from 'react'
import { ChevronDown, ChevronRight, CircleHelp, Clock, Download, Flag, Folder, Grid2X2, Heart, Images, List, PanelRight, Plus, SlidersHorizontal, Star, Tag, Trash2, X } from 'lucide-react'
import { EditTools, type EditActions } from './EditTools'
import { HelpDialog } from './HelpDialog'
import { InlineInput } from './InlineInput'
import { Filter, Library, Marks, SortOrder, Source } from './library'
import { howToSelect } from './selection'

type LibraryViewProps = {
  library: Library
  header: ReactNode
  messages: ReactNode
  isDragging: boolean
  dropTarget: { onDragOver: DragEventHandler<HTMLElement>; onDragLeave: () => void; onDrop: DragEventHandler<HTMLElement> }
  onDevelop: () => void
  actions: EditActions
  isExporting: boolean
  exportLabel: string
  onExport: () => void
}

const SOURCE_TITLES: Record<string, string> = { all: 'All photos', rated: 'Rated', favorites: 'Favorites', recent: 'Recent imports' }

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

export function LibraryView({ library, header, messages, isDragging, dropTarget, onDevelop, actions, isExporting, exportLabel, onExport }: LibraryViewProps) {
  const [layout, setLayout] = useState<'grid' | 'list'>('grid')
  const [panelOpen, setPanelOpen] = useState(true)
  const [helpOpen, setHelpOpen] = useState(false)
  const [namingCollection, setNamingCollection] = useState(false)
  const [addingKeyword, setAddingKeyword] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const { source, filter, visible, selected, selection, collections } = library
  const areSeveral = selection.length > 1
  const collectionName = source.startsWith('collection:') ? source.slice('collection:'.length) : undefined
  const title = collectionName ?? SOURCE_TITLES[source]
  const total = library.filtered.all.length
  const photoCount = `${filter === 'all' ? '' : `${visible.length} of `}${total} ${total === 1 ? 'photo' : 'photos'}${areSeveral ? `, ${selection.length} selected` : ''}`
  const allCount = library.photosIn('all').length
  // What all selected photos have in common. A change applies to all of them.
  const marks = selected && library.sharedMarks()

  const emptyMessage = () => {
    if (filter === 'unrated' && total > 0) return 'Every photo here has a rating.'
    if (filter === 'flagged' && total > 0) return 'No flagged photos here. Select a photo and click the flag in the right panel.'
    if (source === 'rated') return 'No rated photos yet. Select a photo and click a star in the right panel.'
    if (source === 'favorites') return 'No favorites yet. Select a photo and click the heart in the right panel.'
    return `Nothing in this collection yet. Open All photos, select a photo and click "${title}" under Collections in the right panel.`
  }

  const sourceLink = (target: Source, icon: ReactNode, label: string) => (
    <button className="side-link" key={target} aria-current={source === target ? 'true' : undefined} onClick={() => { library.open(target); setConfirmingDelete(false) }}>
      {icon} <b title={label}>{label}</b> <span>{library.photosIn(target).length}</span>
    </button>
  )

  return (
    <div className={`shell library ${panelOpen ? '' : 'panel-closed'}`}>
      {header}
      <aside className="sidebar">
        <section>
          <h2>Catalog</h2>
          {sourceLink('all', <Images size={16} />, SOURCE_TITLES.all)}
          {sourceLink('recent', <Clock size={16} />, SOURCE_TITLES.recent)}
          {sourceLink('rated', <Star size={16} />, SOURCE_TITLES.rated)}
          {sourceLink('favorites', <Heart size={16} />, SOURCE_TITLES.favorites)}
        </section>
        <section>
          <h2>Collections</h2>
          {collections.map(({ name }) => sourceLink(`collection:${name}`, <Folder size={16} />, name))}
          {namingCollection
            ? <InlineInput label="Collection name" onSubmit={(name) => { library.createCollection(name); setNamingCollection(false) }} onClose={() => setNamingCollection(false)} />
            : <button className="side-link" onClick={() => setNamingCollection(true)}><Plus size={16} /> New collection</button>}
        </section>
        <div className="sidebar-footer">
          <button className="side-link" onClick={() => setHelpOpen(true)}><CircleHelp size={16} /> Help center</button>
          <div className="storage">
            <span>Local storage</span><strong>{allCount} {allCount === 1 ? 'photo' : 'photos'}</strong>
            <div className="storage-track"><span style={{ width: `${Math.min(allCount * 4, 100)}%` }} /></div>
          </div>
        </div>
      </aside>

      <main className="content" {...dropTarget}>
        <div className="breadcrumb"><span>Library</span><ChevronRight size={14} /><strong>{title}</strong></div>
        <div className="content-head">
          <div>
            <h1>{title}</h1>
            <p>{photoCount}</p>
          </div>
          <div className="content-actions">
            {collectionName !== undefined && (
              <button className="button outline" title="Your photos stay in the library" onBlur={() => setConfirmingDelete(false)} onClick={() => {
                if (confirmingDelete) library.deleteCollection(collectionName)
                setConfirmingDelete(!confirmingDelete)
              }}><Trash2 size={16} /> {confirmingDelete ? 'Click again to delete' : 'Delete collection'}</button>
            )}
            <button className="button outline" disabled={!selected} onClick={() => { setPanelOpen(true); setAddingKeyword(true) }}><Tag size={16} /> Add tags</button>
            <button className="button primary" disabled={!selected || isExporting} onClick={onExport}><Download size={16} /> {exportLabel}</button>
            {!panelOpen && <button className="button outline panel-toggle" title="Show details" onClick={() => setPanelOpen(true)}><PanelRight size={16} /></button>}
          </div>
        </div>
        {messages}
        <div className="toolbar">
          <div className="toggle-group">
            {([['all', 'All'], ['unrated', 'Unrated'], ['flagged', 'Flagged']] as [Filter, string][]).map(([value, label]) => (
              <button key={value} aria-pressed={filter === value} onClick={() => library.setFilter(value)}>{label} <span>{library.filtered[value].length}</span></button>
            ))}
          </div>
          <label className="sort">
            <select aria-label="Sort photos" value={library.sort} onChange={(event) => library.setSort(event.target.value as SortOrder)}>
              <option value="imported">Sort by import date</option>
              <option value="name">Sort by file name</option>
              <option value="rating">Sort by rating</option>
            </select>
            <ChevronDown size={16} />
          </label>
          <div className="toggle-group">
            <button aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}><Grid2X2 size={16} /> Grid view</button>
            <button aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List size={16} /> List view</button>
          </div>
        </div>
        {visible.length === 0 && <p className="empty-note">{emptyMessage()}</p>}
        <div className={`photo-${layout} ${isDragging ? 'dragging' : ''}`}>
          {visible.map((photo) => (
            <button className="photo-card" aria-pressed={selection.includes(photo)} key={photo.key} onClick={(event) => library.select(photo.key, howToSelect(event))}>
              <span className="photo-image"><img src={photo.thumbnail} alt="" /><span className="badge">{photo.kind}</span></span>
              <span className="photo-source">{photo.location}</span>
              <MarkIcons marks={library.marksOf(photo)} edited={library.isEdited(photo)} />
              <span className="photo-title">{layout === 'list' ? photo.fileName : photo.title}</span>
            </button>
          ))}
        </div>
      </main>

      {panelOpen && (
        <aside className="panel">
          <div className="panel-head">
            <span className="field-label">{areSeveral ? 'Selected photos' : 'Selected photo'}</span>
            {selected && marks && (
              <>
                <button className="button ghost small square" aria-pressed={marks.favorite} title={marks.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => library.mark(selection, () => ({ favorite: !marks.favorite }))}><Heart size={16} /></button>
                <button className="button ghost small square" aria-pressed={marks.flagged} title={marks.flagged ? 'Remove flag' : 'Flag'} onClick={() => library.mark(selection, () => ({ flagged: !marks.flagged }))}><Flag size={16} /></button>
              </>
            )}
            <button className="button ghost small square" title="Hide details" onClick={() => setPanelOpen(false)}><PanelRight size={16} /></button>
          </div>
          {selected && marks ? (
            <>
              <img className="panel-image" src={selected.thumbnail} alt={selected.title} />
              <h1>{areSeveral ? `${selection.length} photos selected` : selected.title}</h1>
              <button className="button primary wide" onClick={onDevelop}><SlidersHorizontal size={16} /> Open in Develop <kbd>Ctrl D</kbd></button>
              {areSeveral
                ? <p className="panel-hint selection-hint">{selected.title} is on show. Anything you change here changes all {selection.length}.</p>
                : (
                  <dl>
                    <div><dt>File</dt><dd>{selected.fileName}</dd></div>
                    <div><dt>Source</dt><dd>Local import</dd></div>
                    <div><dt>Format</dt><dd>{selected.kind}</dd></div>
                  </dl>
                )}
              <EditTools library={library} actions={actions} />
              <section>
                <div className="section-head">
                  <h2>Rating</h2>
                  <div className="stars">
                    {[1, 2, 3, 4, 5].map((stars) => (
                      <button key={stars} aria-label={`${stars} ${stars === 1 ? 'star' : 'stars'}`} aria-pressed={marks.rating >= stars} title={marks.rating === stars ? 'Clear rating' : undefined} onClick={() => library.mark(selection, () => ({ rating: marks.rating === stars ? 0 : stars }))}><Star size={18} /></button>
                    ))}
                  </div>
                </div>
              </section>
              <section>
                <div className="section-head"><h2>Keywords</h2><button className="button ghost small" onClick={() => setAddingKeyword(true)}><Plus size={16} /> Add</button></div>
                {marks.keywords.length > 0 && (
                  <div className="keywords">
                    {marks.keywords.map((keyword) => (
                      <button className="badge" key={keyword} title={`Remove ${keyword}`} onClick={() => library.removeKeyword(selection, keyword)}>{keyword} <X size={12} /></button>
                    ))}
                  </div>
                )}
                {addingKeyword && <InlineInput key={selected.key} label="Keyword, then Enter" onSubmit={(text) => library.addKeywords(selection, text)} onClose={() => setAddingKeyword(false)} />}
                {!addingKeyword && marks.keywords.length === 0 && <p className="panel-hint">{areSeveral ? 'No keywords in common.' : 'No keywords yet.'}</p>}
              </section>
              <section>
                <div className="section-head"><h2>Collections</h2></div>
                {collections.length === 0 && <p className="panel-hint">Make one with New collection on the left.</p>}
                <div className="keywords">
                  {collections.map((collection) => (
                    <button className="button secondary small" key={collection.name} aria-pressed={library.areInCollection(selection, collection)} onClick={() => library.toggleInCollection(selection, collection.name)}>{collection.name}</button>
                  ))}
                </div>
              </section>
            </>
          ) : <p className="panel-hint">Select a photo to see its details.</p>}
        </aside>
      )}
      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
    </div>
  )
}
