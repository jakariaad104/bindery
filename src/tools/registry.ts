import {
  Archive, ClipboardPen, Contrast, Crop, Droplets, EyeOff, FileImage, FileLock2, FileOutput, FileText, FileType2, Files, FormInput,
  Grid2x2, Hash, Images, Info, LayoutGrid, LockOpen, PenLine, RotateCw, ScanText, Scissors, Signature, Stamp, TextCursorInput, Trash2,
  Bookmark, Columns2, Eraser, FileInput, FlipHorizontal2, ImageDown, ListChecks, ListOrdered, Presentation, Ruler, Scaling, Sheet, Shuffle, Tag, Wrench,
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
  /** Also takes images alongside PDFs. */
  mixed?: boolean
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
const more = () => import('./more')
const editor = () => import('./Editor')

export const GROUPS: ToolGroup[] = [
  {
    name: 'Arrange pages',
    tools: [
      { id: 'merge', name: 'Merge PDFs', about: 'Join PDFs and images into one file', icon: Files, accepts: 'pdf', many: true, mixed: true, component: pick(pages, 'Merge') },
      { id: 'split', name: 'Split PDF', about: 'By pages, size, bookmarks or text', icon: Scissors, accepts: 'pdf', component: pick(pages, 'Split') },
      { id: 'organize', name: 'Organize pages', about: 'Reorder, copy, turn or insert pages', icon: LayoutGrid, accepts: 'pdf', component: pick(pages, 'Organize') },
      { id: 'extract', name: 'Extract pages', about: 'Save only the pages you pick', icon: FileOutput, accepts: 'pdf', component: pick(pages, 'Extract') },
      { id: 'delete', name: 'Delete pages', about: 'Remove pages you don’t need', icon: Trash2, accepts: 'pdf', component: pick(pages, 'Delete') },
      { id: 'rotate', name: 'Rotate pages', about: 'Fix sideways or upside-down pages', icon: RotateCw, accepts: 'pdf', component: pick(pages, 'Rotate') },
      { id: 'crop', name: 'Crop pages', about: 'Trim the margins', icon: Crop, accepts: 'pdf', component: pick(pages, 'CropTool') },
      { id: 'sheet', name: 'Pages per sheet', about: 'Fit 2, 4, 6 or 9 pages on each sheet', icon: Grid2x2, accepts: 'pdf', component: pick(pages, 'Sheet') },
      { id: 'resize', name: 'Resize pages', about: 'Change the paper size or add margins', icon: Scaling, accepts: 'pdf', component: pick(more, 'Resize') },
      { id: 'half', name: 'Split pages in half', about: 'Turn scans of an open book into pages', icon: Columns2, accepts: 'pdf', component: pick(more, 'Half') },
      { id: 'mix', name: 'Mix two files', about: 'Take turns, for fronts and backs of scans', icon: Shuffle, accepts: 'pdf', many: true, component: pick(more, 'Alternate') },
      { id: 'flip', name: 'Flip pages', about: 'Mirror pages left to right or top to bottom', icon: FlipHorizontal2, accepts: 'pdf', component: pick(more, 'Flip') },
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
      { id: 'bates', name: 'Bates numbering', about: 'Number the pages of many files in sequence', icon: ListOrdered, accepts: 'pdf', many: true, component: pick(more, 'Bates') },
      { id: 'bookmarks', name: 'Edit bookmarks', about: 'Add or change the table of contents', icon: Bookmark, accepts: 'pdf', component: pick(more, 'Bookmarks') },
      { id: 'clean', name: 'Remove markup', about: 'Take out comments, highlights and stamps', icon: Eraser, accepts: 'pdf', component: pick(more, 'CleanUp') },
    ],
  },
  {
    name: 'Convert',
    tools: [
      { id: 'images-to-pdf', name: 'Images to PDF', about: 'Turn photos and scans into a PDF', icon: Images, accepts: 'image', many: true, component: pick(convert, 'FromImages') },
      { id: 'word-to-pdf', name: 'Word to PDF', about: 'Convert .docx files and saved web pages', icon: FileInput, accepts: null, component: pick(convert, 'FromDocument') },
      { id: 'pdf-to-images', name: 'PDF to images', about: 'Save pages as JPG or PNG', icon: FileImage, accepts: 'pdf', component: pick(convert, 'ToImages') },
      { id: 'pdf-to-word', name: 'PDF to Word', about: 'Get the text as an editable document', icon: FileType2, accepts: 'pdf', component: pick(convert, 'ToWord') },
      { id: 'pdf-to-excel', name: 'PDF to Excel', about: 'Turn tables into a spreadsheet or CSV', icon: Sheet, accepts: 'pdf', component: pick(convert, 'ToExcel') },
      { id: 'pdf-to-powerpoint', name: 'PDF to PowerPoint', about: 'Make slides with text you can edit', icon: Presentation, accepts: 'pdf', component: pick(convert, 'ToSlides') },
      { id: 'pdf-to-text', name: 'PDF to text', about: 'Copy or save all the text', icon: FileText, accepts: 'pdf', component: pick(convert, 'ToText') },
      { id: 'extract-images', name: 'Extract images', about: 'Save every picture in a PDF', icon: ImageDown, accepts: 'pdf', component: pick(convert, 'Pictures') },
      { id: 'text-to-pdf', name: 'Text to PDF', about: 'Type or paste text and save it', icon: TextCursorInput, accepts: null, component: pick(convert, 'FromText') },
      { id: 'searchable', name: 'Make scan searchable', about: 'Recognize text in 10 languages', icon: ScanText, accepts: 'pdf', component: pick(convert, 'Searchable') },
      { id: 'straighten', name: 'Straighten scans', about: 'Level pages that were scanned at an angle', icon: Ruler, accepts: 'pdf', component: pick(more, 'Straighten') },
    ],
  },
  {
    name: 'Protect and manage',
    tools: [
      { id: 'compress', name: 'Compress PDF', about: 'Make the file smaller', icon: Archive, accepts: 'pdf', component: pick(secure, 'Compress') },
      { id: 'protect', name: 'Add password', about: 'Encrypt the file with AES-256', icon: FileLock2, accepts: 'pdf', component: pick(secure, 'Protect') },
      { id: 'unlock', name: 'Remove password', about: 'Save an unlocked copy of your file', icon: LockOpen, accepts: 'pdf', component: pick(secure, 'Unlock') },
      { id: 'redact', name: 'Redact PDF', about: 'Black out content permanently', icon: EyeOff, accepts: 'pdf', component: pick(editor, 'Redact') },
      { id: 'flatten', name: 'Flatten form', about: 'Lock in answers so they can’t be changed', icon: Droplets, accepts: 'pdf', component: pick(secure, 'Flatten') },
      { id: 'details', name: 'Document details', about: 'Edit or remove title, author and more', icon: Info, accepts: 'pdf', component: pick(secure, 'Details') },
      { id: 'grayscale', name: 'Make grayscale', about: 'Remove color, ready for printing', icon: Contrast, accepts: 'pdf', component: pick(secure, 'Grayscale') },
      { id: 'repair', name: 'Repair PDF', about: 'Rebuild a file that other apps won’t open', icon: Wrench, accepts: 'pdf', component: pick(more, 'Repair') },
      { id: 'rename', name: 'Rename by content', about: 'Name files after the title inside them', icon: Tag, accepts: 'pdf', many: true, component: pick(more, 'Rename') },
      { id: 'batch', name: 'Process many files', about: 'Run several steps on every file at once', icon: ListChecks, accepts: 'pdf', many: true, component: pick(more, 'Batch') },
    ],
  },
]

export const TOOLS = GROUPS.flatMap((group) => group.tools)
export const findTool = (id: string) => TOOLS.find((tool) => tool.id === id)
