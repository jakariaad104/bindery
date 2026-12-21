import { useEffect, useMemo, useState } from 'react'
import { Check, Choice, ColorField, Field, NumberField, PagesField, Select, Slider, TextField } from '../components/fields'
import { LivePreview } from '../components/LivePreview'
import { PageCanvas } from '../components/PageCanvas'
import { Workbench } from '../components/Workbench'
import { fillForm, readForm, type FieldValue, type FormField } from '../engine/forms'
import { parsePages } from '../engine/ranges'
import { addPageNumbers, addWatermark, type NumberOptions, type Position, type WatermarkOptions } from '../engine/stamp'
import type { FontName } from '../engine/text'
import { baseName, pdfFile } from '../engine/types'
import { useDebounced, useRenderDoc } from '../state/hooks'
import type { ToolProps } from './registry'

export const FONT_OPTIONS = [['sans', 'Sans serif'], ['serif', 'Serif'], ['mono', 'Monospace']] as const satisfies readonly (readonly [FontName, string])[]
const percent = (value: number) => `${Math.round(value * 100)}%`

export function Watermark({ file }: ToolProps) {
  const [options, setOptions] = useState<WatermarkOptions>({
    text: 'DRAFT', font: 'sans', bold: true, size: 72, color: '#c4321f', opacity: 0.25, angle: 45, tiled: false,
  })
  const [pages, setPages] = useState('')
  const set = (change: Partial<WatermarkOptions>) => setOptions({ ...options, ...change })
  return (
    <Workbench
      action="Add watermark"
      disabled={!options.text.trim()}
      stage={<LivePreview file={file} settings={options} make={(page) => addWatermark(page, [0], options)} />}
      run={async () => [pdfFile(`${baseName(file.name)}-watermarked.pdf`, await addWatermark(file.bytes, parsePages(pages, file.pages), options))]}
    >
      <TextField label="Text" value={options.text} onChange={(text) => set({ text })} />
      <Choice label="Layout" value={options.tiled ? 'tiled' : 'single'} onChange={(value) => set({ tiled: value === 'tiled' })}
        options={[{ value: 'single', label: 'Once' }, { value: 'tiled', label: 'Repeated' }]} />
      <Slider label="Size" min={12} max={160} value={options.size} onChange={(size) => set({ size })} />
      <Slider label="Angle" min={-90} max={90} step={5} value={options.angle} onChange={(angle) => set({ angle })} format={(v) => `${v}°`} />
      <Slider label="Strength" min={0.05} max={1} step={0.05} value={options.opacity} onChange={(opacity) => set({ opacity })} format={percent} />
      <div className="pair">
        <Select label="Font" value={options.font} onChange={(font) => set({ font })} options={FONT_OPTIONS} />
        <ColorField label="Color" value={options.color} onChange={(color) => set({ color })} />
      </div>
      <PagesField value={pages} onChange={setPages} />
    </Workbench>
  )
}

const POSITIONS = [
  ['top-left', 'Top left'], ['top-center', 'Top center'], ['top-right', 'Top right'],
  ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom center'], ['bottom-right', 'Bottom right'],
] as const satisfies readonly (readonly [Position, string])[]

export function Numbers({ file }: ToolProps) {
  const [options, setOptions] = useState<NumberOptions>({
    template: '{n}', position: 'bottom-center', start: 1, margin: 30, font: 'sans', size: 11, color: '#1a1a1a',
  })
  const [pages, setPages] = useState('')
  const set = (change: Partial<NumberOptions>) => setOptions({ ...options, ...change })
  return (
    <Workbench
      action="Add page numbers"
      disabled={!options.template.trim()}
      stage={<LivePreview file={file} settings={options} make={(page) => addPageNumbers(page, [0], options)} />}
      run={async () => [pdfFile(`${baseName(file.name)}-numbered.pdf`, await addPageNumbers(file.bytes, parsePages(pages, file.pages), options))]}
    >
      <TextField label="Text" value={options.template} onChange={(template) => set({ template })}
        hint="{n} becomes the page number and {total} the last number. Try Page {n} of {total}." />
      <Select label="Position" value={options.position} onChange={(position) => set({ position })} options={POSITIONS} />
      <div className="pair">
        <NumberField label="Start at" value={options.start} onChange={(start) => set({ start })} />
        <NumberField label="Text size" min={5} max={72} value={options.size} onChange={(size) => set({ size })} />
      </div>
      <div className="pair">
        <Select label="Font" value={options.font} onChange={(font) => set({ font })} options={FONT_OPTIONS} />
        <ColorField label="Color" value={options.color} onChange={(color) => set({ color })} />
      </div>
      <PagesField value={pages} onChange={setPages} hint="Leave blank for every page. Enter 2- to skip a cover page." />
    </Workbench>
  )
}

export function Forms({ file }: ToolProps) {
  const [fields, setFields] = useState<FormField[] | null>(null)
  const [values, setValues] = useState<Record<string, FieldValue>>({})
  const [lock, setLock] = useState(false)
  const [preview, setPreview] = useState(file.bytes)
  useEffect(() => { void readForm(file.bytes).then(setFields, () => setFields([])) }, [file])
  const settled = useDebounced(values, 400)
  useEffect(() => {
    let live = true
    if (Object.keys(settled).length) void fillForm(file.bytes, settled, true).then((bytes) => live && setPreview(bytes), () => {})
    return () => { live = false }
  }, [file, settled])
  const open = useRenderDoc(preview)
  const pages = useMemo(() => open?.sizes.map((_, i) => i) ?? [], [open])

  return (
    <Workbench
      action="Save form"
      disabled={!fields?.length}
      run={async () => [pdfFile(`${baseName(file.name)}-filled.pdf`, await fillForm(file.bytes, values, lock))]}
      stage={<div className="preview">{open ? pages.map((i) => <PageCanvas key={i} open={open} index={i} width={620} />) : <p className="mat-note">Opening pages…</p>}</div>}
    >
      {fields === null && <p>Looking for form fields…</p>}
      {fields?.length === 0 && <p>This PDF has no fields to fill in. To write on it anyway, use <a href="#/edit">Edit PDF</a>.</p>}
      {fields?.map((field) => {
        const value = values[field.name] ?? field.value
        const set = (next: FieldValue) => setValues({ ...values, [field.name]: next })
        if (field.kind === 'check') return <Check key={field.name} label={field.name} checked={Boolean(value)} onChange={set} />
        if (field.kind === 'choice') {
          return <Select key={field.name} label={field.name} value={String(value)} onChange={set} options={[['', 'No answer'], ...field.options.map((option) => [option, option] as const)]} />
        }
        return field.multiline
          ? <Field key={field.name} label={field.name}>{(id) => <textarea id={id} rows={3} value={String(value)} onChange={(e) => set(e.target.value)} />}</Field>
          : <TextField key={field.name} label={field.name} value={String(value)} onChange={set} />
      })}
      {Boolean(fields?.length) && <Check label="Lock the answers so they can’t be changed" checked={lock} onChange={setLock} />}
    </Workbench>
  )
}
