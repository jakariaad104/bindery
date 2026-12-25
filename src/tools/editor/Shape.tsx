import { arrowHead, inkPath, LINE_HEIGHT, type Item } from '../../engine/annotate'
import { cssFamily } from '../../engine/fonts'
import { textWidth } from './state'

export interface Bounds { x: number; y: number; w: number; h: number }

export function bounds(item: Item): Bounds {
  switch (item.kind) {
    case 'ink': {
      const xs = item.points.map(([x]) => x)
      const ys = item.points.map(([, y]) => y)
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
    }
    case 'line': return { x: Math.min(item.x, item.x2), y: Math.min(item.y, item.y2), w: Math.abs(item.x2 - item.x), h: Math.abs(item.y2 - item.y) }
    case 'text': {
      const text = item.text || 'Type here'
      return { x: item.x, y: item.y, w: textWidth(text, { family: item.font, bold: item.bold, italic: item.italic }, item.size), h: text.split('\n').length * item.size * LINE_HEIGHT }
    }
    case 'note': return { x: item.x, y: item.y, w: 22, h: 22 }
    default: return { x: item.x, y: item.y, w: item.w, h: item.h }
  }
}

export function moveItem(item: Item, dx: number, dy: number): Item {
  if (item.kind === 'ink') return { ...item, points: item.points.map(([x, y]) => [x + dx, y + dy]) }
  if (item.kind === 'line') return { ...item, x: item.x + dx, y: item.y + dy, x2: item.x2 + dx, y2: item.y2 + dy }
  return { ...item, x: item.x + dx, y: item.y + dy }
}

const FIELD_LABEL = { text: 'Text', multiline: 'Long text', check: '✓', radio: '●', choice: 'List ▾', signature: 'Signature' }

export function Shape({ item }: { item: Item }) {
  const common = { 'data-item': item.id }
  switch (item.kind) {
    case 'text': {
      const box = bounds(item)
      return (
        <g {...common}>
          <rect x={box.x} y={box.y} width={box.w} height={box.h} fill="transparent" />
          <text fill={item.color} fontSize={item.size} fontWeight={item.bold ? 700 : 400} fontStyle={item.italic ? 'italic' : undefined} opacity={item.text ? 1 : 0.5} style={{ fontFamily: cssFamily(item.font), whiteSpace: 'pre' }}>
            {(item.text || 'Type here').split('\n').map((line, i) => <tspan key={i} x={item.x} y={item.y + item.size * (0.85 + i * LINE_HEIGHT)}>{line}</tspan>)}
          </text>
        </g>
      )
    }
    case 'ink':
      return (
        <g {...common} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={inkPath(item.points)} stroke="transparent" strokeWidth={item.width + 12} />
          <path d={inkPath(item.points)} stroke={item.color} strokeWidth={item.width} />
        </g>
      )
    case 'line':
      return (
        <g {...common} strokeLinecap="round" fill="none">
          <line x1={item.x} y1={item.y} x2={item.x2} y2={item.y2} stroke="transparent" strokeWidth={item.width + 12} />
          <line x1={item.x} y1={item.y} x2={item.x2} y2={item.y2} stroke={item.color} strokeWidth={item.width} />
          {item.arrow && <polyline points={arrowHead(item.x, item.y, item.x2, item.y2, item.width).join(' ')} stroke={item.color} strokeWidth={item.width} />}
        </g>
      )
    case 'image':
      return <image {...common} href={item.src} x={item.x} y={item.y} width={item.w} height={item.h} preserveAspectRatio="none" />
    case 'ellipse':
      return <ellipse {...common} cx={item.x + item.w / 2} cy={item.y + item.h / 2} rx={item.w / 2} ry={item.h / 2} fill={item.inside ?? 'transparent'} stroke={item.color} strokeWidth={item.width} />
    case 'rect':
      return <rect {...common} x={item.x} y={item.y} width={item.w} height={item.h} fill={item.inside ?? 'transparent'} stroke={item.color} strokeWidth={item.width} />
    case 'link':
      return <rect {...common} className="link-area" x={item.x} y={item.y} width={item.w} height={item.h} />
    case 'note':
      return (
        <g {...common} transform={`translate(${item.x} ${item.y})`}>
          <path d="M2 2h18v13H11l-5 5v-5H2z" fill={item.color} stroke="#10241f" strokeWidth={1.2} strokeLinejoin="round" /><path d="M6 7h10M6 10.5h7" stroke="#10241f" strokeWidth={1.2} />
        </g>
      )
    case 'field':
      return (
        <g {...common} className="form-field">
          <rect x={item.x} y={item.y} width={item.w} height={item.h} />
          <text x={item.x + (item.w < 30 ? item.w / 2 : 5)} y={item.y + Math.min(item.h / 2, 16) + 4} textAnchor={item.w < 30 ? 'middle' : 'start'} fontSize={Math.min(12, item.h * 0.7)}>{item.w < 30 ? FIELD_LABEL[item.field] : item.name}</text>
        </g>
      )
    default:
      return <rect {...common} x={item.x} y={item.y} width={item.w} height={item.h} fill={item.color} style={item.kind === 'highlight' ? { mixBlendMode: 'multiply' } : undefined} />
  }
}
