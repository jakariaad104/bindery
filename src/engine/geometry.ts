import {
  concatTransformationMatrix,
  popGraphicsState,
  pushGraphicsState,
  type PDFPage,
} from '@cantoo/pdf-lib'

export type Matrix = [number, number, number, number, number, number]
export interface Box { x: number; y: number; width: number; height: number }

/**
 * A page as the reader sees it. PDF pages can be rotated and can have a crop box
 * that doesn't start at 0,0, so "10 points from the left edge" means something
 * different on each page. Everything we draw is positioned in visual space, with
 * its origin at the bottom left of the displayed page, and converted here.
 */
export interface VisualPage {
  width: number
  height: number
  toPage: Matrix
  fromPage: Matrix
}

export function visualPage(box: Box, rotation: number): VisualPage {
  const { x, y, width: w, height: h } = box
  const turn = ((rotation % 360) + 360) % 360
  switch (turn) {
    case 90:
      return { width: h, height: w, toPage: [0, 1, -1, 0, x + w, y], fromPage: [0, -1, 1, 0, -y, x + w] }
    case 180:
      return { width: w, height: h, toPage: [-1, 0, 0, -1, x + w, y + h], fromPage: [-1, 0, 0, -1, x + w, y + h] }
    case 270:
      return { width: h, height: w, toPage: [0, -1, 1, 0, x, y + h], fromPage: [0, 1, -1, 0, y + h, -x] }
    default:
      return { width: w, height: h, toPage: [1, 0, 0, 1, x, y], fromPage: [1, 0, 0, 1, -x, -y] }
  }
}

export const applyMatrix = ([a, b, c, d, e, f]: Matrix, x: number, y: number): [number, number] => [
  a * x + c * y + e,
  b * x + d * y + f,
]

/** Maps a rectangle through a matrix that only rotates in quarter turns. */
export function mapBox(matrix: Matrix, box: Box): Box {
  const [x1, y1] = applyMatrix(matrix, box.x, box.y)
  const [x2, y2] = applyMatrix(matrix, box.x + box.width, box.y + box.height)
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
}

export const visualOf = (page: PDFPage) => visualPage(page.getCropBox(), page.getRotation().angle)

/** Runs draw calls in visual space, whatever the page's rotation or crop. */
export function drawVisual(page: PDFPage, draw: (view: VisualPage) => void) {
  const view = visualOf(page)
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...view.toPage))
  draw(view)
  page.pushOperators(popGraphicsState())
}
