import { Trash2 } from 'lucide-react'
import { useWorkspace, type WorkFile } from '../state/workspace'
import { FileThumb } from './FileThumb'
import { SortableGrid } from './Sortable'

/** The open files as a row of first pages that can be reordered and removed. */
export function FileList({ files }: { files: WorkFile[] }) {
  const { reorder, remove } = useWorkspace()
  return (
    <SortableGrid items={files} onReorder={(next) => reorder(next.map((file) => file.id))} label={(file) => file.name}>
      {(file) => (
        <>
          <FileThumb file={file} width={130} />
          <span className="caption">{file.name}</span>
          <div className="tools">
            <button type="button" aria-label={`Remove ${file.name}`} onClick={() => remove(file.id)}><Trash2 aria-hidden size={16} /></button>
          </div>
        </>
      )}
    </SortableGrid>
  )
}
