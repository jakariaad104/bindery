import { useEffect, useRef, useState } from 'react'
import { Choice, ColorField, TextField } from '../components/fields'
import { inkPath } from '../engine/annotate'

type Way = 'draw' | 'type' | 'upload'
const SCALE = 3

/** Makes a transparent PNG of a signature that has been drawn, typed or uploaded. */
export function SignaturePad({ onReady }: { onReady: (src: string, ratio: number) => void }) {
  const [way, setWay] = useState<Way>('draw')
  const [color, setColor] = useState('#14213d')
  const [name, setName] = useState('')
  const [strokes, setStrokes] = useState<[number, number][][]>([])
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const ctx = element.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, element.width, element.height)
    ctx.scale(SCALE, SCALE)
    if (way === 'draw') {
      ctx.strokeStyle = color
      ctx.lineWidth = 2.4
      ctx.lineCap = ctx.lineJoin = 'round'
      for (const stroke of strokes) ctx.stroke(new Path2D(inkPath(stroke)))
    } else if (way === 'type') {
      ctx.fillStyle = color
      let size = 56
      const font = () => `italic ${size}px "Segoe Script", "Snell Roundhand", "Brush Script MT", "URW Chancery L", cursive`
      ctx.font = font()
      while (size > 12 && ctx.measureText(name).width > 270) { size -= 2; ctx.font = font() }
      ctx.textBaseline = 'middle'
      ctx.fillText(name, 12, 65)
    }
  }, [way, color, name, strokes])

  const at = (event: React.PointerEvent): [number, number] => {
    const box = canvas.current!.getBoundingClientRect()
    return [((event.clientX - box.left) / box.width) * 300, ((event.clientY - box.top) / box.height) * 130]
  }

  function use(source: HTMLCanvasElement) {
    const trimmed = trim(source)
    if (trimmed) onReady(trimmed.toDataURL('image/png'), trimmed.height / trimmed.width)
  }

  async function upload(file: File) {
    const bitmap = await createImageBitmap(file)
    const copy = document.createElement('canvas')
    copy.width = bitmap.width
    copy.height = bitmap.height
    const ctx = copy.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    clearPaper(ctx)
    use(copy)
  }

  return (
    <div className="signature">
      <Choice label="Signature" value={way} onChange={setWay} options={[{ value: 'draw', label: 'Draw' }, { value: 'type', label: 'Type' }, { value: 'upload', label: 'Upload' }]} />
      {way === 'type' && <TextField label="Your name" value={name} onChange={setName} />}
      {way === 'upload' ? (
        <label className="button quiet">Choose or take a picture
          <input type="file" accept="image/*" className="visually-hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file) }} />
        </label>
      ) : (
        <>
          <canvas ref={canvas} width={300 * SCALE} height={130 * SCALE} role="img" data-testid="signature-pad"
            aria-label={way === 'draw' ? 'Draw your signature here' : 'Signature preview'}
            onPointerDown={(event) => {
              if (way !== 'draw') return
              drawing.current = true
              event.currentTarget.setPointerCapture(event.pointerId)
              const start = at(event)
              setStrokes((all) => [...all, [start]])
            }}
            onPointerMove={(event) => {
              if (!drawing.current) return
              const next = at(event)
              setStrokes((all) => [...all.slice(0, -1), [...all[all.length - 1], next]])
            }}
            onPointerUp={() => { drawing.current = false }} onPointerCancel={() => { drawing.current = false }} />
          {way === 'draw' && strokes.length === 0 && <p className="hint">Sign in the box with your mouse, finger or pen.</p>}
          <ColorField label="Ink color" value={color} onChange={setColor} />
          <div className="row">
            <button type="button" className="button" disabled={way === 'draw' ? !strokes.length : !name.trim()} onClick={() => use(canvas.current!)}>Place signature</button>
            {way === 'draw' && <button type="button" className="button quiet" disabled={!strokes.length} onClick={() => setStrokes([])}>Start over</button>}
          </div>
        </>
      )}
    </div>
  )
}

/** Makes the paper behind a photographed signature see-through, and leaves pictures that already are alone. */
function clearPaper(ctx: CanvasRenderingContext2D) {
  const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  const { data } = image
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return
  const light = (i: number) => data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
  const levels = new Uint32Array(256)
  for (let i = 0; i < data.length; i += 4) levels[Math.round(light(i))]++
  // Paper is by far the most common shade, even in a dim photo
  const paper = levels.indexOf(Math.max(...levels))
  for (let i = 0; i < data.length; i += 4) data[i + 3] = Math.min(255, Math.max(0, (paper * 0.85 - light(i)) * 5))
  ctx.putImageData(image, 0, 0)
}

/** Cuts away the empty space around the ink. */
function trim(source: HTMLCanvasElement): HTMLCanvasElement | null {
  const { width, height } = source
  const { data } = source.getContext('2d')!.getImageData(0, 0, width, height)
  let [left, top, right, bottom] = [width, height, -1, -1]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 8) continue
      left = Math.min(left, x); right = Math.max(right, x)
      top = Math.min(top, y); bottom = Math.max(bottom, y)
    }
  }
  if (right < 0) return null
  const out = document.createElement('canvas')
  out.width = right - left + 1
  out.height = bottom - top + 1
  out.getContext('2d')!.drawImage(source, -left, -top)
  return out
}
