import { FAMILIES, faceFile } from '../../engine/fonts'

let ready = false
/** Lets the page itself use the bundled fonts, so typing looks like the saved result. Each file loads on first use. */
export function registerFontFaces() {
  if (ready) return
  ready = true
  for (const { id, italic } of FAMILIES) {
    for (const bold of [false, true]) {
      for (const slanted of italic ? [false, true] : [false]) {
        const url = new URL(`vendor/fonts/${faceFile({ family: id, bold, italic: slanted })}`, document.baseURI)
        document.fonts.add(new FontFace(`Bindery ${id}`, `url("${url}")`, { weight: bold ? '700' : '400', style: slanted ? 'italic' : 'normal' }))
      }
    }
  }
}
