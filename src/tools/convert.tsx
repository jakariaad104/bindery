import { Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Check, Choice, NumberField, PagesField, Select, Slider } from '../components/fields'
import { FileList } from '../components/FileList'
import { PagePicker } from '../components/PagePicker'
import { Workbench } from '../components/Workbench'
import { imagesToPdf, pdfToImages, pdfToText, pdfToWord, textToPdf, type PageSize } from '../engine/convert'
import { extractImages, pdfToSlides, pdfToTables } from '../engine/extras'
import { LANGUAGES, makeSearchable, type Language } from '../engine/ocr'
import type { Paper } from '../engine/paper'
import { parsePages } from '../engine/ranges'
import { FAMILIES, type Family } from '../engine/fonts'
import type { FontName } from '../engine/text'
import { baseName, pdfFile, UserError } from '../engine/types'
import { FONT_OPTIONS } from './mark'
import { PAPER_OPTIONS } from './more'
import type { ToolProps } from './registry'

const NONE = new Set<number>()

export function FromImages({ files }: ToolProps) {
  const [size, setSize] = useState<PageSize>('a4')
  const [margin, setMargin] = useState(24)
  return (
    <Workbench
      action="Make PDF"
      run={async (progress) => [pdfFile(files.length === 1 ? `${baseName(files[0].name)}.pdf` : 'images.pdf', await imagesToPdf(files, { size, margin }, progress))]}
      stage={<FileList files={files} />}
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
  const [language, setLanguage] = useState<Language>('eng')
  const [skip, setSkip] = useState(true)
  const [count, setCount] = useState(0)
  return (
    <Workbench
      action="Recognize text"
      stage={<PagePicker file={file} selected={NONE} />}
      describe={() => `Text was added to ${count} ${count === 1 ? 'page' : 'pages'}. You can now search, select and copy it.`}
      run={async (progress) => {
        const result = await makeSearchable(file.bytes, language, skip, progress)
        setCount(result.recognized)
        return [pdfFile(`${baseName(file.name)}-searchable.pdf`, result.bytes)]
      }}
    >
      <p>Pages look the same, with selectable text added behind the picture.</p>
      <Select label="Language of the text" value={language} onChange={setLanguage} options={LANGUAGES} />
      <Check label="Skip pages that already have text" checked={skip} onChange={setSkip} />
      <p className="hint">Works on printed text. Expect a few seconds for each page.</p>
    </Workbench>
  )
}

export function ToExcel({ file }: ToolProps) {
  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx')
  return (
    <Workbench action={format === 'xlsx' ? 'Convert to Excel' : 'Convert to CSV'} stage={<PagePicker file={file} selected={NONE} />}
      run={async (progress) => [await pdfToTables(file.bytes, file.name, format, progress)]}>
      <Choice label="Format" value={format} onChange={setFormat} options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }]} />
      <p>Rows and columns are worked out from where the text sits on the page. {format === 'xlsx' ? 'Each page becomes a sheet.' : 'Pages follow each other in one file.'}</p>
      <p className="hint">Works best on tables with clear gaps between columns. Check the result if cells are merged or tightly packed.</p>
    </Workbench>
  )
}

export function ToSlides({ file }: ToolProps) {
  return (
    <Workbench action="Convert to PowerPoint" stage={<PagePicker file={file} selected={NONE} />}
      run={async (progress) => [{ name: `${baseName(file.name)}.pptx`, bytes: await pdfToSlides(file.bytes, progress) as Uint8Array<ArrayBuffer>, type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }]}>
      <p>Each page becomes a slide. The text can be edited, and everything else on the page is kept as the background.</p>
      <p className="hint">Each line of text is its own text box.</p>
    </Workbench>
  )
}

export function Pictures({ file }: ToolProps) {
  return (
    <Workbench action="Extract images" stage={<PagePicker file={file} selected={NONE} />} run={(progress) => extractImages(file.bytes, file.name, progress)}>
      <p>Saves every picture in the PDF as a separate PNG, at its full size.</p>
    </Workbench>
  )
}

/** Turns Word documents and saved web pages into PDFs. */
export function FromDocument() {
  const [source, setSource] = useState<File | null>(null)
  const [html, setHtml] = useState('')
  const [paper, setPaper] = useState<Paper>('a4')
  const [family, setFamily] = useState<Family>('carlito')
  const [size, setSize] = useState(11)
  const [problem, setProblem] = useState('')

  async function pick(chosen: File | undefined) {
    if (!chosen) return
    setProblem('')
    try {
      if (/\.docx$/i.test(chosen.name)) {
        const { default: mammoth } = await import('mammoth')
        const { value } = await mammoth.convertToHtml({ arrayBuffer: await chosen.arrayBuffer() }, { styleMap: ['u => u', 'strike => s'] })
        setHtml(value)
      } else if (/\.x?html?$/i.test(chosen.name)) setHtml(await chosen.text())
      else return setProblem('Choose a Word document ending in .docx, or a web page saved as .html. For an old .doc file, open it in Word and save it as .docx first.')
      setSource(chosen)
    } catch {
      setProblem('That document couldn’t be read. It may be damaged or have a password.')
    }
  }

  return (
    <Workbench action="Make PDF" disabled={!source}
      run={async () => {
        const { flowToPdf, readHtml } = await import('../engine/flow')
        const blocks = readHtml(html, size)
        if (blocks.length === 0) throw new UserError('There’s nothing to print in that document.')
        return [pdfFile(`${baseName(source!.name)}.pdf`, await flowToPdf(blocks, { paper, family }))]
      }}
      stage={
        <div className="preview">
          <label className="dropzone file-drop">
            <p>{source ? source.name : 'Choose a Word or web page file'}</p>
            <span className="button primary">{source ? 'Choose another' : 'Choose a file'}</span>
            <input type="file" data-testid="document-input" className="visually-hidden" accept=".docx,.html,.htm" onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = '' }} />
          </label>
          {problem && <p className="error" role="alert">{problem}</p>}
        </div>
      }>
      <Select label="Font" value={family} onChange={setFamily} options={FAMILIES.map(({ id, label }) => [id, label] as const)} />
      <div className="pair">
        <NumberField label="Text size" min={6} max={24} value={size} onChange={setSize} />
        <Select label="Paper size" value={paper} onChange={setPaper} options={PAPER_OPTIONS} />
      </div>
      <p className="hint">Headings, lists, tables, links and pictures are kept, in a clean layout. Page headers, columns and exact positions aren’t. For an identical copy, use Save as PDF in Word.</p>
    </Workbench>
  )
}
