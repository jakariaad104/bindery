import { ArrowLeft, ArrowRight, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Check, Choice, NumberField, PagesField, Select, Slider, TextField } from '../components/fields'
import { FileList } from '../components/FileList'
import { LivePreview } from '../components/LivePreview'
import { PagePicker } from '../components/PagePicker'
import { Workbench } from '../components/Workbench'
import { openPdf } from '../engine/document'
import { cleanName, removeAnnotations, repairPdf, titleOf } from '../engine/extras'
import { fillForm } from '../engine/forms'
import { readBookmarks, setBookmarks, type Bookmark } from '../engine/outline'
import type { Paper } from '../engine/paper'
import { rotatePages } from '../engine/pages'
import { parsePages } from '../engine/ranges'
import { compressPdf, rasterizePdf } from '../engine/raster'
import { protectPdf, stripMetadata } from '../engine/security'
import { addPageNumbers, addWatermark, type Position } from '../engine/stamp'
import { straightenPages } from '../engine/straighten'
import { alternatePages, flipPages, resizePages, splitInHalf } from '../engine/transform'
import { baseName, pdfFile, UserError, type OutputFile } from '../engine/types'
import { formatSize } from '../state/download'
import type { ToolProps } from './registry'

const NONE = new Set<number>()
const MM = 72 / 25.4
export const PAPER_OPTIONS = [['a4', 'A4'], ['letter', 'Letter'], ['a3', 'A3'], ['a5', 'A5'], ['legal', 'Legal']] as const satisfies readonly (readonly [Paper, string])[]

export function Alternate({ files }: ToolProps) {
  const [reverse, setReverse] = useState(false)
  return (
    <Workbench action="Mix files" disabled={files.length < 2} stage={<FileList files={files} />}
      run={async () => [pdfFile('mixed.pdf', await alternatePages(files.map((file) => file.bytes), reverse))]}>
      <p>{files.length < 2 ? 'Add at least one more PDF.' : 'Takes the first page of each file, then the second of each, and so on.'}</p>
      <Check label="Take the second file from back to front" checked={reverse} onChange={setReverse} />
      <p className="hint">Use this when you’ve scanned all the fronts and then all the backs. The backs usually come out in reverse order.</p>
    </Workbench>
  )
}

export function Half({ file }: ToolProps) {
  const [cut, setCut] = useState<'vertical' | 'horizontal'>('vertical')
  const [second, setSecond] = useState(false)
  return (
    <Workbench action="Cut pages in half"
      stage={<LivePreview file={file} settings={[cut, second]} make={(page) => splitInHalf(page, cut, second)} />}
      run={async () => [pdfFile(`${baseName(file.name)}-halves.pdf`, await splitInHalf(file.bytes, cut, second))]}>
      <p>Turns each scan of an open book into two separate pages. The preview shows the first half.</p>
      <Choice label="Cut" value={cut} onChange={setCut} options={[{ value: 'vertical', label: 'Left and right' }, { value: 'horizontal', label: 'Top and bottom' }]} />
      <Check label={`Put the ${cut === 'vertical' ? 'right' : 'bottom'} half first`} checked={second} onChange={setSecond} />
    </Workbench>
  )
}

export function Resize({ file }: ToolProps) {
  const [paper, setPaper] = useState<Paper | 'same'>('a4')
  const [margin, setMargin] = useState(0)
  const [pages, setPages] = useState('')
  const size = paper === 'same' ? null : paper
  return (
    <Workbench action="Resize pages"
      stage={<LivePreview file={file} settings={[paper, margin]} make={(page) => resizePages(page, [0], size, margin * MM)} />}
      run={async () => [pdfFile(`${baseName(file.name)}-resized.pdf`, await resizePages(file.bytes, parsePages(pages, file.pages), size, margin * MM))]}>
      <Select label="Paper size" value={paper} onChange={setPaper} options={[...PAPER_OPTIONS, ['same', 'Keep the size, only add a margin']]} />
      <Slider label="Margin" min={0} max={50} value={margin} onChange={setMargin} format={(v) => (v ? `${v} mm` : 'None')} />
      <PagesField value={pages} onChange={setPages} />
    </Workbench>
  )
}

export function Flip({ file }: ToolProps) {
  const [direction, setDirection] = useState<'horizontal' | 'vertical'>('horizontal')
  const [pages, setPages] = useState('')
  return (
    <Workbench action="Flip pages" stage={<LivePreview file={file} settings={direction} make={(page) => flipPages(page, [0], direction)} />}
      run={async () => [pdfFile(`${baseName(file.name)}-flipped.pdf`, await flipPages(file.bytes, parsePages(pages, file.pages), direction))]}>
      <Choice label="Mirror" value={direction} onChange={setDirection} options={[{ value: 'horizontal', label: 'Left to right' }, { value: 'vertical', label: 'Top to bottom' }]} />
      <PagesField value={pages} onChange={setPages} />
    </Workbench>
  )
}

export function Straighten({ file }: ToolProps) {
  const [count, setCount] = useState(0)
  return (
    <Workbench action="Straighten pages" stage={<PagePicker file={file} selected={NONE} />}
      describe={() => (count ? `${count} ${count === 1 ? 'page was' : 'pages were'} straightened.` : 'Every page was already straight, so nothing changed.')}
      run={async (progress) => {
        const result = await straightenPages(file.bytes, progress)
        setCount(result.count)
        return [pdfFile(`${baseName(file.name)}-straight.pdf`, result.bytes)]
      }}>
      <p>Finds the angle of the text on each scanned page and turns it level. Tilts of up to 10 degrees can be fixed.</p>
    </Workbench>
  )
}

export function Bookmarks({ file }: ToolProps) {
  const [list, setList] = useState<(Bookmark & { id: string })[] | null>(null)
  useEffect(() => { void openPdf(file.bytes).then((doc) => setList(readBookmarks(doc).map((entry) => ({ ...entry, id: crypto.randomUUID() })))) }, [file])
  const change = (index: number, patch: Partial<Bookmark>) => list && setList(list.with(index, { ...list[index], ...patch }))
  return (
    <Workbench action="Save bookmarks" disabled={!list} stage={<PagePicker file={file} selected={NONE} />}
      run={async () => {
        if (list!.some((entry) => !entry.title.trim())) throw new UserError('Give every bookmark a title, or delete the empty ones.')
        return [pdfFile(`${baseName(file.name)}-bookmarks.pdf`, await setBookmarks(file.bytes, list!))]
      }}>
      <p>Bookmarks appear as a clickable table of contents beside the document.</p>
      <ol className="bookmarks">
        {list?.map((entry, index) => (
          <li key={entry.id} style={{ marginLeft: `${Math.min(entry.level, 4) * 0.9}rem` }}>
            <input aria-label={`Title of bookmark ${index + 1}`} value={entry.title} onChange={(event) => change(index, { title: event.target.value })} />
            <input aria-label={`Page of bookmark ${index + 1}`} type="number" min={1} max={file.pages} value={entry.page + 1}
              onChange={(event) => change(index, { page: Math.min(file.pages, Math.max(1, Number(event.target.value) || 1)) - 1 })} />
            <button type="button" aria-label={`Move bookmark ${index + 1} out a level`} disabled={entry.level === 0} onClick={() => change(index, { level: entry.level - 1 })}><ArrowLeft aria-hidden size={16} /></button>
            <button type="button" aria-label={`Move bookmark ${index + 1} in a level`} disabled={index === 0 || entry.level > list[index - 1].level} onClick={() => change(index, { level: entry.level + 1 })}><ArrowRight aria-hidden size={16} /></button>
            <button type="button" aria-label={`Delete bookmark ${index + 1}`} onClick={() => setList(list.toSpliced(index, 1))}><Trash2 aria-hidden size={16} /></button>
          </li>
        ))}
      </ol>
      <button type="button" className="button quiet" disabled={!list} onClick={() => setList([...list!, { id: crypto.randomUUID(), title: '', page: Math.min(file.pages - 1, list!.at(-1)?.page ?? 0), level: list!.at(-1)?.level ?? 0 }])}><Plus aria-hidden /> Add bookmark</button>
    </Workbench>
  )
}

const CORNERS = [['top-left', 'Top left'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right']] as const satisfies readonly (readonly [Position, string])[]

export function Bates({ files }: ToolProps) {
  const [prefix, setPrefix] = useState('DOC-')
  const [suffix, setSuffix] = useState('')
  const [start, setStart] = useState(1)
  const [digits, setDigits] = useState(6)
  const [position, setPosition] = useState<Position>('bottom-right')
  const options = (from: number) => ({ template: `${prefix}{n}${suffix}`, position, start: from, digits, margin: 24, font: 'mono' as const, size: 10, color: '#1a1a1a' })
  const pages = files.reduce((sum, file) => sum + file.pages, 0)
  return (
    <Workbench action="Add Bates numbers" stage={<FileList files={files} />}
      run={async () => {
        let next = start
        const results: OutputFile[] = []
        for (const file of files) {
          results.push(pdfFile(`${baseName(file.name)}-bates.pdf`, await addPageNumbers(file.bytes, Array.from({ length: file.pages }, (_, i) => i), options(next))))
          next += file.pages
        }
        return unique(results)
      }}>
      <p>Gives every page of every file its own number, running from one file into the next. Used for legal and business records.</p>
      <div className="pair"><TextField label="Before" value={prefix} onChange={setPrefix} /><TextField label="After" value={suffix} onChange={setSuffix} /></div>
      <div className="pair"><NumberField label="Start at" max={99_999_999} value={start} onChange={setStart} /><NumberField label="Digits" min={1} max={10} value={digits} onChange={setDigits} /></div>
      <Select label="Position" value={position} onChange={setPosition} options={CORNERS} />
      <p className="hint">From {prefix}{String(start).padStart(digits, '0')}{suffix} to {prefix}{String(start + pages - 1).padStart(digits, '0')}{suffix}.</p>
    </Workbench>
  )
}

export function CleanUp({ file }: ToolProps) {
  const [links, setLinks] = useState(false)
  const [count, setCount] = useState(0)
  return (
    <Workbench action="Remove markup" stage={<PagePicker file={file} selected={NONE} />}
      describe={() => (count ? `${count} ${count === 1 ? 'item was' : 'items were'} removed.` : 'There was no markup to remove.')}
      run={async () => {
        const result = await removeAnnotations(file.bytes, links)
        setCount(result.count)
        return [pdfFile(`${baseName(file.name)}-clean.pdf`, result.bytes)]
      }}>
      <p>Takes out comments, highlights, stamps and drawings that people added in a PDF app. Form fields stay.</p>
      <Check label="Remove links too" checked={links} onChange={setLinks} />
      <p className="hint">Highlights that were saved as part of the page can’t be told apart from the page itself, so they stay.</p>
    </Workbench>
  )
}

export function Repair({ file }: ToolProps) {
  return (
    <Workbench action="Rebuild file" stage={<PagePicker file={file} selected={NONE} />}
      describe={() => `All ${file.pages} pages opened correctly after the rebuild.`}
      run={async () => [pdfFile(`${baseName(file.name)}-repaired.pdf`, await repairPdf(file.bytes))]}>
      <p>Writes the file again from scratch with a new index. This helps when another app says a PDF is damaged or won’t open it.</p>
      <p className="hint">If a file is too damaged to read normally, Bindery saves what it can as pictures of the pages when you add it.</p>
    </Workbench>
  )
}

export function Rename({ files }: ToolProps) {
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    for (const file of files) void titleOf(file.bytes).then((title) => live && setNames((all) => ({ [file.id]: title || baseName(file.name), ...all })), () => {})
    return () => { live = false }
  }, [files])
  return (
    <Workbench action="Rename files" stage={<FileList files={files} />}
      run={async () => unique(files.map((file) => pdfFile(`${cleanName(names[file.id] ?? '') || baseName(file.name)}.pdf`, file.bytes)))}>
      <p>Suggests a name for each file from the largest text on its first page. Change any you don’t like.</p>
      {files.map((file) => <TextField key={file.id} label={file.name} value={names[file.id] ?? ''} placeholder="Reading…" onChange={(value) => setNames({ ...names, [file.id]: value })} />)}
    </Workbench>
  )
}

/** Adds a number to names that would otherwise overwrite each other. */
function unique(files: OutputFile[]): OutputFile[] {
  const seen = new Map<string, number>()
  return files.map((file) => {
    const count = (seen.get(file.name.toLowerCase()) ?? 0) + 1
    seen.set(file.name.toLowerCase(), count)
    return count > 1 ? { ...file, name: file.name.replace(/(\.[^.]+)$/, ` (${count})$1`) } : file
  })
}

type StepId = 'straighten' | 'right' | 'clean' | 'flatten' | 'a4' | 'numbers' | 'watermark' | 'gray' | 'compress' | 'strip' | 'password'
interface Options { watermark: string; password: string }
/** Listed in the order they run, so that later steps never undo earlier ones. */
const STEPS: { id: StepId; label: string; run: (bytes: Uint8Array, pages: number[], options: Options) => Promise<Uint8Array> }[] = [
  { id: 'straighten', label: 'Straighten scans', run: async (bytes) => (await straightenPages(bytes)).bytes },
  { id: 'right', label: 'Turn pages right', run: (bytes, pages) => rotatePages(bytes, pages, 90) },
  { id: 'clean', label: 'Remove comments and markup', run: async (bytes) => (await removeAnnotations(bytes, false)).bytes },
  { id: 'flatten', label: 'Flatten forms', run: (bytes) => fillForm(bytes, {}, true) },
  { id: 'a4', label: 'Resize to A4', run: (bytes, pages) => resizePages(bytes, pages, 'a4', 0) },
  { id: 'gray', label: 'Make grayscale', run: (bytes) => rasterizePdf(bytes, { dpi: 200, quality: 0.85, gray: true }) },
  { id: 'watermark', label: 'Add a watermark', run: (bytes, pages, { watermark }) => addWatermark(bytes, pages, { text: watermark, font: 'sans', bold: true, size: 64, color: '#c4321f', opacity: 0.2, angle: 45, tiled: false }) },
  { id: 'numbers', label: 'Add page numbers', run: (bytes, pages) => addPageNumbers(bytes, pages, { template: '{n}', position: 'bottom-center', start: 1, margin: 30, font: 'sans', size: 11, color: '#1a1a1a' }) },
  { id: 'compress', label: 'Compress', run: (bytes) => compressPdf(bytes, 'balanced') },
  { id: 'strip', label: 'Remove author and other details', run: (bytes) => stripMetadata(bytes) },
  { id: 'password', label: 'Add a password', run: (bytes, _pages, { password }) => protectPdf(bytes, { password, allowPrinting: true, allowCopying: true, allowEditing: true }) },
]

export function Batch({ files }: ToolProps) {
  const [chosen, setChosen] = useState<StepId[]>(['compress'])
  const [options, setOptions] = useState<Options>({ watermark: 'DRAFT', password: '' })
  const before = files.reduce((sum, file) => sum + file.bytes.length, 0)
  return (
    <Workbench action={`Process ${files.length} ${files.length === 1 ? 'file' : 'files'}`} disabled={chosen.length === 0} stage={<FileList files={files} />}
      describe={(results) => `${formatSize(before)} in, ${formatSize(results.reduce((sum, file) => sum + file.bytes.length, 0))} out.`}
      run={async (progress) => {
        if (chosen.includes('password') && !options.password) throw new UserError('Enter the password to use.')
        if (chosen.includes('watermark') && !options.watermark.trim()) throw new UserError('Enter the watermark text.')
        const steps = STEPS.filter((step) => chosen.includes(step.id))
        const results: OutputFile[] = []
        for (const [i, file] of files.entries()) {
          let { bytes } = file
          for (const [k, step] of steps.entries()) {
            progress((i + k / steps.length) / files.length, `${file.name}: ${step.label.toLowerCase()}`)
            bytes = await step.run(bytes, Array.from({ length: file.pages }, (_, page) => page), options)
          }
          results.push(pdfFile(`${baseName(file.name)}-done.pdf`, bytes))
        }
        return unique(results)
      }}>
      <p>Choose what to do to every file. Steps run from top to bottom.</p>
      {STEPS.map((step) => (
        <div key={step.id} className="step">
          <Check label={step.label} checked={chosen.includes(step.id)} onChange={(on) => setChosen(on ? [...chosen, step.id] : chosen.filter((id) => id !== step.id))} />
          {step.id === 'watermark' && chosen.includes('watermark') && <TextField label="Watermark text" value={options.watermark} onChange={(watermark) => setOptions({ ...options, watermark })} />}
          {step.id === 'password' && chosen.includes('password') && <TextField label="Password" type="password" autoComplete="new-password" value={options.password} onChange={(password) => setOptions({ ...options, password })} />}
        </div>
      ))}
    </Workbench>
  )
}
