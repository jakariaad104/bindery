import { useRef, useState, type PointerEvent } from 'react'
import type { Item } from '../../engine/annotate'
import type { PageContent } from '../../engine/content/page'
import { cssFamily, type Face } from '../../engine/fonts'
import type { Box } from '../../engine/geometry'
import type { PageSize } from '../../state/hooks'
import { bounds, moveItem, Shape, type Bounds } from './Shape'
import { textChangeFor, textWidth, unionBox, type Draft, type Mode, type Selection, type Style } from './state'

export type NewItem = Item extends infer T ? T extends Item ? Omit<T, 'id' | 'page'> : never : never
/** What a drag is acting on. */
type Target = NonNullable<Selection>

interface Props {
  size: PageSize
  page: number
  mode: Mode
  draft: Draft
  content: PageContent | null
  selection: Selection
  style: Style
  onSelect: (selection: Selection) => void
  /** The existing text on this page was clicked, rather than dragged. */
  onEditText: () => void
  onMoveStart: () => void
  onMove: (target: Target, dx: number, dy: number) => void
  onResize: (target: Target, dx: number, dy: number) => void
  onCreate: (item: NewItem) => void
  /** A click with a tool that places something at a point. */
  onPlace: (x: number, y: number) => void
}

const CLICK_MODES: Mode[] = ['text', 'image', 'note', 'field']
const MARKS: Mode[] = ['highlight', 'underline', 'strike']

/** The drawing surface over one page. One unit is one PDF point. */
export function Layer({ size, page, mode, draft, content, selection, style, onSelect, onEditText, onMoveStart, onMove, onResize, onCreate, onPlace }: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const [sketch, setSketch] = useState<Item>()
  const drag = useRef<{ kind: 'move' | 'resize' | 'draw'; target?: Target; x: number; y: number; moved: boolean } | null>(null)
  const items = draft.items.filter((item) => item.page === page)

  const point = (event: PointerEvent) => {
    const box = svg.current!.getBoundingClientRect()
    return [((event.clientX - box.left) / box.width) * size.width, ((event.clientY - box.top) / box.height) * size.height] as const
  }

  const targetOf = (element: Element): Selection => {
    const id = element.closest('[data-item]')?.getAttribute('data-item')
    if (id) return { type: 'item', id }
    const line = element.closest('[data-line]')?.getAttribute('data-line')
    if (line) return { type: 'text', page, lines: textChangeFor(draft, page, Number(line))?.lines ?? [Number(line)] }
    const image = element.closest('[data-image]')?.getAttribute('data-image')
    return image ? { type: 'image', page, image: Number(image) } : null
  }

  const down = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    const [x, y] = point(event)
    const element = event.target as Element
    if (element.closest('[data-handle]') && selection) drag.current = { kind: 'resize', target: selection, x, y, moved: false }
    else if (mode === 'select') {
      const target = targetOf(element)
      onSelect(target)
      if (!target) return
      drag.current = { kind: 'move', target, x, y, moved: false }
    } else if (CLICK_MODES.includes(mode)) {
      event.preventDefault() // Keeps focus free for the text box that opens next
      return onPlace(x, y)
    } else {
      drag.current = { kind: 'draw', x, y, moved: false }
      setSketch(sketchFor(mode, x, y, x, y))
    }
    svg.current!.setPointerCapture(event.pointerId)
  }

  function sketchFor(kind: Mode, x: number, y: number, x2: number, y2: number): Item {
    const base = { id: 'sketch', page, color: style.color, width: style.width }
    const box = { x: Math.min(x, x2), y: Math.min(y, y2), w: Math.abs(x2 - x), h: Math.abs(y2 - y) }
    if (kind === 'ink') return { ...base, kind, points: [[x, y]] }
    if (kind === 'line' || kind === 'arrow') return { ...base, kind: 'line', x, y, x2, y2, arrow: kind === 'arrow' }
    if (kind === 'link') return { ...base, ...box, kind, to: { url: '' } }
    if (kind === 'redact') return { ...base, ...box, kind, color: '#000000' }
    if (kind === 'underline' || kind === 'strike') return { ...base, ...box, kind: 'highlight', color: '#dbe4e1' }
    return { ...base, ...box, kind: kind as 'rect' }
  }

  const move = (event: PointerEvent) => {
    const active = drag.current
    if (!active) return
    const [x, y] = point(event)
    if (active.kind === 'draw') {
      active.moved = true
      setSketch((current) => (current?.kind === 'ink' ? { ...current, points: [...current.points, [x, y]] } : sketchFor(mode, active.x, active.y, x, y)))
      return
    }
    const [dx, dy] = [x - active.x, y - active.y]
    if (!active.moved && Math.hypot(dx, dy) < 2) return
    if (!active.moved) onMoveStart() // One undo step for the whole drag
    drag.current = { ...active, x, y, moved: true }
    if (active.kind === 'move') onMove(active.target!, dx, dy)
    else onResize(active.target!, dx, dy)
  }

  const up = () => {
    const active = drag.current
    drag.current = null
    if (active?.kind === 'move' && !active.moved && active.target?.type === 'text') return onEditText()
    if (active?.kind !== 'draw' || !sketch) return
    setSketch(undefined)
    const box = bounds(sketch)
    if (sketch.kind !== 'ink' && Math.max(box.w, box.h) < 4) return // A stray click
    if (MARKS.includes(mode)) return markText(box)
    const { id: _id, page: _page, ...rest } = sketch
    onCreate(rest as NewItem)
  }

  /** Highlights, underlines and strikeouts settle onto the lines of text they were drawn across. */
  function markText(box: Bounds) {
    const crossed = (content?.lines ?? []).filter(({ box: line, angle }) =>
      angle === 0 && line.x < box.x + box.w && line.x + line.width > box.x && line.y + line.height * 0.3 < box.y + box.h && line.y + line.height * 0.7 > box.y)
    const rows = crossed.length ? crossed.map(({ box: line, size: height }) => {
      const x = Math.max(line.x - 1, box.x)
      return { x, y: line.y, w: Math.min(line.x + line.width + 1, box.x + box.w) - x, h: line.height, size: height }
    }) : [{ ...box, size: 14 }]
    for (const row of rows) {
      if (mode === 'highlight') onCreate({ kind: 'highlight', x: row.x, y: row.y, w: row.w, h: row.h, color: style.color, width: 0 })
      else {
        const y = row.y + row.h * (mode === 'underline' ? 0.93 : 0.56)
        onCreate({ kind: 'line', x: row.x, y, x2: row.x + row.w, y2: y, color: style.color, width: Math.max(0.6, row.size * 0.07) })
      }
    }
  }

  const frame = selection && frameOf(selection)
  function frameOf(target: Target): { box: Bounds; resize: boolean } | null {
    if (target.type === 'item') {
      const item = items.find((entry) => entry.id === target.id)
      return item ? { box: bounds(item), resize: 'w' in item } : null
    }
    if (target.page !== page || !content) return null
    if (target.type === 'text') return { box: toBounds(textBox(content, draft, page, target.lines)), resize: false }
    const box = imageBox(content, draft, page, target.image)
    return box && { box: toBounds(box), resize: true }
  }

  return (
    <svg ref={svg} className="layer" data-mode={mode} data-testid={`layer-${page + 1}`} viewBox={`0 0 ${size.width} ${size.height}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {mode === 'select' && content?.images.map((image) => {
        const box = imageBox(content, draft, page, image.id)
        // A picture that fills the page is a scan or background, and would swallow every click
        const huge = image.box.width * image.box.height > size.width * size.height * 0.8
        return box && !huge && <rect key={image.id} className="content" data-image={image.id} {...box} />
      })}
      {mode === 'select' && content?.lines.map((line) => {
        const change = textChangeFor(draft, page, line.id)
        if (change && (change.lines[0] !== line.id || !change.text.trim())) return null
        return <rect key={line.id} className="content" data-line={line.id} {...(change ? textBox(content, draft, page, change.lines) : line.box)} />
      })}
      {[...items, ...(sketch ? [sketch] : [])].map((item) => <Shape key={item.id} item={item} />)}
      {frame && (
        <g className="selection">
          <rect x={frame.box.x - 3} y={frame.box.y - 3} width={frame.box.w + 6} height={frame.box.h + 6} />
          {frame.resize && <circle data-handle cx={frame.box.x + frame.box.w + 3} cy={frame.box.y + frame.box.h + 3} r={6} />}
        </g>
      )}
    </svg>
  )
}

const toBounds = ({ x, y, width, height }: Box): Bounds => ({ x, y, w: width, h: height })

/** The face shown while editing: the original's closest match, with any style changes. */
export function faceOf(content: PageContent, draft: Draft, page: number, lines: number[]): Face {
  const { face } = content.lines[lines[0]]
  const style = textChangeFor(draft, page, lines[0])?.style ?? {}
  return { family: style.family ?? face.family, bold: style.bold ?? face.bold, italic: style.italic ?? face.italic }
}

/** Where a piece of existing text is now, allowing for changes to its length, size and position. */
export function textBox(content: PageContent, draft: Draft, page: number, ids: number[]): Box {
  const box = unionBox(ids.map((id) => content.lines[id]))
  const change = textChangeFor(draft, page, ids[0])
  if (!change) return box
  const { size } = content.lines[ids[0]]
  const scale = (change.style.size ?? size) / size
  const measured = textWidth(change.text, faceOf(content, draft, page, ids), size * scale)
  const width = ids.length > 1 ? box.width : change.text === change.original ? box.width * scale : measured
  const rows = ids.length > 1 ? Math.max(ids.length, Math.ceil(measured / (box.width * 1.02))) / ids.length : change.text.split('\n').length
  const height = box.height * scale * rows
  return { x: box.x + change.dx, y: box.y + change.dy - (ids.length > 1 ? 0 : box.height * (scale - 1) * 0.78), width, height }
}

export function imageBox(content: PageContent, draft: Draft, page: number, id: number): Box | null {
  const change = draft.images.find((entry) => entry.page === page && entry.image === id)
  return change ? change.box : content.images[id]?.box ?? null
}

/** The box people type in. It sits exactly over the text being changed. */
export function InlineText({ content, draft, page, lines, size, value, onChange, onDone }: {
  content: PageContent; draft: Draft; page: number; lines: number[]; size: PageSize
  value: string; onChange: (text: string) => void; onDone: () => void
}) {
  const first = content.lines[lines[0]]
  const change = textChangeFor(draft, page, lines[0])
  const face = faceOf(content, draft, page, lines)
  const box = textBox(content, draft, page, lines)
  const fontSize = change?.style.size ?? first.size
  const paragraph = lines.length > 1
  const leading = paragraph ? (content.lines[lines.at(-1)!].box.y - first.box.y) / (lines.length - 1) : fontSize * 1.2
  const percent = (part: number, whole: number) => `${(part / whole) * 100}%`
  const width = paragraph ? box.width * 1.02 : Math.max(textWidth(value, face, fontSize) + fontSize, 40)
  const rows = paragraph ? Math.max(lines.length, Math.ceil(textWidth(value, face, fontSize) / box.width) + 1) : value.split('\n').length
  return (
    <textarea
      className="inline-text" aria-label="Edit text" autoFocus spellCheck={false} value={value} wrap={paragraph ? 'soft' : 'off'} rows={rows}
      style={{
        left: percent(box.x, size.width), top: percent(box.y, size.height), width: percent(width, size.width),
        // Sized by the page's width, so it stays in step on any screen
        fontSize: `${(fontSize / size.width) * 100}cqw`, lineHeight: leading / fontSize,
        fontFamily: cssFamily(face.family), fontWeight: face.bold ? 700 : 400, fontStyle: face.italic ? 'italic' : 'normal', color: change?.style.color ?? first.color,
      }}
      onFocus={(event) => { const end = event.target.value.length; event.target.setSelectionRange(end, end) }}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onDone}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing)) { event.preventDefault(); event.currentTarget.blur() }
      }}
    />
  )
}

export { moveItem }
