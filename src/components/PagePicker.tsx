import { useRenderDoc } from '../state/hooks'
import type { WorkFile } from '../state/workspace'
import { PageCanvas } from './PageCanvas'

/** Every page as a thumbnail. Pages can be picked when onToggle is given. */
export function PagePicker({ file, selected, onToggle, mark, turn = 0 }: {
  file: WorkFile; selected: Set<number>; onToggle?: (index: number) => void
  /** How a picked page looks: kept, or crossed out. */
  mark?: 'keep' | 'remove'; turn?: number
}) {
  const open = useRenderDoc(file.bytes)
  if (!open) return <p className="mat-note">Opening pages…</p>
  return (
    <ol className="pages">
      {open.sizes.map((_, index) => {
        const on = selected.has(index)
        const sheet = (
          <span className="turner" style={{ rotate: on && turn ? `${turn}deg` : undefined }}>
            <PageCanvas open={open} index={index} width={130} />
          </span>
        )
        return (
          <li key={index} data-mark={on ? mark : undefined}>
            {onToggle
              ? <button type="button" aria-pressed={on} aria-label={`Page ${index + 1}`} onClick={() => onToggle(index)}>{sheet}</button>
              : sheet}
            <span>{index + 1}</span>
          </li>
        )
      })}
    </ol>
  )
}
