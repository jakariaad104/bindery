import type { PDFDocument } from '@cantoo/pdf-lib'
import { useEffect, useRef, useState } from 'react'
import { editContent, readPageContent, type PageEdits } from '../../engine/content'
import type { PageContent } from '../../engine/content/page'
import { extractPages } from '../../engine/pages'
import { UserError } from '../../engine/types'
import { useRenderDoc, type OpenDoc } from '../../state/hooks'

/** Reads what is already on a page, once it is close to being seen. */
export function usePageContent(source: PDFDocument | null, open: OpenDoc, index: number, near: boolean) {
  const [content, setContent] = useState<PageContent | null>(null)
  useEffect(() => {
    if (!source || !near) return
    let live = true
    readPageContent(source, open.doc, index).then((value) => live && setContent(value), () => { /* The page can still be drawn on. */ })
    return () => { live = false }
  }, [source, open, index, near])
  return content
}

/** Redraws a page with its edits applied, using the same code that saves the file. */
export function useEditedPage(bytes: Uint8Array, index: number, edits: PageEdits) {
  const page = useRef<Promise<Uint8Array> | null>(null)
  const [result, setResult] = useState<{ key: string; bytes?: Uint8Array; error?: string }>({ key: '' })
  const key = edits.text.length || edits.images.length ? JSON.stringify(edits) : ''
  useEffect(() => {
    if (!key) return setResult({ key: '' })
    let live = true
    void (async () => {
      page.current ??= extractPages(bytes, [index])
      try {
        const edited = await editContent(await page.current, new Map([[0, JSON.parse(key) as PageEdits]]))
        if (live) setResult({ key, bytes: edited })
      } catch (error) {
        if (live) setResult((current) => ({ ...current, key, error: error instanceof UserError ? error.message : 'That change couldn’t be made to this text.' }))
      }
    })()
    return () => { live = false }
  }, [bytes, index, key])
  return { open: useRenderDoc(key ? result.bytes : undefined), error: result.error, working: result.key !== key }
}
