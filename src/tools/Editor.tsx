import {
  Circle, EyeOff, Highlighter, ImagePlus, MousePointer2, Pencil, Redo2, Signature, Slash, Square, Trash2, Type, Undo2, PaintBucket, type LucideIcon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Check, ColorField, Field, Select, Slider } from '../components/fields'
import { PageCanvas } from '../components/PageCanvas'
import { Workbench } from '../components/Workbench'
import { applyItems, inkPath, LINE_HEIGHT, type Item, type ItemKind } from '../engine/annotate'
import { imageToPng } from '../engine/convert'
import { redactPdf } from '../engine/raster'
import { CSS_FONTS } from '../engine/text'
import { baseName, pdfFile } from '../engine/types'
import { useRenderDoc, type PageSize } from '../state/hooks'
import { FONT_OPTIONS } from './mark'
import type { ToolProps } from './registry'
import { SignaturePad } from './SignaturePad'

type Mode = 'select' | ItemKind
type Picture = { src: string; ratio: number; width: number }
const MODES: { mode: Mode; label: string; icon: LucideIcon }[] = [
  { mode: 'select', label: 'Select', icon: MousePointer2 },
  { mode: 'text', label: 'Text', icon: Type },
  { mode: 'highlight', label: 'Highlight', icon: Highlighter },
  { mode: 'ink', label: 'Draw', icon: Pencil },
  { mode: 'line', label: 'Line', icon: Slash },
  { mode: 'rect', label: 'Box', icon: Square },
  { mode: 'ellipse', label: 'Oval', icon: Circle },
  { mode: 'fill', label: 'Solid box', icon: PaintBucket },
]

export const Edit = (props: ToolProps) => <Editor {...props} variant="edit" />
export const Sign = (props: ToolProps) => <Editor {...props} variant="sign" />
export const Redact = (props: ToolProps) => <Editor {...props} variant="redact" />

function Editor({ file, variant }: ToolProps & { variant: 'edit' | 'sign' | 'redact' }) {
  const open = useRenderDoc(file.bytes)
  const [history, setHistory] = useState<{ past: Item[][]; items: Item[]; future: Item[][] }>({ past: [], items: [], future: [] })
  const [mode, setMode] = useState<Mode>(variant === 'redact' ? 'redact' : 'select')
  const [selectedId, setSelectedId] = useState<string>()
  const [picture, setPicture] = useState<Picture>()
  const [style, setStyle] = useState({ color: '#1b3fa0', width: 2, size: 16, font: 'sans' as const, bold: false })
  const textBox = useRef<HTMLTextAreaElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const { items } = history
  const selected = items.find((item) => item.id === selectedId)

  const commit = (next: Item[]) => setHistory(({ past, items: current }) => ({ past: [...past.slice(-99), current], items: next, future: [] }))
  /** Updates without adding an undo step, for drags and typing already in progress. */
  const adjust = (id: string, change: (item: Item) => Item) =>
    setHistory((state) => ({ ...state, items: state.items.map((item) => (item.id === id ? change(item) : item)) }))
  const undo = () => setHistory((state) => state.past.length
    ? { past: state.past.slice(0, -1), items: state.past.at(-1)!, future: [state.items, ...state.future] } : state)
  const redo = () => setHistory((state) => state.future.length
    ? { past: [...state.past, state.items], items: state.future[0], future: state.future.slice(1) } : state)
  const remove = (id: string) => { commit(items.filter((item) => item.id !== id)); setSelectedId(undefined) }
  const change = (patch: object) => selected && commit(items.map((item) => (item.id === selected.id ? { ...item, ...patch } as Item : item)))

  useEffect(() => {
    if (selected?.kind === 'text') textBox.current?.focus()
  }, [selected?.id, selected?.kind])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).matches('input, textarea, select')) return
      const command = event.ctrlKey || event.metaKey
      if (command && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return }
      if (command && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); return }
      if (event.key === 'Escape') { setSelectedId(undefined); setPicture(undefined); if (variant !== 'redact') setMode('select') }
      if (!selected) return
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(selected.id) }
      const step = event.shiftKey ? 10 : 1
      const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]
      if (nudge) { event.preventDefault(); commit(items.map((item) => (item.id === selected.id ? moveItem(item, nudge[0], nudge[1]) : item))) }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  const choose = (next: Mode) => {
    setMode(next)
    setPicture(undefined)
    setSelectedId(undefined)
    if (next === 'highlight') setStyle((s) => ({ ...s, color: '#ffe666' }))
    else if (next === 'fill') setStyle((s) => ({ ...s, color: '#ffffff' }))
    else if (['#ffe666', '#ffffff'].includes(style.color)) setStyle((s) => ({ ...s, color: '#1b3fa0' }))
  }

  const place = (next: Picture) => { setPicture(next); setMode('image'); setSelectedId(undefined) }
  const pickImage = async (chosen: File) => {
    const bytes = new Uint8Array(await chosen.arrayBuffer())
    const png = await imageToPng({ name: chosen.name, bytes, type: chosen.type })
    const bitmap = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>]))
    const src = await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.readAsDataURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
    })
    place({ src, ratio: bitmap.height / bitmap.width, width: 200 })
  }

  const finished = items.filter((item) => item.kind !== 'text' || item.text.trim())
  const suffix = { edit: 'edited', sign: 'signed', redact: 'redacted' }[variant]

  return (
    <Workbench
      action={{ edit: 'Save changes', sign: 'Save signed PDF', redact: 'Redact permanently' }[variant]}
      disabled={finished.length === 0}
      run={async (progress) => [pdfFile(`${baseName(file.name)}-${suffix}.pdf`, variant === 'redact'
        ? await redactPdf(file.bytes, finished.flatMap((item) => ('w' in item ? [{ page: item.page, box: { x: item.x, y: item.y, width: item.w, height: item.h } }] : [])), progress)
        : await applyItems(file.bytes, finished))]}
      stage={
        <div className="editor">
          <div className="toolbar" role="toolbar" aria-label="Editing tools">
            {variant === 'redact' && (
              <>
                <Tool icon={EyeOff} label="Cover" active={mode === 'redact'} onClick={() => choose('redact')} />
                <Tool icon={MousePointer2} label="Select" active={mode === 'select'} onClick={() => choose('select')} />
              </>
            )}
            {variant !== 'redact' && MODES.filter((entry) => variant === 'edit' || ['select', 'text'].includes(entry.mode)).map((entry) => (
              <Tool key={entry.mode} icon={entry.icon} label={entry.label} active={mode === entry.mode} onClick={() => choose(entry.mode)} />
            ))}
            {variant === 'edit' && <Tool icon={ImagePlus} label="Image" active={mode === 'image'} onClick={() => imageInput.current?.click()} />}
            <span className="gap" />
            <Tool icon={Undo2} label="Undo" disabled={!history.past.length} onClick={undo} />
            <Tool icon={Redo2} label="Redo" disabled={!history.future.length} onClick={redo} />
            <input ref={imageInput} type="file" accept="image/*" hidden onChange={(event) => {
              const chosen = event.target.files?.[0]
              if (chosen) void pickImage(chosen)
              event.target.value = ''
            }} />
          </div>
          {!open && <p className="mat-note">Opening pages…</p>}
          <div className="editor-pages">
            {open?.sizes.map((size, index) => (
              <PageCanvas key={index} open={open} index={index} width={760}>
                <Layer
                  size={size} page={index} mode={mode} items={items.filter((item) => item.page === index)} selectedId={selectedId}
                  onSelect={setSelectedId}
                  onMoveStart={() => commit(items)}
                  onAdjust={adjust}
                  onCreate={(item, x, y) => {
                    const base = { id: crypto.randomUUID(), page: index }
                    let made: Item
                    if (item) made = { ...base, ...item } as Item
                    else if (mode === 'text') made = { ...base, kind: 'text', x, y: y - style.size * 0.6, text: '', size: style.size, color: style.color, font: style.font, bold: style.bold }
                    else if (mode === 'image' && picture) {
                      const w = Math.min(picture.width, size.width * 0.8)
                      made = { ...base, kind: 'image', x: x - w / 2, y: y - (w * picture.ratio) / 2, w, h: w * picture.ratio, src: picture.src }
                    } else return
                    commit([...items, made])
                    setSelectedId(made.kind === 'ink' || made.kind === 'redact' ? undefined : made.id)
                    if (made.kind !== 'ink' && made.kind !== 'redact' && made.kind !== 'highlight') setMode('select')
                    setPicture(undefined)
                  }}
                  style={style}
                />
              </PageCanvas>
            ))}
          </div>
        </div>
      }
    >
      {variant === 'sign' && !selected && <SignaturePad onReady={(src, ratio) => place({ src, ratio, width: 180 })} />}
      {picture && <p className="callout">Click the page where you want to place it.</p>}
      {selected ? (
        <>
          {selected.kind === 'text' && (
            <>
              <Field label="Text">{(id) => <textarea id={id} ref={textBox} rows={3} value={selected.text} onChange={(e) => adjust(selected.id, (item) => ({ ...item, text: e.target.value }) as Item)} />}</Field>
              <Slider label="Size" min={6} max={96} value={selected.size} onChange={(size) => { adjust(selected.id, (item) => ({ ...item, size }) as Item); setStyle({ ...style, size }) }} />
              <div className="pair">
                <Select label="Font" value={selected.font} onChange={(font) => change({ font })} options={FONT_OPTIONS} />
                <ColorField label="Color" value={selected.color} onChange={(color) => { adjust(selected.id, (item) => ({ ...item, color }) as Item); setStyle({ ...style, color }) }} />
              </div>
              <Check label="Bold" checked={selected.bold} onChange={(bold) => change({ bold })} />
            </>
          )}
          {'color' in selected && selected.kind !== 'text' && selected.kind !== 'redact' && (
            <ColorField label="Color" value={selected.color} onChange={(color) => adjust(selected.id, (item) => ({ ...item, color }) as Item)} />
          )}
          {['line', 'rect', 'ellipse', 'ink'].includes(selected.kind) && 'width' in selected && (
            <Slider label="Thickness" min={0.5} max={16} step={0.5} value={selected.width} onChange={(width) => adjust(selected.id, (item) => ({ ...item, width }) as Item)} />
          )}
          <button type="button" className="button quiet" onClick={() => remove(selected.id)}><Trash2 aria-hidden /> Delete this</button>
        </>
      ) : (
        <>
          {variant === 'edit' && mode === 'select' && !picture && <p>Choose a tool above the page. Click anything you’ve added to change it.</p>}
          {variant === 'edit' && mode === 'text' && <p>Click the page where the text should start.</p>}
          {['highlight', 'ink', 'line', 'rect', 'ellipse', 'fill'].includes(mode) && (
            <>
              <p>Drag on the page to {mode === 'highlight' ? 'highlight' : 'draw'}.</p>
              <ColorField label="Color" value={style.color} onChange={(color) => setStyle({ ...style, color })} />
              {!['highlight', 'fill'].includes(mode) && <Slider label="Thickness" min={0.5} max={16} step={0.5} value={style.width} onChange={(width) => setStyle({ ...style, width })} />}
              {mode === 'fill' && <p className="hint">A solid box only hides what’s under it. To remove private content for good, use <a href="#/redact">Redact PDF</a>.</p>}
            </>
          )}
          {variant === 'redact' && (
            <>
              <p>{finished.length === 0 ? 'Drag over anything you want to remove.' : `${finished.length} ${finished.length === 1 ? 'area' : 'areas'} covered.`}</p>
              <p className="hint">Every page is rebuilt as a picture, so the covered content can’t be recovered. Text on the pages can’t be selected afterwards.</p>
            </>
          )}
        </>
      )}
      {variant === 'sign' && <p className="hint"><Signature aria-hidden size={14} /> This adds a picture of your signature. It isn’t a certificate-based digital signature.</p>}
    </Workbench>
  )
}

function Tool({ icon: Icon, label, active, disabled, onClick }: { icon: LucideIcon; label: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={active} disabled={disabled} onClick={onClick}>
      <Icon aria-hidden size={19} strokeWidth={1.8} /><span>{label}</span>
    </button>
  )
}

function moveItem(item: Item, dx: number, dy: number): Item {
  if (item.kind === 'ink') return { ...item, points: item.points.map(([x, y]) => [x + dx, y + dy]) }
  if (item.kind === 'line') return { ...item, x: item.x + dx, y: item.y + dy, x2: item.x2 + dx, y2: item.y2 + dy }
  return { ...item, x: item.x + dx, y: item.y + dy }
}

const measuring = document.createElement('canvas').getContext('2d')!
function bounds(item: Item) {
  if (item.kind === 'ink') {
    const xs = item.points.map(([x]) => x)
    const ys = item.points.map(([, y]) => y)
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
  }
  if (item.kind === 'line') return { x: Math.min(item.x, item.x2), y: Math.min(item.y, item.y2), w: Math.abs(item.x2 - item.x), h: Math.abs(item.y2 - item.y) }
  if (item.kind === 'text') {
    measuring.font = `${item.bold ? 'bold ' : ''}${item.size}px ${CSS_FONTS[item.font]}`
    const lines = (item.text || 'Type here').split('\n')
    return { x: item.x, y: item.y, w: Math.max(...lines.map((line) => measuring.measureText(line).width)), h: lines.length * item.size * LINE_HEIGHT }
  }
  return item
}

type Draft = Record<string, unknown> & { kind: ItemKind }
interface LayerProps {
  size: PageSize; page: number; mode: Mode; items: Item[]; selectedId?: string
  style: { color: string; width: number }
  onSelect: (id?: string) => void
  onMoveStart: () => void
  onAdjust: (id: string, change: (item: Item) => Item) => void
  onCreate: (item: Draft | null, x: number, y: number) => void
}

/** The drawing surface over one page. One unit is one PDF point. */
function Layer({ size, page, mode, items, selectedId, style, onSelect, onMoveStart, onAdjust, onCreate }: LayerProps) {
  const svg = useRef<SVGSVGElement>(null)
  const [draft, setDraft] = useState<Item>()
  const drag = useRef<{ kind: 'move' | 'resize' | 'draw'; id?: string; x: number; y: number; moved: boolean } | null>(null)
  const selected = useMemo(() => items.find((item) => item.id === selectedId), [items, selectedId])

  const point = (event: PointerEvent) => {
    const box = svg.current!.getBoundingClientRect()
    return [((event.clientX - box.left) / box.width) * size.width, ((event.clientY - box.top) / box.height) * size.height] as const
  }

  const down = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    const [x, y] = point(event)
    const target = event.target as Element
    const id = target.closest('[data-item]')?.getAttribute('data-item') ?? undefined
    if (target.closest('[data-handle]') && selectedId) drag.current = { kind: 'resize', id: selectedId, x, y, moved: false }
    else if (mode === 'select') {
      onSelect(id)
      if (!id) return
      drag.current = { kind: 'move', id, x, y, moved: false }
    } else if (mode === 'text' || mode === 'image') {
      event.preventDefault() // Keeps focus free for the text box that opens next
      return onCreate(null, x, y)
    } else {
      drag.current = { kind: 'draw', x, y, moved: false }
      const base = { id: 'draft', page, color: mode === 'redact' ? '#000000' : style.color, width: style.width }
      setDraft(mode === 'ink' ? { ...base, kind: 'ink', points: [[x, y]] }
        : mode === 'line' ? { ...base, kind: 'line', x, y, x2: x, y2: y }
          : { ...base, kind: mode, x, y, w: 0, h: 0 })
    }
    svg.current!.setPointerCapture(event.pointerId)
  }

  const move = (event: PointerEvent) => {
    const active = drag.current
    if (!active) return
    const [x, y] = point(event)
    const dx = x - active.x
    const dy = y - active.y
    if (active.kind === 'draw') {
      active.moved = true
      setDraft((current) => {
        if (!current) return current
        if (current.kind === 'ink') return { ...current, points: [...current.points, [x, y]] }
        if (current.kind === 'line') return { ...current, x2: x, y2: y }
        if ('w' in current) return { ...current, x: Math.min(x, active.x), y: Math.min(y, active.y), w: Math.abs(dx), h: Math.abs(dy) }
        return current
      })
      return
    }
    if (!active.moved && Math.hypot(dx, dy) < 1.5) return
    if (!active.moved) onMoveStart() // One undo step for the whole drag
    drag.current = { ...active, x, y, moved: true }
    onAdjust(active.id!, (item) => {
      if (active.kind === 'move') return moveItem(item, dx, dy)
      if (!('w' in item)) return item
      const w = Math.max(8, item.w + dx)
      return { ...item, w, h: item.kind === 'image' ? w * (item.h / item.w) : Math.max(8, item.h + dy) }
    })
  }

  const up = () => {
    const active = drag.current
    drag.current = null
    if (active?.kind !== 'draw' || !draft) return
    setDraft(undefined)
    const box = bounds(draft)
    if (draft.kind !== 'ink' && Math.max(box.w, box.h) < 4) return // A stray click
    const { id: _id, page: _page, ...rest } = draft
    onCreate(rest as Draft, active.x, active.y)
  }

  const frame = selected && bounds(selected)
  return (
    <svg ref={svg} className="layer" data-mode={mode} data-testid={`layer-${page + 1}`} viewBox={`0 0 ${size.width} ${size.height}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {[...items, ...(draft ? [draft] : [])].map((item) => <Shape key={item.id} item={item} />)}
      {frame && (
        <g className="selection">
          <rect x={frame.x - 4} y={frame.y - 4} width={frame.w + 8} height={frame.h + 8} />
          {selected && 'w' in selected && <circle data-handle cx={frame.x + frame.w + 4} cy={frame.y + frame.h + 4} r={6} />}
        </g>
      )}
    </svg>
  )
}

function Shape({ item }: { item: Item }) {
  const common = { 'data-item': item.id }
  switch (item.kind) {
    case 'text':
      return (
        <g {...common}>
          <rect {...bounds(item)} width={bounds(item).w} height={bounds(item).h} fill="transparent" />
          <text x={item.x} fill={item.color} fontSize={item.size} fontWeight={item.bold ? 700 : 400} opacity={item.text ? 1 : 0.5} style={{ fontFamily: CSS_FONTS[item.font], whiteSpace: 'pre' }}>
            {(item.text || 'Type here').split('\n').map((line, i) => <tspan key={i} x={item.x} y={item.y + item.size * (0.85 + i * LINE_HEIGHT)}>{line}</tspan>)}
          </text>
        </g>
      )
    case 'ink':
      return (
        <g {...common} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={inkPath(item.points)} stroke="transparent" strokeWidth={item.width + 12} />
          <path d={inkPath(item.points)} stroke={item.color} strokeWidth={item.width} />
        </g>
      )
    case 'line':
      return (
        <g {...common} strokeLinecap="round">
          <line x1={item.x} y1={item.y} x2={item.x2} y2={item.y2} stroke="transparent" strokeWidth={item.width + 12} />
          <line x1={item.x} y1={item.y} x2={item.x2} y2={item.y2} stroke={item.color} strokeWidth={item.width} />
        </g>
      )
    case 'image':
      return <image {...common} href={item.src} x={item.x} y={item.y} width={item.w} height={item.h} preserveAspectRatio="none" />
    case 'ellipse':
      return <ellipse {...common} cx={item.x + item.w / 2} cy={item.y + item.h / 2} rx={item.w / 2} ry={item.h / 2} fill="transparent" stroke={item.color} strokeWidth={item.width} />
    case 'rect':
      return <rect {...common} x={item.x} y={item.y} width={item.w} height={item.h} fill="transparent" stroke={item.color} strokeWidth={item.width} />
    default:
      return <rect {...common} x={item.x} y={item.y} width={item.w} height={item.h} fill={item.color} style={item.kind === 'highlight' ? { mixBlendMode: 'multiply' } : undefined} />
  }
}
