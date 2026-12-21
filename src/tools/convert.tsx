import { Copy, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Check, Choice, NumberField, PagesField, Select, Slider } from '../components/fields'
import { FileThumb } from '../components/FileThumb'
import { PagePicker } from '../components/PagePicker'
import { SortableGrid } from '../components/Sortable'
import { Workbench } from '../components/Workbench'
import { imagesToPdf, pdfToImages, pdfToText, pdfToWord, textToPdf, type PageSize } from '../engine/convert'
import { makeSearchable } from '../engine/ocr'
import { parsePages } from '../engine/ranges'
import type { FontName } from '../engine/text'
import { baseName, pdfFile } from '../engine/types'
import { useWorkspace } from '../state/workspace'
import { FONT_OPTIONS } from './mark'
import type { ToolProps } from './registry'

const NONE = new Set<number>()

export function FromImages({ files }: ToolProps) {
  const { reorder, remove } = useWorkspace()
  const [size, setSize] = useState<PageSize>('a4')
  const [margin, setMargin] = useState(24)
  return (
    <Workbench
      action="Make PDF"
      run={async (progress) => [pdfFile(files.length === 1 ? `${baseName(files[0].name)}.pdf` : 'images.pdf', await imagesToPdf(files, { size, margin }, progress))]}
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
      <Choice label="Page size" value={size} onChange={setSize} options={[
        { value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }, { value: 'fit', label: 'Same as image' },
      ]} />
      <Slider label="Margin" min={0} max={72} step={4} value={margin} onChange={setMargin} format={(v) => (v ? `${Math.round(v / 2.835)} mm` : 'None')} />
      <p className="hint">Each image gets its own page. Drag images by their handles to reorder them.</p>
    </Workbench>
  )
}

export function ToImages({ file }: ToolProps) {
  const [format, setFormat] = useState<'jpeg' | 'png'>('jpeg')
  const [dpi, setDpi] = useState<'96' | '150' | '300'>('150')
  const [pages, setPages] = useState('')
  return (
    <Workbench
      action="Save as images"
      stage={<PagePicker file={file} selected={NONE} />}
      run={(progress) => pdfToImages(file.bytes, file.name, parsePages(pages, file.pages), { format, dpi: Number(dpi) }, progress)}
    >
      <Choice label="Format" value={format} onChange={setFormat} options={[
        { value: 'jpeg', label: 'JPG', about: 'Smaller, best for photos' }, { value: 'png', label: 'PNG', about: 'Sharper, best for text and diagrams' },
      ]} />
      <Choice label="Quality" value={dpi} onChange={setDpi} options={[
        { value: '96', label: 'Screen' }, { value: '150', label: 'Good' }, { value: '300', label: 'Print' },
      ]} />
      <PagesField value={pages} onChange={setPages} />
    </Workbench>
  )
}

export function ToWord({ file }: ToolProps) {
  return (
    <Workbench
      action="Convert to Word"
      stage={<PagePicker file={file} selected={NONE} />}
      run={async (progress) => [{
        name: `${baseName(file.name)}.docx`,
        bytes: await pdfToWord(file.bytes, progress) as Uint8Array<ArrayBuffer>,
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }]}
    >
      <p>You’ll get the text, headings and paragraphs, ready to edit in Word or Google Docs.</p>
      <p className="hint">Images, columns and tables aren’t rebuilt: their text is included, but not their layout.</p>
    </Workbench>
  )
}

export function ToText({ file }: ToolProps) {
  const [text, setText] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    void pdfToText(file.bytes).then((pages) => setText(pages.join('\n\n').trim()), () => setText(''))
  }, [file])
  return (
    <Workbench
      action="Save as text file"
      disabled={!text}
      stage={
        <div className="preview">
          {text === null ? <p className="mat-note">Reading the text…</p>
            : text ? <textarea className="paper-text" readOnly aria-label="Text from the PDF" value={text} />
              : <p className="mat-note">This PDF has no selectable text. If it’s a scan, use Make scan searchable first.</p>}
        </div>
      }
      run={async () => [{ name: `${baseName(file.name)}.txt`, bytes: new TextEncoder().encode(text ?? ''), type: 'text/plain' }]}
    >
      {text && <p>{text.split(/\s+/).length.toLocaleString()} words found.</p>}
      <button type="button" className="button quiet" disabled={!text} onClick={async () => {
        await navigator.clipboard.writeText(text ?? '')
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }}><Copy aria-hidden /> {copied ? 'Copied' : 'Copy all text'}</button>
    </Workbench>
  )
}

export function FromText() {
  const [text, setText] = useState('')
  const [font, setFont] = useState<FontName>('serif')
  const [size, setSize] = useState(12)
  const [page, setPage] = useState<'a4' | 'letter'>('a4')
  return (
    <Workbench
      action="Make PDF"
      disabled={!text.trim()}
      stage={<div className="preview"><textarea className="paper-text" aria-label="Your text" placeholder="Type or paste your text here" value={text} onChange={(event) => setText(event.target.value)} /></div>}
      run={async () => [pdfFile('document.pdf', await textToPdf(text, { font, size, page, color: '#1a1a1a' }))]}
    >
      <Select label="Font" value={font} onChange={setFont} options={FONT_OPTIONS} />
      <NumberField label="Text size" min={6} max={48} value={size} onChange={setSize} />
      <Choice label="Page size" value={page} onChange={setPage} options={[{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }]} />
    </Workbench>
  )
}

export function Searchable({ file }: ToolProps) {
  const [skip, setSkip] = useState(true)
  const [count, setCount] = useState(0)
  return (
    <Workbench
      action="Recognize text"
      stage={<PagePicker file={file} selected={NONE} />}
      describe={() => `Text was added to ${count} ${count === 1 ? 'page' : 'pages'}. You can now search, select and copy it.`}
      run={async (progress) => {
        const result = await makeSearchable(file.bytes, skip, progress)
        setCount(result.recognized)
        return [pdfFile(`${baseName(file.name)}-searchable.pdf`, result.bytes)]
      }}
    >
      <p>Pages look the same, with selectable text added behind the picture.</p>
      <Check label="Skip pages that already have text" checked={skip} onChange={setSkip} />
      <p className="hint">Works on printed English. Expect a few seconds for each page.</p>
    </Workbench>
  )
}
