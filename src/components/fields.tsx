import { useId, type ReactNode } from 'react'

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <p className="hint">{hint}</p>}
    </div>
  )
}

export function TextField({ label, hint, value, onChange, type = 'text', placeholder, autoComplete = 'off' }: {
  label: string; hint?: ReactNode; value: string; onChange: (value: string) => void
  type?: string; placeholder?: string; autoComplete?: string
}) {
  return (
    <Field label={label} hint={hint}>
      {(id) => <input id={id} type={type} value={value} placeholder={placeholder} autoComplete={autoComplete} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  )
}

export function NumberField({ label, value, onChange, min = 0, max = 9999, hint }: {
  label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; hint?: ReactNode
}) {
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <input id={id} type="number" inputMode="numeric" min={min} max={max} value={value}
          onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || 0)))} />
      )}
    </Field>
  )
}

export function Slider({ label, value, onChange, min, max, step = 1, format = String }: {
  label: string; value: number; onChange: (value: number) => void; min: number; max: number; step?: number; format?: (value: number) => string
}) {
  return (
    <Field label={`${label}: ${format(value)}`}>
      {(id) => <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />}
    </Field>
  )
}

export function Select<T extends string>({ label, value, onChange, options, hint }: {
  label: string; value: T; onChange: (value: T) => void; options: readonly (readonly [T, string])[]; hint?: ReactNode
}) {
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
          {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
      )}
    </Field>
  )
}

/** A small set of choices shown side by side, or stacked when they need explaining. */
export function Choice<T extends string>({ label, value, onChange, options }: {
  label: string; value: T; onChange: (value: T) => void; options: readonly { value: T; label: string; about?: string }[]
}) {
  const name = useId()
  const stacked = options.some((option) => option.about)
  return (
    <fieldset className={stacked ? 'choice stacked' : 'choice'}>
      <legend>{label}</legend>
      <div>
        {options.map((option) => (
          <label key={option.value}>
            <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />
            <span>{option.label}{option.about && <small>{option.about}</small>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Field label={label}>{(id) => <input id={id} type="color" value={value} onChange={(e) => onChange(e.target.value)} />}</Field>
}

export function PagesField({ value, onChange, label = 'Pages', hint = 'Leave blank for every page, or enter 1-3, 5.' }: {
  value: string; onChange: (value: string) => void; label?: string; hint?: string
}) {
  return <TextField label={label} value={value} onChange={onChange} hint={hint} placeholder="All pages" />
}
