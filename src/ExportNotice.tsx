import { X } from 'lucide-react'
import { describeExport } from './exportAll'
import type { Exporting } from './useExport'

// How exporting is going, above the photos, where it covers nothing.
export function ExportNotice({ exporting }: { exporting: Exporting }) {
  const { status } = exporting
  const close = <button className="button ghost small square" title="Close" onClick={exporting.dismiss}><X size={16} /></button>

  switch (status.step) {
    case 'exporting': {
      const { done, total, stopping } = status
      return (
        <div className="notice closable" role="status">
          <p>{stopping ? 'Finishing the last one...' : total > 1 ? `Exporting ${Math.min(done + 1, total)} of ${total} photos...` : 'Exporting photo...'}</p>
          {total > 1 && (
            <>
              <progress value={done} max={total} aria-label="Export progress" />
              <button className="button outline small" disabled={stopping} onClick={exporting.stop}>Stop</button>
            </>
          )}
        </div>
      )
    }
    case 'finished': {
      const { result, total, folder } = status
      return (
        <div className={`notice closable ${result.failed.length > 0 ? 'error' : ''}`} role={result.failed.length > 0 ? 'alert' : 'status'}>
          <p>{describeExport(result, total, folder)}</p>
          {result.saved > 0 && <button className="button outline small" onClick={exporting.showFolder}>Show folder</button>}
          {close}
          {result.failed.length > 0 && <ul>{result.failed.map(({ photo, reason }) => <li key={photo.key}><strong>{photo.fileName}</strong> {reason}</li>)}</ul>}
        </div>
      )
    }
    case 'failed':
      return <div className="notice closable error" role="alert"><p>{status.problem}</p>{close}</div>
    default:
      return null
  }
}
