import { ReactNode, RefObject, useEffect, useState } from 'react'
import { Maximize2, Minimize2, Moon, Redo2, Search, Sun, Undo2 } from 'lucide-react'
import { applyTheme, currentTheme, saveTheme } from './theme'
import { UpdateMenu } from './UpdateMenu'
import { Updates } from './useUpdates'

type HeaderProps = {
  view: 'library' | 'edit'
  canDevelop: boolean
  isFullscreen: boolean
  searchRef: RefObject<HTMLInputElement | null>
  updates: Updates
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onNavigate: (view: 'library' | 'edit') => void
  onSearch: (query: string) => void
  onToggleFullscreen: () => void
  children: ReactNode
}

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 456 446" aria-hidden="true">
      <path transform="matrix(.840596 0 0 .840596 -1182.976 -1001)" d="M1407.3 1721.33V1601.49C1407.3 1374.68 1591.17 1190.81 1817.98 1190.81H1948.65V1381.15H1817.98C1696.29 1381.15 1597.64 1479.8 1597.64 1601.49V1721.33ZM1758.5 1721.33V1652.61L1761.14 1627.06 1768.73 1603.11 1780.68 1581.59 1796.41 1563.02 1814.66 1548.37 1835.6 1537.27 1858.73 1530.24 1883.3 1527.81H1948.65V1721.33Z" />
    </svg>
  )
}

export function Header({ view, canDevelop, isFullscreen, searchRef, updates, canUndo, canRedo, onUndo, onRedo, onNavigate, onSearch, onToggleFullscreen, children }: HeaderProps) {
  const [theme, setTheme] = useState(currentTheme)
  useEffect(() => applyTheme(theme), [theme])

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    saveTheme(next)
    setTheme(next)
  }

  return (
    <header className="header">
      <div className="header-start">
        <div className="brand"><Logo />Sharply</div>
        <nav className="header-nav" aria-label="Primary navigation">
          <button aria-current={view === 'library' ? 'page' : undefined} onClick={() => onNavigate('library')}>Library</button>
          <button aria-current={view === 'edit' ? 'page' : undefined} disabled={!canDevelop} onClick={() => onNavigate('edit')}>Develop</button>
        </nav>
      </div>
      <label className="search">
        <Search size={16} />
        <input ref={searchRef} type="search" placeholder="Search imported photos" aria-label="Search imported photos" onChange={(event) => onSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
        <kbd>Ctrl K</kbd>
      </label>
      <div className="header-end">
        <button className="button outline small square" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl Z)"><Undo2 size={16} /></button>
        <button className="button outline small square" disabled={!canRedo} onClick={onRedo} title="Redo (Ctrl Shift Z)"><Redo2 size={16} /></button>
        <button className="button outline small square" onClick={onToggleFullscreen} title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}>{isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
        <button className="button outline small square" onClick={toggleTheme} title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>{theme === 'dark' ? <Moon size={16} /> : <Sun size={16} />}</button>
        <UpdateMenu updates={updates} />
        {children}
        <div className="avatar">SC</div>
      </div>
    </header>
  )
}
