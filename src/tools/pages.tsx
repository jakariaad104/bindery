import { Copy, FilePlus, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Check, Choice, NumberField, PagesField, Slider, TextField } from '../components/fields'
import { FileThumb } from '../components/FileThumb'
import { LivePreview } from '../components/LivePreview'
import { PageCanvas } from '../components/PageCanvas'
import { PagePicker } from '../components/PagePicker'
import { SortableGrid } from '../components/Sortable'
import { Workbench } from '../components/Workbench'
import { arrangePages, cropPages, extractPages, mergePdfs, pagesPerSheet, rotatePages, splitPdf, type PageSlot, type PerSheet } from '../engine/pages'
import { formatPages, parsePages, parseRangeGroups } from '../engine/ranges'
import { baseName, pdfFile } from '../engine/types'
import { useRenderDoc } from '../state/hooks'
import { useWorkspace } from '../state/workspace'
import type { ToolProps } from './registry'

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Keeps a set of picked pages and its "1-3, 5" text in step with each other. */
function usePagePicks(pageCount: number) {
  const [text, setText] = useState('')
  let selected = new Set<number>()
  try {
    if (text.trim()) selected = new Set(parsePages(text, pageCount))
  } catch { /* Half-typed ranges are normal; running the tool reports the problem. */ }
  const toggle = (index: number) => {
    const next = new Set(selected)
    if (!next.delete(index)) next.add(index)
    setText(formatPages([...next]))
  }
  return { text, setText, selected, toggle }
}

export function Merge({ files }: ToolProps) {
  const { reorder, remove } = useWorkspace()
  const pages = files.reduce((sum, file) => sum + file.pages, 0)
  return (
    <Workbench
      action="Merge files"
      disabled={files.length < 2}
      run={async () => [pdfFile('merged.pdf', await mergePdfs(files.map((file) => file.bytes)))]}
      stage={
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
      }
    >
      <p>{files.length < 2 ? 'Add at least one more PDF to merge.' : `${plural(files.length, 'file')}, ${plural(pages, 'page')} in total. Drag files by their handles to change the order.`}</p>
    </Workbench>
  )
}

export function Split({ file }: ToolProps) {
  const [mode, setMode] = useState<'ranges' | 'every'>('ranges')
  const [ranges, setRanges] = useState(file.pages > 1 ? `1, 2-${file.pages}` : '1')
  const [every, setEvery] = useState(1)
  return (
    <Workbench
      action="Split file"
      stage={<PagePicker file={file} selected={new Set()} />}
      run={async () => {
        const all = Array.from({ length: file.pages }, (_, i) => i)
        const groups = mode === 'ranges'
          ? parseRangeGroups(ranges, file.pages)
          : Array.from({ length: Math.ceil(file.pages / every) }, (_, i) => all.slice(i * every, (i + 1) * every))
        const digits = String(groups.length).length
        const parts = await splitPdf(file.bytes, groups)
        return parts.map((bytes, i) => pdfFile(`${baseName(file.name)}-${String(i + 1).padStart(digits, '0')}.pdf`, bytes))
      }}
    >
      <Choice label="How to split" value={mode} onChange={setMode} options={[
        { value: 'ranges', label: 'By page ranges', about: 'You choose where to cut' },
        { value: 'every', label: 'In equal parts', about: 'The same number of pages in each file' },
      ]} />
      {mode === 'ranges'
        ? <TextField label="Page ranges" value={ranges} onChange={setRanges} hint="Each comma starts a new file. 1-3, 4-6 makes two files." />
        : <NumberField label="Pages in each file" min={1} max={file.pages} value={every} onChange={setEvery} />}
    </Workbench>
  )
}

type Slot = PageSlot & { id: string }
export function Organize({ file }: ToolProps) {
  const open = useRenderDoc(file.bytes)
  const [slots, setSlots] = useState<Slot[]>(() =>
    Array.from({ length: file.pages }, (_, i) => ({ id: `page-${i}`, source: i, rotate: 0 })))
  const label = (slot: Slot) => (slot.source === null ? 'blank page' : `page ${slot.source + 1}`)
  const insertAfter = (index: number, slot: PageSlot) => setSlots(slots.toSpliced(index + 1, 0, { ...slot, id: crypto.randomUUID() }))
  return (
    <Workbench
      action="Save new order"
      disabled={slots.length === 0}
      run={async () => [pdfFile(`${baseName(file.name)}-organized.pdf`, await arrangePages(file.bytes, slots))]}
      stage={!open ? <p className="mat-note">Opening pages…</p> : (
        <SortableGrid items={slots} onReorder={setSlots} label={label}>
          {(slot, index) => (
            <>
              <span className="turner" style={{ rotate: `${slot.rotate}deg` }}>
                {slot.source === null
                  ? <div className="sheet blank" style={{ width: 130, aspectRatio: '1 / 1.414' }}>Blank</div>
                  : <PageCanvas open={open} index={slot.source} width={130} />}
              </span>
              <div className="tools">
                {slot.source !== null && (
                  <button type="button" title="Turn right" aria-label={`Turn ${label(slot)} right`} onClick={() => setSlots(slots.with(index, { ...slot, rotate: slot.rotate + 90 }))}><RotateCw aria-hidden size={16} /></button>
                )}
                <button type="button" title="Duplicate" aria-label={`Duplicate ${label(slot)}`} onClick={() => insertAfter(index, slot)}><Copy aria-hidden size={16} /></button>
                <button type="button" title="Insert blank page after" aria-label={`Insert a blank page after ${label(slot)}`} onClick={() => insertAfter(index, { source: null, rotate: 0 })}><FilePlus aria-hidden size={16} /></button>
                <button type="button" title="Delete" aria-label={`Delete ${label(slot)}`} onClick={() => setSlots(slots.toSpliced(index, 1))}><Trash2 aria-hidden size={16} /></button>
              </div>
            </>
          )}
        </SortableGrid>
      )}
    >
      <p>{plural(slots.length, 'page')}. Drag pages by their handles to reorder them, and use the buttons under each page to turn, copy or delete it.</p>
      <button type="button" className="button quiet" onClick={() => setSlots([...slots].reverse())}>Reverse the order</button>
    </Workbench>
  )
}

export function Extract({ file }: ToolProps) {
  const picks = usePagePicks(file.pages)
  return (
    <Workbench
      action="Extract pages"
      disabled={!picks.text.trim()}
      stage={<PagePicker file={file} selected={picks.selected} onToggle={picks.toggle} mark="keep" />}
      run={async () => [pdfFile(`${baseName(file.name)}-extract.pdf`, await extractPages(file.bytes, parsePages(picks.text, file.pages)))]}
    >
      <PagesField label="Pages to keep" value={picks.text} onChange={picks.setText} hint="Click pages, or type ranges such as 1-3, 5. Typed pages are saved in the order you enter them." />
    </Workbench>
  )
}

export function Delete({ file }: ToolProps) {
  const picks = usePagePicks(file.pages)
  return (
    <Workbench
      action={picks.selected.size ? `Delete ${plural(picks.selected.size, 'page')}` : 'Delete pages'}
      disabled={!picks.text.trim()}
      stage={<PagePicker file={file} selected={picks.selected} onToggle={picks.toggle} mark="remove" />}
      run={async () => {
        const gone = new Set(parsePages(picks.text, file.pages))
        const kept = Array.from({ length: file.pages }, (_, i) => i).filter((i) => !gone.has(i))
        return [pdfFile(`${baseName(file.name)}-trimmed.pdf`, await arrangePages(file.bytes, kept.map((source) => ({ source, rotate: 0 }))))]
      }}
    >
      <PagesField label="Pages to delete" value={picks.text} onChange={picks.setText} hint="Click pages, or type ranges such as 1-3, 5." />
    </Workbench>
  )
}

export function Rotate({ file }: ToolProps) {
  const [angle, setAngle] = useState<'90' | '180' | '270'>('90')
  const picks = usePagePicks(file.pages)
  const all = new Set(Array.from({ length: file.pages }, (_, i) => i))
  return (
    <Workbench
      action="Rotate pages"
      stage={<PagePicker file={file} selected={picks.text.trim() ? picks.selected : all} onToggle={picks.toggle} mark={picks.text.trim() ? 'keep' : undefined} turn={Number(angle)} />}
      run={async () => [pdfFile(`${baseName(file.name)}-rotated.pdf`, await rotatePages(file.bytes, parsePages(picks.text, file.pages), Number(angle)))]}
    >
      <Choice label="Turn" value={angle} onChange={setAngle} options={[
        { value: '90', label: 'Right' }, { value: '270', label: 'Left' }, { value: '180', label: 'Upside down' },
      ]} />
      <PagesField value={picks.text} onChange={picks.setText} hint="Leave blank to turn every page, or click the pages to turn." />
    </Workbench>
  )
}

const MM = 72 / 25.4
export function CropTool({ file }: ToolProps) {
  const [trim, setTrim] = useState({ top: 10, right: 10, bottom: 10, left: 10 })
  const [pages, setPages] = useState('')
  const points = { top: trim.top * MM, right: trim.right * MM, bottom: trim.bottom * MM, left: trim.left * MM }
  const side = (key: keyof typeof trim, label: string) => (
    <Slider label={label} min={0} max={100} value={trim[key]} onChange={(value) => setTrim({ ...trim, [key]: value })} format={(v) => `${v} mm`} />
  )
  return (
    <Workbench
      action="Crop pages"
      stage={<LivePreview file={file} settings={trim} make={(page) => cropPages(page, [0], points)} />}
      run={async () => [pdfFile(`${baseName(file.name)}-cropped.pdf`, await cropPages(file.bytes, parsePages(pages, file.pages), points))]}
    >
      {side('top', 'Top')}{side('bottom', 'Bottom')}{side('left', 'Left')}{side('right', 'Right')}
      <PagesField value={pages} onChange={setPages} />
      <p className="hint">Cropping hides the margins but doesn’t delete what’s in them. To remove private content, use Redact PDF.</p>
    </Workbench>
  )
}

export function Sheet({ file }: ToolProps) {
  const [count, setCount] = useState<'2' | '4' | '6' | '9'>('2')
  const [border, setBorder] = useState(true)
  const [preview, setPreview] = useState<Uint8Array>()
  const perSheet = Number(count) as PerSheet
  useEffect(() => {
    let live = true
    const first = Array.from({ length: Math.min(perSheet, file.pages) }, (_, i) => i)
    void extractPages(file.bytes, first).then((bytes) => pagesPerSheet(bytes, perSheet, border)).then((bytes) => live && setPreview(bytes))
    return () => { live = false }
  }, [file, perSheet, border])
  const open = useRenderDoc(preview)
  return (
    <Workbench
      action="Make sheets"
      stage={<div className="preview">{open ? <PageCanvas open={open} index={0} width={open.sizes[0].width > open.sizes[0].height ? 620 : 460} /> : <p className="mat-note">Preparing the preview…</p>}</div>}
      run={async () => [pdfFile(`${baseName(file.name)}-${count}-per-sheet.pdf`, await pagesPerSheet(file.bytes, perSheet, border))]}
    >
      <Choice label="Pages on each sheet" value={count} onChange={setCount} options={(['2', '4', '6', '9'] as const).map((value) => ({ value, label: value }))} />
      <Check label="Draw a thin line around each page" checked={border} onChange={setBorder} />
      <p className="hint">{plural(file.pages, 'page')} will fit on {plural(Math.ceil(file.pages / perSheet), 'A4 sheet')}.</p>
    </Workbench>
  )
}
