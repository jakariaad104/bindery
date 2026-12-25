import type { PDFDocument } from '@cantoo/pdf-lib'
import {
  ArrowUpRight, CheckSquare, ChevronDownSquare, Circle, CircleDot, EyeOff, Highlighter, ImagePlus, Link2, MessageSquareText, MousePointer2, PaintBucket,
  Pencil, Redo2, ScanText, Signature, Slash, Square, Strikethrough, TextCursorInput, Trash2, Type, Underline, Undo2, WholeWord, type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Check, Choice, ColorField, Field, NumberField, Select, Slider, TextField } from '../components/fields'
import { PageCanvas } from '../components/PageCanvas'
import { Workbench } from '../components/Workbench'
import { applyItems, linkUrl, readLinks, type FieldKind, type Item } from '../engine/annotate'
import { editContent, readPageContent, type PageEdits } from '../engine/content'
import type { PageContent } from '../engine/content/page'
import { joinLines, type TextStyleChange } from '../engine/content/rewrite'
import { imageToPng } from '../engine/convert'
import { openPdf } from '../engine/document'
import { FAMILIES, type Family } from '../engine/fonts'
import { redactPdf } from '../engine/raster'
import { baseName, pdfFile, UserError } from '../engine/types'
import { useRenderDoc, type OpenDoc } from '../state/hooks'
import { registerFontFaces } from './editor/fontFaces'
import { imageBox, InlineText, Layer, moveItem, type NewItem } from './editor/Layer'
import { paragraphOf, textChangeFor, type Draft, type Mode, type Selection, type Style, type TextChange } from './editor/state'
import { useEditedPage, usePageContent } from './editor/usePage'
import type { ToolProps } from './registry'
import { SignaturePad } from './SignaturePad'

type Variant = 'edit' | 'sign' | 'redact' | 'form'
type Picture = { src: string; ratio: number; width: number }
interface ModeButton { mode: Mode; label: string; icon: LucideIcon }

const MODES: Record<Variant, ModeButton[]> = {
  edit: [
    { mode: 'select', label: 'Edit', icon: MousePointer2 }, { mode: 'text', label: 'Add text', icon: Type },
    { mode: 'highlight', label: 'Highlight', icon: Highlighter }, { mode: 'underline', label: 'Underline', icon: Underline },
    { mode: 'strike', label: 'Strike', icon: Strikethrough }, { mode: 'note', label: 'Comment', icon: MessageSquareText },
    { mode: 'link', label: 'Link', icon: Link2 }, { mode: 'ink', label: 'Draw', icon: Pencil }, { mode: 'line', label: 'Line', icon: Slash },
    { mode: 'arrow', label: 'Arrow', icon: ArrowUpRight }, { mode: 'rect', label: 'Box', icon: Square }, { mode: 'ellipse', label: 'Oval', icon: Circle },
    { mode: 'fill', label: 'White out', icon: PaintBucket },
  ],
  sign: [{ mode: 'select', label: 'Select', icon: MousePointer2 }, { mode: 'text', label: 'Text', icon: Type }],
  redact: [{ mode: 'redact', label: 'Cover', icon: EyeOff }, { mode: 'select', label: 'Select', icon: MousePointer2 }],
  form: [{ mode: 'select', label: 'Select', icon: MousePointer2 }],
}
const FIELDS: { field: FieldKind; label: string; icon: LucideIcon; w: number; h: number; name: string }[] = [
  { field: 'text', label: 'Text', icon: TextCursorInput, w: 180, h: 24, name: 'Text' },
  { field: 'multiline', label: 'Long text', icon: WholeWord, w: 260, h: 80, name: 'Notes' },
  { field: 'check', label: 'Checkbox', icon: CheckSquare, w: 16, h: 16, name: 'Checkbox' },
  { field: 'radio', label: 'Option', icon: CircleDot, w: 16, h: 16, name: 'Choice' },
  { field: 'choice', label: 'List', icon: ChevronDownSquare, w: 160, h: 24, name: 'List' },
  { field: 'signature', label: 'Signature', icon: Signature, w: 200, h: 50, name: 'Signature' },
]
const COLORS: Partial<Record<Mode, string>> = { highlight: '#ffe666', fill: '#ffffff', underline: '#c4321f', strike: '#c4321f', note: '#ffc62e' }
const FAMILY_OPTIONS = FAMILIES.map(({ id, label }) => [id, label] as const)

export const Edit = (props: ToolProps) => <Editor {...props} variant="edit" />
export const Sign = (props: ToolProps) => <Editor {...props} variant="sign" />
export const Redact = (props: ToolProps) => <Editor {...props} variant="redact" />
export const FormBuilder = (props: ToolProps) => <Editor {...props} variant="form" />

const EMPTY: Draft = { items: [], texts: [], images: [] }

function Editor({ file, variant }: ToolProps & { variant: Variant }) {
  const open = useRenderDoc(file.bytes)
  const [source, setSource] = useState<PDFDocument | null>(null)
  const [history, setHistory] = useState<{ past: Draft[]; draft: Draft; future: Draft[] }>({ past: [], draft: EMPTY, future: [] })
  const [mode, setMode] = useState<Mode>(variant === 'redact' ? 'redact' : 'select')
  const [selection, setSelection] = useState<Selection>(null)
  const [typing, setTyping] = useState<string | null>(null)
  const [picture, setPicture] = useState<Picture>()
  const [fieldKind, setFieldKind] = useState<FieldKind>('text')
  const [style, setStyle] = useState<Style>({ color: '#1b3fa0', width: 2, size: 14, font: 'arimo', bold: false, italic: false })
  const contents = useRef(new Map<number, PageContent>())
  const focusBox = useRef<HTMLTextAreaElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const { draft } = history
  const dirty = history.past.length > 0

  useEffect(registerFontFaces, [])
  useEffect(() => {
    if (variant !== 'edit') return
    let live = true
    void openPdf(file.bytes).then((doc) => {
      if (!live) return
      setSource(doc)
      const links = readLinks(doc).map((link): Item => ({ ...link, id: crypto.randomUUID(), kind: 'link' }))
      setHistory((state) => (state.past.length ? state : { ...state, draft: { ...state.draft, items: links } }))
    })
    return () => { live = false }
  }, [file, variant])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])

  const commit = (change: (draft: Draft) => Draft) => setHistory(({ past, draft: current }) => ({ past: [...past.slice(-99), current], draft: change(current), future: [] }))
  /** Updates without adding an undo step, for drags and typing already in progress. */
  const adjust = (change: (draft: Draft) => Draft) => setHistory((state) => ({ ...state, draft: change(state.draft) }))
  const undo = () => setHistory((state) => (state.past.length ? { past: state.past.slice(0, -1), draft: state.past.at(-1)!, future: [state.draft, ...state.future] } : state))
  const redo = () => setHistory((state) => (state.future.length ? { past: [...state.past, state.draft], draft: state.future[0], future: state.future.slice(1) } : state))

  const item = selection?.type === 'item' ? draft.items.find((entry) => entry.id === selection.id) : undefined
  const setItem = (id: string, patch: object) => (current: Draft): Draft => ({ ...current, items: current.items.map((entry) => (entry.id === id ? { ...entry, ...patch } as Item : entry)) })

  // Existing text

  const textSelected = selection?.type === 'text' ? selection : null
  const pageContent = textSelected ? contents.current.get(textSelected.page) : undefined
  const originalOf = (page: number, lines: number[]) => joinLines(lines.map((id) => contents.current.get(page)!.lines[id])).text

  /** Changes a line or paragraph, and forgets the change if nothing is different any more. */
  const withText = (page: number, lines: number[], patch: (change: TextChange) => Partial<TextChange>) => (current: Draft): Draft => {
    const original = originalOf(page, lines)
    const existing = textChangeFor(current, page, lines[0]) ?? { id: crypto.randomUUID(), page, lines, original, text: original, style: {}, dx: 0, dy: 0 }
    const next = { ...existing, ...patch(existing) }
    const others = current.texts.filter((entry) => entry.id !== existing.id && !(entry.page === page && entry.lines.some((line) => next.lines.includes(line))))
    const same = next.text === next.original && !next.dx && !next.dy && Object.keys(next.style).length === 0
    return { ...current, texts: same ? others : [...others, next] }
  }
  const change = textSelected && textChangeFor(draft, textSelected.page, textSelected.lines[0])
  const restyle = (patch: TextStyleChange) => textSelected && commit(withText(textSelected.page, textSelected.lines, (entry) => ({ style: { ...entry.style, ...patch } })))
  const currentText = () => (textSelected ? change?.text ?? originalOf(textSelected.page, textSelected.lines) : '')
  const finishTyping = () => {
    if (typing !== null && textSelected && typing !== currentText()) commit(withText(textSelected.page, textSelected.lines, () => ({ text: typing })))
    setTyping(null)
  }
  const setScope = (whole: boolean) => {
    if (!textSelected || !pageContent) return
    const { page, lines } = textSelected
    const next = whole ? paragraphOf(pageContent, lines[0]) : [lines[0]]
    if (whole && change) {
      // Carry the edited line into its paragraph
      const text = next.map((id) => textChangeFor(draft, page, id)?.text ?? pageContent.lines[id].text).join(' ')
      commit((current) => ({
        ...current,
        texts: [...current.texts.filter((entry) => entry.page !== page || !entry.lines.some((line) => next.includes(line))), { ...change, id: crypto.randomUUID(), lines: next, original: originalOf(page, next), text }],
      }))
    } else if (change) commit((current) => ({ ...current, texts: current.texts.filter((entry) => entry.id !== change.id) }))
    setSelection({ type: 'text', page, lines: next })
  }

  // Everything that can be selected

  const remove = () => {
    if (!selection) return
    if (selection.type === 'item') commit((current) => ({ ...current, items: current.items.filter((entry) => entry.id !== selection.id) }))
    if (selection.type === 'text') commit(withText(selection.page, selection.lines, () => ({ text: '' })))
    if (selection.type === 'image') commit(withImage(selection.page, selection.image, () => null))
    setSelection(null)
  }
  const withImage = (page: number, image: number, next: (box: { x: number; y: number; width: number; height: number }) => typeof box | null) => (current: Draft): Draft => {
    const box = imageBox(contents.current.get(page)!, current, page, image)
    if (!box) return current
    return { ...current, images: [...current.images.filter((entry) => entry.page !== page || entry.image !== image), { page, image, box: next(box) }] }
  }
  const move = (target: NonNullable<Selection>, dx: number, dy: number) => (current: Draft): Draft => {
    if (target.type === 'item') return { ...current, items: current.items.map((entry) => (entry.id === target.id ? moveItem(entry, dx, dy) : entry)) }
    if (target.type === 'text') return withText(target.page, target.lines, (entry) => ({ dx: entry.dx + dx, dy: entry.dy + dy }))(current)
    return withImage(target.page, target.image, (box) => ({ ...box, x: box.x + dx, y: box.y + dy }))(current)
  }
  const resize = (target: NonNullable<Selection>, dx: number, dy: number) => (current: Draft): Draft => {
    if (target.type === 'image') return withImage(target.page, target.image, (box) => { const width = Math.max(8, box.width + dx); return { ...box, width, height: width * (box.height / box.width) } })(current)
    if (target.type !== 'item') return current
    return {
      ...current,
      items: current.items.map((entry) => {
        if (entry.id !== target.id || !('w' in entry)) return entry
        const w = Math.max(8, entry.w + dx)
        return { ...entry, w, h: entry.kind === 'image' ? w * (entry.h / entry.w) : Math.max(8, entry.h + dy) }
      }),
    }
  }

  useEffect(() => { if (item?.kind === 'text' || item?.kind === 'note' || item?.kind === 'link') focusBox.current?.focus() }, [item?.id, item?.kind])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).matches('input, textarea, select')) return
      const command = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (command && (key === 'z' || key === 'y')) { event.preventDefault(); if (key === 'y' || event.shiftKey) redo(); else undo(); return }
      if (event.key === 'Escape') { setSelection(null); setPicture(undefined); if (variant !== 'redact') setMode('select') }
      if (!selection) return
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove() }
      if (event.key === 'Enter' && textSelected && !(event.target as HTMLElement).matches('button, a')) { event.preventDefault(); setTyping(currentText()) }
      const step = event.shiftKey ? 10 : 1
      const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]
      if (nudge) { event.preventDefault(); commit(move(selection, nudge[0], nudge[1])) }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  const choose = (next: Mode) => {
    setMode(next)
    setPicture(undefined)
    setSelection(null)
    const special = Object.values(COLORS)
    const color = COLORS[next] ?? (special.includes(style.color) ? '#1b3fa0' : style.color)
    setStyle({ ...style, color })
  }

  const placePicture = (next: Picture) => { setPicture(next); setMode('image'); setSelection(null) }
  const pickImage = async (chosen: File) => {
    const src = await readPicture(chosen)
    const image = new Image()
    image.src = src
    await image.decode()
    const ratio = image.naturalHeight / image.naturalWidth
    if (selection?.type !== 'image') return placePicture({ src, ratio, width: 200 })
    // Swap the selected image for the new one, in the same place
    const { page } = selection
    const box = imageBox(contents.current.get(page)!, draft, page, selection.image)!
    const id = crypto.randomUUID()
    commit((current) => {
      const next = withImage(page, selection.image, () => null)(current)
      return { ...next, items: [...next.items, { id, page, kind: 'image', x: box.x, y: box.y, w: box.width, h: box.width * ratio, src }] }
    })
    setSelection({ type: 'item', id })
  }

  const create = (page: number, made: NewItem) => {
    const id = crypto.randomUUID()
    commit((current) => ({ ...current, items: [...current.items, { ...made, id, page } as Item] }))
    // Marks and drawings are usually made several at a time, so their tools stay on.
    if (['ink', 'redact', 'highlight'].includes(made.kind) || mode === 'underline' || mode === 'strike') return
    setSelection({ type: 'item', id })
    setMode('select')
    setPicture(undefined)
  }
  const place = (page: number, width: number, x: number, y: number) => {
    if (mode === 'text') create(page, { kind: 'text', x, y: y - style.size * 0.6, text: '', size: style.size, color: style.color, font: style.font, bold: style.bold, italic: style.italic })
    else if (mode === 'note') create(page, { kind: 'note', x, y, text: '', color: COLORS.note! })
    else if (mode === 'image' && picture) {
      const w = Math.min(picture.width, width * 0.8)
      create(page, { kind: 'image', x: x - w / 2, y: y - (w * picture.ratio) / 2, w, h: w * picture.ratio, src: picture.src })
    } else if (mode === 'field') {
      const kind = FIELDS.find((entry) => entry.field === fieldKind)!
      const last = draft.items.findLast((entry) => entry.kind === 'field' && entry.field === 'radio')
      const count = draft.items.filter((entry) => entry.kind === 'field' && entry.field === fieldKind).length + 1
      const name = fieldKind === 'radio' && last?.kind === 'field' ? last.name : `${kind.name} ${count}`
      create(page, { kind: 'field', x, y: y - kind.h / 2, w: kind.w, h: kind.h, field: fieldKind, name, options: fieldKind === 'radio' ? [`Option ${count}`] : fieldKind === 'choice' ? ['First', 'Second'] : [] })
    }
  }

  async function save(progress: Parameters<typeof redactPdf>[2]) {
    const done = draft.items.filter((entry) => (entry.kind !== 'text' && entry.kind !== 'note') || entry.text.trim())
    if (variant === 'redact') {
      return redactPdf(file.bytes, done.flatMap((entry) => ('w' in entry ? [{ page: entry.page, box: { x: entry.x, y: entry.y, width: entry.w, height: entry.h } }] : [])), progress)
    }
    const links = done.filter((entry) => entry.kind === 'link')
    if (links.some((link) => 'url' in link.to && !linkUrl(link.to.url))) throw new UserError('One of your links has no valid address yet. Select it to finish or delete it.')
    const ready = done.map((entry): Item => (entry.kind === 'link' && 'url' in entry.to ? { ...entry, to: { url: linkUrl(entry.to.url)! } } : entry))
    return applyItems(await editContent(file.bytes, pageEdits(draft)), ready, { replaceLinks: variant === 'edit' })
  }

  const suffix = { edit: 'edited', sign: 'signed', redact: 'redacted', form: 'form' }[variant]
  const selectedImage = selection?.type === 'image'

  return (
    <Workbench
      action={{ edit: 'Save changes', sign: 'Save signed PDF', redact: 'Redact permanently', form: 'Save form' }[variant]}
      disabled={!dirty && typing === null}
      run={async (progress) => [pdfFile(`${baseName(file.name)}-${suffix}.pdf`, await save(progress))]}
      stage={
        <div className="editor">
          <div className="toolbar" role="toolbar" aria-label="Editing tools">
            {MODES[variant].map((entry) => <Tool key={entry.mode} icon={entry.icon} label={entry.label} active={mode === entry.mode} onClick={() => choose(entry.mode)} />)}
            {variant === 'edit' && <Tool icon={ImagePlus} label="Image" active={mode === 'image'} onClick={() => imageInput.current?.click()} />}
            {variant === 'form' && FIELDS.map((entry) => (
              <Tool key={entry.field} icon={entry.icon} label={entry.label} active={mode === 'field' && fieldKind === entry.field} onClick={() => { choose('field'); setFieldKind(entry.field) }} />
            ))}
            <span className="gap" />
            <Tool icon={Undo2} label="Undo" disabled={!history.past.length} onClick={undo} />
            <Tool icon={Redo2} label="Redo" disabled={!history.future.length} onClick={redo} />
            <input ref={imageInput} data-testid="image-input" type="file" accept="image/*" hidden onChange={(event) => {
              const chosen = event.target.files?.[0]
              if (chosen) void pickImage(chosen)
              event.target.value = ''
            }} />
          </div>
          {!open && <p className="mat-note">Opening pages…</p>}
          <div className="editor-pages">
            {open?.sizes.map((size, index) => (
              <EditorPage
                key={index} bytes={file.bytes} source={source} open={open} index={index} draft={draft} mode={mode} selection={selection} style={style}
                typing={textSelected?.page === index ? typing : null} onTyping={setTyping} onTyped={finishTyping}
                onContent={(content) => contents.current.set(index, content)}
                onSelect={setSelection} onEditText={() => setTyping(currentText())}
                onMoveStart={() => commit((current) => current)}
                onMove={(target, dx, dy) => adjust(move(target, dx, dy))} onResize={(target, dx, dy) => adjust(resize(target, dx, dy))}
                onCreate={(made) => create(index, made)} onPlace={(x, y) => place(index, size.width, x, y)}
              />
            ))}
          </div>
        </div>
      }
    >
      {variant === 'sign' && !item && <SignaturePad onReady={(src, ratio) => placePicture({ src, ratio, width: 180 })} />}
      {picture && <p className="callout">Click the page where you want to place it.</p>}

      {textSelected && pageContent && (() => {
        const line = pageContent.lines[textSelected.lines[0]]
        const face = { ...line.face, ...change?.style }
        const several = paragraphOf(pageContent, textSelected.lines[0]).length > 1 || textSelected.lines.length > 1
        return (
          <>
            <button type="button" className="button" onClick={() => setTyping(currentText())}>Change the words</button>
            {several && <Choice label="Change" value={textSelected.lines.length > 1 ? 'paragraph' : 'line'} onChange={(value) => setScope(value === 'paragraph')}
              options={[{ value: 'line', label: 'This line' }, { value: 'paragraph', label: 'Paragraph' }]} />}
            <Select label="Font" value={change?.style.family ?? ''} onChange={(family) => family && restyle({ family: family as Family })}
              options={[['', `Original${line.fontName ? ` (${line.fontName})` : ''}`], ...FAMILY_OPTIONS] as [string, string][]} />
            <div className="pair">
              <NumberField label="Size" min={4} max={200} value={Math.round((change?.style.size ?? line.size) * 10) / 10} onChange={(size) => restyle({ size })} />
              <ColorField label="Color" value={change?.style.color ?? line.color} onChange={(color) => restyle({ color })} />
            </div>
            <div className="row">
              <Check label="Bold" checked={face.bold} onChange={(bold) => restyle({ bold })} />
              <Check label="Italic" checked={face.italic} onChange={(italic) => restyle({ italic })} />
            </div>
            {change && <button type="button" className="button quiet" onClick={() => { commit((current) => ({ ...current, texts: current.texts.filter((entry) => entry.id !== change.id) })); setSelection({ ...textSelected, lines: [textSelected.lines[0]] }) }}><Undo2 aria-hidden /> Put the original back</button>}
            <button type="button" className="button quiet" onClick={remove}><Trash2 aria-hidden /> Delete this text</button>
            <p className="hint">Drag the text to move it. Press Shift and Enter for a new line.</p>
          </>
        )
      })()}

      {selectedImage && (
        <>
          <p>Drag the image to move it, or its corner to resize it.</p>
          <button type="button" className="button" onClick={() => imageInput.current?.click()}><ImagePlus aria-hidden /> Replace image</button>
          <button type="button" className="button quiet" onClick={remove}><Trash2 aria-hidden /> Delete image</button>
        </>
      )}

      {item && <ItemSettings item={item} pages={file.pages} box={focusBox} onChange={(patch, step) => {
        ;(step ? commit : adjust)(setItem(item.id, patch))
        if (item.kind === 'text') setStyle({ ...style, ...pick(patch) })
      }} onRemove={remove} />}

      {!selection && !picture && (
        <>
          {variant === 'edit' && mode === 'select' && (
            <>
              <p>Click any text or image on the page to change it.</p>
              <FindReplace bytes={file.bytes} open={open} source={source} draft={draft} onReplace={(texts) => commit((current) => ({ ...current, texts }))} contents={contents.current} />
            </>
          )}
          {mode === 'text' && <p>Click the page where the text should start.</p>}
          {mode === 'note' && <p>Click the page where the comment should go.</p>}
          {mode === 'link' && <p>Drag over the words or picture that should be a link.</p>}
          {variant === 'form' && <p>{mode === 'field' ? 'Click the page where the field should go.' : 'Choose a kind of field above the page, then click where it should go.'}</p>}
          {['highlight', 'underline', 'strike', 'ink', 'line', 'arrow', 'rect', 'ellipse', 'fill'].includes(mode) && (
            <>
              <p>{['highlight', 'underline', 'strike'].includes(mode) ? 'Drag across the text.' : 'Drag on the page to draw.'}</p>
              <ColorField label="Color" value={style.color} onChange={(color) => setStyle({ ...style, color })} />
              {['ink', 'line', 'arrow', 'rect', 'ellipse'].includes(mode) && <Slider label="Thickness" min={0.5} max={16} step={0.5} value={style.width} onChange={(width) => setStyle({ ...style, width })} />}
              {mode === 'fill' && <p className="hint">This only hides what’s under it. To remove text for good, use Edit and delete it. For anything private, use <a href="#/redact">Redact PDF</a>.</p>}
            </>
          )}
          {variant === 'redact' && (
            <>
              <p>{draft.items.length === 0 ? 'Drag over anything you want to remove.' : `${draft.items.length} ${draft.items.length === 1 ? 'area' : 'areas'} covered.`}</p>
              <p className="hint">Every page is rebuilt as a picture, so the covered content can’t be recovered. Text on the pages can’t be selected afterwards.</p>
            </>
          )}
        </>
      )}
      {variant === 'sign' && <p className="hint">This adds a picture of your signature. It isn’t a certificate-based digital signature.</p>}
    </Workbench>
  )
}

const pick = (patch: object) => Object.fromEntries(Object.entries(patch).filter(([key]) => ['size', 'color', 'font', 'bold', 'italic'].includes(key)))

function pageEdits(draft: Draft): Map<number, PageEdits> {
  const edits = new Map<number, PageEdits>()
  const at = (page: number) => {
    if (!edits.has(page)) edits.set(page, { text: [], images: [] })
    return edits.get(page)!
  }
  for (const { page, lines, text, style, dx, dy } of draft.texts) at(page).text.push({ lines, text, style, dx, dy })
  for (const { page, image, box } of draft.images) at(page).images.push({ image, box })
  return edits
}

async function readPicture(chosen: File): Promise<string> {
  const png = await imageToPng({ name: chosen.name, bytes: new Uint8Array(await chosen.arrayBuffer()), type: chosen.type })
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.readAsDataURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
  })
}

type PageProps = Omit<Parameters<typeof Layer>[0], 'size' | 'page' | 'content'> & {
  bytes: Uint8Array; source: PDFDocument | null; open: OpenDoc; index: number
  typing: string | null; onTyping: (text: string) => void; onTyped: () => void; onContent: (content: PageContent) => void
}

function EditorPage({ bytes, source, open, index, typing, onTyping, onTyped, onContent, ...layer }: PageProps) {
  const [near, setNear] = useState(false)
  const content = usePageContent(source, open, index, near)
  useEffect(() => { if (content) onContent(content) }, [content])
  const edited = useEditedPage(bytes, index, pageEdits(layer.draft).get(index) ?? NO_EDITS)
  const size = open.sizes[index]
  const { selection } = layer
  const scanned = content && layer.mode === 'select' && content.lines.length === 0 && content.images.some((image) => image.box.width * image.box.height > size.width * size.height * 0.5)
  return (
    <div className="editor-page">
      {edited.error && <p className="error" role="alert">{edited.error}</p>}
      {scanned && <p className="scan-note"><ScanText aria-hidden size={18} /> This page is a picture, such as a scan, so its words can’t be edited. You can still white them out and add new text.</p>}
      <PageCanvas open={edited.open ?? open} index={edited.open ? 0 : index} width={760} onNear={() => setNear(true)}>
        <Layer {...layer} size={size} page={index} content={content} />
        {typing !== null && content && selection?.type === 'text' && selection.page === index && (
          <InlineText content={content} draft={layer.draft} page={index} lines={selection.lines} size={size} value={typing} onChange={onTyping} onDone={onTyped} />
        )}
      </PageCanvas>
    </div>
  )
}
const NO_EDITS: PageEdits = { text: [], images: [] }

function ItemSettings({ item, pages, box, onChange, onRemove }: {
  item: Item; pages: number; box: React.RefObject<HTMLTextAreaElement | null>; onChange: (patch: object, step?: boolean) => void; onRemove: () => void
}) {
  return (
    <>
      {item.kind === 'text' && (
        <>
          <Field label="Text">{(id) => <textarea id={id} ref={box} rows={3} value={item.text} onChange={(event) => onChange({ text: event.target.value })} />}</Field>
          <Select label="Font" value={item.font} onChange={(font) => onChange({ font }, true)} options={FAMILY_OPTIONS} />
          <div className="pair">
            <NumberField label="Size" min={4} max={200} value={item.size} onChange={(size) => onChange({ size })} />
            <ColorField label="Color" value={item.color} onChange={(color) => onChange({ color })} />
          </div>
          <div className="row">
            <Check label="Bold" checked={item.bold} onChange={(bold) => onChange({ bold }, true)} />
            <Check label="Italic" checked={item.italic} onChange={(italic) => onChange({ italic }, true)} />
          </div>
        </>
      )}
      {item.kind === 'note' && (
        <>
          <Field label="Comment" hint="Readers see this when they open the comment in their PDF app.">{(id) => <textarea id={id} ref={box} rows={4} value={item.text} onChange={(event) => onChange({ text: event.target.value })} />}</Field>
          <ColorField label="Color" value={item.color} onChange={(color) => onChange({ color })} />
        </>
      )}
      {item.kind === 'link' && (
        <>
          <Choice label="Link to" value={'url' in item.to ? 'url' : 'page'} onChange={(kind) => onChange({ to: kind === 'url' ? { url: '' } : { page: 0 } }, true)}
            options={[{ value: 'url', label: 'Web or email' }, { value: 'page', label: 'A page' }]} />
          {'url' in item.to
            ? <TextField label="Address" placeholder="example.com" value={item.to.url} onChange={(url) => onChange({ to: { url } })} hint="A web address, an email address or a phone number." />
            : <NumberField label="Page" min={1} max={pages} value={item.to.page + 1} onChange={(page) => onChange({ to: { page: page - 1 } })} />}
        </>
      )}
      {item.kind === 'field' && (
        <>
          <TextField label={item.field === 'radio' ? 'Question name' : 'Field name'} value={item.name} onChange={(name) => onChange({ name })}
            hint={item.field === 'radio' ? 'Options with the same question name belong together. Only one can be picked.' : undefined} />
          {item.field === 'radio' && <TextField label="This option" value={item.options[0] ?? ''} onChange={(option) => onChange({ options: [option] })} />}
          {item.field === 'choice' && <Field label="Choices, one per line">{(id) => <textarea id={id} rows={4} value={item.options.join('\n')} onChange={(event) => onChange({ options: event.target.value.split('\n') })} />}</Field>}
          {item.field === 'signature' && <p className="hint">Some PDF apps can sign this field. Web browsers don’t show it yet.</p>}
        </>
      )}
      {'width' in item && ['ink', 'line', 'rect', 'ellipse', 'highlight', 'fill'].includes(item.kind) && <ColorField label="Color" value={item.color} onChange={(color) => onChange({ color })} />}
      {(item.kind === 'line' || item.kind === 'rect' || item.kind === 'ellipse' || item.kind === 'ink') && <Slider label="Thickness" min={0.5} max={16} step={0.5} value={item.width} onChange={(width) => onChange({ width })} />}
      {(item.kind === 'rect' || item.kind === 'ellipse') && (
        <>
          <Check label="Fill the shape" checked={Boolean(item.inside)} onChange={(on) => onChange({ inside: on ? '#ffffff' : undefined }, true)} />
          {item.inside && <ColorField label="Fill color" value={item.inside} onChange={(inside) => onChange({ inside })} />}
        </>
      )}
      <button type="button" className="button quiet" onClick={onRemove}><Trash2 aria-hidden /> Delete this</button>
    </>
  )
}

function FindReplace({ bytes, open, source, draft, contents, onReplace }: {
  bytes: Uint8Array; open: OpenDoc | null; source: PDFDocument | null; draft: Draft; contents: Map<number, PageContent>; onReplace: (texts: TextChange[]) => void
}) {
  const [find, setFind] = useState('')
  const [replacement, setReplacement] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [status, setStatus] = useState('')
  useEffect(() => setStatus(''), [bytes, find])

  async function run() {
    if (!open || !source || !find.trim()) return
    setStatus('Looking…')
    const pattern = new RegExp(find.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), matchCase ? 'gu' : 'giu')
    let count = 0
    const swap = (text: string) => text.replace(pattern, () => { count++; return replacement })
    let texts = draft.texts.map((change) => ({ ...change, text: swap(change.text) }))
    for (let page = 0; page < open.sizes.length; page++) {
      const content = contents.get(page) ?? await readPageContent(source, open.doc, page)
      contents.set(page, content)
      for (const line of content.lines) {
        if (textChangeFor(draft, page, line.id)) continue
        const text = swap(line.text)
        if (text !== line.text) texts = [...texts, { id: crypto.randomUUID(), page, lines: [line.id], original: line.text, text, style: {}, dx: 0, dy: 0 }]
      }
    }
    if (count) onReplace(texts)
    setStatus(count ? `Replaced ${count} ${count === 1 ? 'time' : 'times'}. Undo puts them back.` : `“${find.trim()}” wasn’t found.`)
  }

  return (
    <fieldset className="find">
      <legend>Find and replace</legend>
      <TextField label="Find" value={find} onChange={setFind} />
      <TextField label="Replace with" value={replacement} onChange={setReplacement} />
      <Check label="Match capital letters" checked={matchCase} onChange={setMatchCase} />
      <button type="button" className="button" disabled={!find.trim() || !source} onClick={() => void run()}>Replace all</button>
      <p className="hint" role="status">{status}</p>
    </fieldset>
  )
}

function Tool({ icon: Icon, label, active, disabled, onClick }: { icon: LucideIcon; label: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={active} disabled={disabled} onClick={onClick}>
      <Icon aria-hidden size={19} strokeWidth={1.8} /><span>{label}</span>
    </button>
  )
}
