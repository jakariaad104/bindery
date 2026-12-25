import {
  Archive, ClipboardPen, Contrast, Crop, Droplets, EyeOff, FileImage, FileLock2, FileOutput, FileText, FileType2, Files, FormInput,
  Grid2x2, Hash, Images, Info, LayoutGrid, LockOpen, PenLine, RotateCw, ScanText, Scissors, Signature, Stamp, TextCursorInput, Trash2,
  type LucideIcon,
} from 'lucide-react'
import { lazy, type ComponentType } from 'react'
import type { FileKind, WorkFile } from '../state/workspace'

export interface ToolProps { files: WorkFile[]; file: WorkFile }
export interface Tool {
  id: string
  name: string
  about: string
  icon: LucideIcon
  /** What the tool works on. Null means it starts from nothing. */
  accepts: FileKind | null
  /** Uses every open file instead of one. */
  many?: boolean
  component: ComponentType<ToolProps>
}
export interface ToolGroup { name: string; tools: Tool[] }

const pick = <K extends string>(load: () => Promise<Record<K, ComponentType<ToolProps>>>, key: K) =>
  lazy(async () => ({ default: (await load())[key] }))
const pages = () => import('./pages')
const mark = () => import('./mark')
const convert = () => import('./convert')
const secure = () => import('./secure')
const editor = () => import('./Editor')

export const GROUPS: ToolGroup[] = [
  {
    name: 'Arrange pages',
    tools: [
      { id: 'merge', name: 'Merge PDFs', about: 'Join several files into one', icon: Files, accepts: 'pdf', many: true, component: pick(pages, 'Merge') },
      { id: 'split', name: 'Split PDF', about: 'Cut one file into several', icon: Scissors, accepts: 'pdf', component: pick(pages, 'Split') },
      { id: 'organize', name: 'Organize pages', about: 'Reorder, copy, turn or insert pages', icon: LayoutGrid, accepts: 'pdf', component: pick(pages, 'Organize') },
      { id: 'extract', name: 'Extract pages', about: 'Save only the pages you pick', icon: FileOutput, accepts: 'pdf', component: pick(pages, 'Extract') },
      { id: 'delete', name: 'Delete pages', about: 'Remove pages you don’t need', icon: Trash2, accepts: 'pdf', component: pick(pages, 'Delete') },
      { id: 'rotate', name: 'Rotate pages', about: 'Fix sideways or upside-down pages', icon: RotateCw, accepts: 'pdf', component: pick(pages, 'Rotate') },
      { id: 'crop', name: 'Crop pages', about: 'Trim the margins', icon: Crop, accepts: 'pdf', component: pick(pages, 'CropTool') },
      { id: 'sheet', name: 'Pages per sheet', about: 'Fit 2, 4, 6 or 9 pages on each sheet', icon: Grid2x2, accepts: 'pdf', component: pick(pages, 'Sheet') },
    ],
  },
  {
    name: 'Edit and sign',
    tools: [
      { id: 'edit', name: 'Edit PDF', about: 'Change the text, images and links already there, or add new ones', icon: PenLine, accepts: 'pdf', component: pick(editor, 'Edit') },
      { id: 'sign', name: 'Sign PDF', about: 'Draw, type or upload a signature', icon: Signature, accepts: 'pdf', component: pick(editor, 'Sign') },
      { id: 'form-builder', name: 'Create a form', about: 'Add text boxes, checkboxes and lists to fill in', icon: ClipboardPen, accepts: 'pdf', component: pick(editor, 'FormBuilder') },
      { id: 'forms', name: 'Fill in a form', about: 'Complete the fields in a PDF form', icon: FormInput, accepts: 'pdf', component: pick(mark, 'Forms') },
      { id: 'watermark', name: 'Add watermark', about: 'Stamp text across the pages', icon: Stamp, accepts: 'pdf', component: pick(mark, 'Watermark') },
      { id: 'numbers', name: 'Add page numbers', about: 'Number pages, or add a header or footer', icon: Hash, accepts: 'pdf', component: pick(mark, 'Numbers') },
    ],
  },
  {
    name: 'Convert',
    tools: [
      { id: 'images-to-pdf', name: 'Images to PDF', about: 'Turn photos and scans into a PDF', icon: Images, accepts: 'image', many: true, component: pick(convert, 'FromImages') },
      { id: 'pdf-to-images', name: 'PDF to images', about: 'Save pages as JPG or PNG', icon: FileImage, accepts: 'pdf', component: pick(convert, 'ToImages') },
      { id: 'pdf-to-word', name: 'PDF to Word', about: 'Get the text as an editable document', icon: FileType2, accepts: 'pdf', component: pick(convert, 'ToWord') },
      { id: 'pdf-to-text', name: 'PDF to text', about: 'Copy or save all the text', icon: FileText, accepts: 'pdf', component: pick(convert, 'ToText') },
      { id: 'text-to-pdf', name: 'Text to PDF', about: 'Type or paste text and save it', icon: TextCursorInput, accepts: null, component: pick(convert, 'FromText') },
      { id: 'searchable', name: 'Make scan searchable', about: 'Recognize English text in scanned pages', icon: ScanText, accepts: 'pdf', component: pick(convert, 'Searchable') },
    ],
  },
  {
    name: 'Protect and shrink',
    tools: [
      { id: 'compress', name: 'Compress PDF', about: 'Make the file smaller', icon: Archive, accepts: 'pdf', component: pick(secure, 'Compress') },
      { id: 'protect', name: 'Add password', about: 'Encrypt the file with AES-256', icon: FileLock2, accepts: 'pdf', component: pick(secure, 'Protect') },
      { id: 'unlock', name: 'Remove password', about: 'Save an unlocked copy of your file', icon: LockOpen, accepts: 'pdf', component: pick(secure, 'Unlock') },
      { id: 'redact', name: 'Redact PDF', about: 'Black out content permanently', icon: EyeOff, accepts: 'pdf', component: pick(editor, 'Redact') },
      { id: 'flatten', name: 'Flatten form', about: 'Lock in answers so they can’t be changed', icon: Droplets, accepts: 'pdf', component: pick(secure, 'Flatten') },
      { id: 'details', name: 'Document details', about: 'Edit or remove title, author and more', icon: Info, accepts: 'pdf', component: pick(secure, 'Details') },
      { id: 'grayscale', name: 'Make grayscale', about: 'Remove color, ready for printing', icon: Contrast, accepts: 'pdf', component: pick(secure, 'Grayscale') },
    ],
  },
]

export const TOOLS = GROUPS.flatMap((group) => group.tools)
export const findTool = (id: string) => TOOLS.find((tool) => tool.id === id)
