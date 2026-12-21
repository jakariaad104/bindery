import { useEffect, useState } from 'react'
import { Check, Choice, TextField } from '../components/fields'
import { PagePicker } from '../components/PagePicker'
import { Workbench } from '../components/Workbench'
import { fillForm } from '../engine/forms'
import { compressPdf, rasterizePdf, type CompressLevel } from '../engine/raster'
import { protectPdf, readMetadata, stripMetadata, writeMetadata } from '../engine/security'
import { baseName, pdfFile, UserError } from '../engine/types'
import { formatSize } from '../state/download'
import type { ToolProps } from './registry'

const NONE = new Set<number>()

export function Compress({ file }: ToolProps) {
  const [level, setLevel] = useState<CompressLevel>('balanced')
  return (
    <Workbench
      action="Compress file"
      stage={<PagePicker file={file} selected={NONE} />}
      describe={([result]) => {
        const saved = 1 - result.bytes.length / file.bytes.length
        return saved < 0.01
          ? 'This file is already about as small as it gets at this level, so it was left as it is.'
          : `${formatSize(file.bytes.length)} is now ${formatSize(result.bytes.length)}, ${Math.round(saved * 100)}% smaller.`
      }}
      run={async (progress) => [pdfFile(`${baseName(file.name)}-compressed.pdf`, await compressPdf(file.bytes, level, progress))]}
    >
      <p>This file is {formatSize(file.bytes.length)}.</p>
      <Choice label="How much" value={level} onChange={setLevel} options={[
        { value: 'light', label: 'Light', about: 'Images stay sharp enough to print' },
        { value: 'balanced', label: 'Balanced', about: 'Smaller images, good for email' },
        { value: 'strong', label: 'Strong', about: 'Pages become pictures, so text can’t be selected' },
      ]} />
    </Workbench>
  )
}

export function Protect({ file }: ToolProps) {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [allow, setAllow] = useState({ allowPrinting: true, allowCopying: true, allowEditing: true })
  return (
    <Workbench
      action="Add password"
      disabled={!password || !repeat}
      stage={<PagePicker file={file} selected={NONE} />}
      describe={() => 'Keep the password somewhere safe. It can’t be recovered.'}
      run={async () => {
        if (password !== repeat) throw new UserError('The two passwords don’t match.')
        return [pdfFile(`${baseName(file.name)}-protected.pdf`, await protectPdf(file.bytes, { password, ...allow }))]
      }}
    >
      <TextField label="Password" type="password" autoComplete="new-password" value={password} onChange={setPassword} />
      <TextField label="Repeat password" type="password" autoComplete="new-password" value={repeat} onChange={setRepeat} />
      <Check label="Allow printing" checked={allow.allowPrinting} onChange={(allowPrinting) => setAllow({ ...allow, allowPrinting })} />
      <Check label="Allow copying text" checked={allow.allowCopying} onChange={(allowCopying) => setAllow({ ...allow, allowCopying })} />
      <Check label="Allow editing" checked={allow.allowEditing} onChange={(allowEditing) => setAllow({ ...allow, allowEditing })} />
      <p className="hint">The password is enforced by encryption. The three limits depend on the reader’s app respecting them.</p>
    </Workbench>
  )
}

export function Unlock({ file }: ToolProps) {
  return (
    <Workbench
      action="Save without password"
      stage={<PagePicker file={file} selected={NONE} />}
      run={async () => [pdfFile(`${baseName(file.name)}-unlocked.pdf`, file.bytes)]}
    >
      <p>This file is open. Save a copy that no longer asks for a password.</p>
      <p className="hint">Only unlock files that you own or have permission to change.</p>
    </Workbench>
  )
}

export function Flatten({ file }: ToolProps) {
  return (
    <Workbench
      action="Flatten form"
      stage={<PagePicker file={file} selected={NONE} />}
      run={async () => [pdfFile(`${baseName(file.name)}-flat.pdf`, await fillForm(file.bytes, {}, true))]}
    >
      <p>Form fields become ordinary page content. Answers stay visible, but can no longer be edited as fields.</p>
    </Workbench>
  )
}

export function Grayscale({ file }: ToolProps) {
  return (
    <Workbench
      action="Make grayscale"
      stage={<div className="gray"><PagePicker file={file} selected={NONE} /></div>}
      run={async (progress) => [pdfFile(`${baseName(file.name)}-grayscale.pdf`, await rasterizePdf(file.bytes, { dpi: 200, quality: 0.85, gray: true }, progress))]}
    >
      <p>Every page is redrawn in shades of gray at print quality.</p>
      <p className="hint">Pages become pictures, so text can’t be selected afterwards. Make scan searchable can add it back.</p>
    </Workbench>
  )
}

export function Details({ file }: ToolProps) {
  const [meta, setMeta] = useState<Awaited<ReturnType<typeof readMetadata>> | null>(null)
  const [strip, setStrip] = useState<'edit' | 'strip'>('edit')
  useEffect(() => { void readMetadata(file.bytes).then(setMeta) }, [file])
  const field = (key: 'title' | 'author' | 'subject' | 'keywords', label: string, hint?: string) => (
    <TextField label={label} hint={hint} value={meta?.[key] ?? ''} onChange={(value) => meta && setMeta({ ...meta, [key]: value })} />
  )
  return (
    <Workbench
      action={strip === 'strip' ? 'Remove details' : 'Save details'}
      disabled={!meta}
      stage={<PagePicker file={file} selected={NONE} />}
      run={async () => [pdfFile(
        `${baseName(file.name)}-${strip === 'strip' ? 'clean' : 'details'}.pdf`,
        strip === 'strip' ? await stripMetadata(file.bytes) : await writeMetadata(file.bytes, meta!),
      )]}
    >
      <Choice label="What to do" value={strip} onChange={setStrip} options={[{ value: 'edit', label: 'Edit details' }, { value: 'strip', label: 'Remove them all' }]} />
      {strip === 'edit' ? (
        <>{field('title', 'Title')}{field('author', 'Author')}{field('subject', 'Subject')}{field('keywords', 'Keywords', 'Separate keywords with commas.')}</>
      ) : (
        <p>Removes the title, author, dates and the name of the software used. The pages themselves don’t change.</p>
      )}
      {meta?.creator && <p className="hint">Made with {meta.creator}{meta.created && ` on ${meta.created}`}.</p>}
    </Workbench>
  )
}
