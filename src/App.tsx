import { useEffect, useState } from 'react'
import { reasonOf } from './exportAll'
import { openLibrary } from './photoFiles'
import { Workspace } from './Workspace'

type Opened = Awaited<ReturnType<typeof openLibrary>> | { problem: string }

// Opens the library, which takes a moment, and then shows it.
export default function App() {
  const [opened, setOpened] = useState<{ library: Opened }>()

  useEffect(() => {
    void openLibrary().catch((error) => ({ problem: reasonOf(error) })).then((library) => setOpened({ library }))
  }, [])

  if (!opened) return null
  const { library } = opened
  if (library && 'photos' in library) return <Workspace saved={library.photos} damaged={library.damaged} />
  return (
    <main className="no-library">
      <h1>{library ? "Your library can't be opened" : 'Sharply is already open'}</h1>
      <p>{library ? library.problem : 'Carry on in the other window. You can close this one.'}</p>
    </main>
  )
}
