import { Copy, FilePlus, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Check, Choice, NumberField, PagesField, Slider, TextField } from '../components/fields'
import { FileList } from '../components/FileList'
import { LivePreview } from '../components/LivePreview'
import { PageCanvas } from '../components/PageCanvas'
import { PagePicker } from '../components/PagePicker'
import { SortableGrid } from '../components/Sortable'
import { Workbench } from '../components/Workbench'
import { arrangePages, cropPages, extractPages, pagesPerSheet, rotatePages, splitPdf, type PageSlot, type PerSheet } from '../engine/pages'
import { openPdf } from '../engine/document'
import { cleanName, pagesWithText, splitBySize, toPdfs } from '../engine/extras'
import { mergeWithBookmarks, readBookmarks } from '../engine/outline'
import { formatPages, parsePages, parseRangeGroups } from '../engine/ranges'
import { baseName, pdfFile, UserError } from '../engine/types'
import { useRenderDoc } from '../state/hooks'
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
  const [mark, setMark] = useState(false)
  const pages = files.reduce((sum, file) => sum + file.pages, 0)
  return (
    <Workbench
      action="Merge files"
      disabled={files.length < 2}
      run={async () => [pdfFile('merged.pdf', await mergeWithBookmarks((await toPdfs(files)).map(({ name, bytes }) => ({ name: baseName(name), bytes })), mark))]}
      stage={<FileList files={files} />}
    >
      <p>{files.length < 2 ? 'Add at least one more PDF or image to merge.' : `${plural(files.length, 'file')}, ${plural(pages, 'page')} in total. Drag files by their handles to change the order.`}</p>
      <Check label="Add a bookmark for each file" checked={mark} onChange={setMark} />
    </Workbench>
  )
}

type SplitMode = 'ranges' | 'every' | 'size' | 'bookmarks' | 'text'
export function Split({ file }: ToolProps) {
  const [mode, setMode] = useState<SplitMode>('ranges')
  const [ranges, setRanges] = useState(file.pages > 1 ? `1, 2-${file.pages}` : '1')
  const [every, setEvery] = useState(1)
  const [size, setSize] = useState(10)
  const [text, setText] = useState('')
  const all = Array.from({ length: file.pages }, (_, i) => i)
  /** Starts a new file at each of these pages. */
  const cutAt = (starts: number[]) => {
    const cuts = [...new Set([0, ...starts])].sort((a, b) => a - b)
    return cuts.map((from, i) => all.slice(from, cuts[i + 1]))
  }
  return (
    <Workbench
      action="Split file"
      stage={<PagePicker file={file} selected={new Set()} />}
      run={async (progress) => {
        let parts: Uint8Array[]
        let names: string[] = []
        if (mode === 'size') parts = await splitBySize(file.bytes, size * 1024 * 1024, progress)
        else {
          let groups: number[][]
          if (mode === 'ranges') groups = parseRangeGroups(ranges, file.pages)
          else if (mode === 'every') groups = cutAt(all.filter((i) => i % every === 0))
          else if (mode === 'text') {
            if (!text.trim()) throw new UserError('Enter the text that each new file should start with.')
            const starts = await pagesWithText(file.bytes, text)
            if (starts.length === 0) throw new UserError(`No page contains “${text.trim()}”.`)
            groups = cutAt(starts)
          } else {
            const marks = readBookmarks(await openPdf(file.bytes)).filter((entry) => entry.level === 0)
            if (marks.length === 0) throw new UserError('This PDF has no bookmarks. Split it by page ranges instead.')
            groups = cutAt(marks.map((entry) => entry.page))
            names = groups.map(([first]) => cleanName(marks.find((entry) => entry.page === first)?.title ?? 'Start'))
          }
          parts = await splitPdf(file.bytes, groups)
        }
        const digits = String(parts.length).length
        return parts.map((bytes, i) => pdfFile(`${baseName(file.name)}-${String(i + 1).padStart(digits, '0')}${names[i] ? ` ${names[i]}` : ''}.pdf`, bytes))
      }}
    >
      <Choice label="How to split" value={mode} onChange={setMode} options={[
        { value: 'ranges', label: 'By page ranges', about: 'You choose where to cut' },
        { value: 'every', label: 'In equal parts', about: 'The same number of pages in each file' },
        { value: 'size', label: 'By file size', about: 'For email and upload limits' },
        { value: 'bookmarks', label: 'By bookmarks', about: 'One file for each chapter' },
        { value: 'text', label: 'By text', about: 'A new file wherever some words appear' },
      ]} />
      {mode === 'ranges' && <TextField label="Page ranges" value={ranges} onChange={setRanges} hint="Each comma starts a new file. 1-3, 4-6 makes two files." />}
      {mode === 'every' && <NumberField label="Pages in each file" min={1} max={file.pages} value={every} onChange={setEvery} />}
      {mode === 'size' && <NumberField label="Largest size, in MB" min={1} max={500} value={size} onChange={setSize} hint="A single page that is larger than this gets a file of its own." />}
      {mode === 'text' && <TextField label="Start a new file at" value={text} onChange={setText} placeholder="Invoice number" hint="Capital letters don’t matter." />}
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
