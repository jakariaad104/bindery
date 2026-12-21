import { StandardFonts, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField } from '@cantoo/pdf-lib'
import { openPdf } from './document'
import { canEncode } from './text'
import { UserError } from './types'

export type FieldValue = string | boolean
export interface FormField {
  name: string
  kind: 'text' | 'check' | 'choice'
  multiline: boolean
  options: string[]
  value: FieldValue
}

export async function readForm(bytes: Uint8Array): Promise<FormField[]> {
  const doc = await openPdf(bytes)
  return doc.getForm().getFields().flatMap((field): FormField[] => {
    const base = { name: field.getName(), multiline: false, options: [] as string[] }
    if (field.isReadOnly()) return []
    if (field instanceof PDFTextField) {
      return [{ ...base, kind: 'text', multiline: field.isMultiline(), value: field.getText() ?? '' }]
    }
    if (field instanceof PDFCheckBox) return [{ ...base, kind: 'check', value: field.isChecked() }]
    if (field instanceof PDFRadioGroup) {
      return [{ ...base, kind: 'choice', options: field.getOptions(), value: field.getSelected() ?? '' }]
    }
    if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      return [{ ...base, kind: 'choice', options: field.getOptions(), value: field.getSelected()[0] ?? '' }]
    }
    return []
  })
}

export async function fillForm(bytes: Uint8Array, values: Record<string, FieldValue>, flatten: boolean): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  const form = doc.getForm()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const [name, value] of Object.entries(values)) {
    const field = form.getField(name)
    if (field instanceof PDFTextField) {
      if (!canEncode(font, String(value).replace(/\s/g, ' '))) {
        throw new UserError('Form fields only support Western European letters. For other scripts, use "Edit PDF" to add the text.')
      }
      field.setText(String(value))
    } else if (field instanceof PDFCheckBox) {
      if (value) field.check()
      else field.uncheck()
    }
    else if (field instanceof PDFRadioGroup || field instanceof PDFDropdown || field instanceof PDFOptionList) {
      if (value) field.select(String(value))
      else field.clear()
    }
  }
  if (flatten) form.flatten()
  return doc.save()
}
