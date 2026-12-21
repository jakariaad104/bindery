import { describe, expect, it } from 'vitest'
import { applyMatrix, mapBox, visualPage } from '../../src/engine/geometry'

const box = { x: 50, y: 80, width: 400, height: 560 }

describe.each([0, 90, 180, 270, -90, 450])('a page turned %i degrees', (angle) => {
  const view = visualPage(box, angle)
  it('swaps sides on quarter turns', () => {
    const sideways = Math.abs(angle / 90) % 2 === 1
    expect([view.width, view.height]).toEqual(sideways ? [560, 400] : [400, 560])
  })
  it('converts to page space and back', () => {
    const [x, y] = applyMatrix(view.fromPage, ...applyMatrix(view.toPage, 30, 70))
    expect([x, y]).toEqual([30, 70])
  })
  it('covers exactly the crop box', () => {
    expect(mapBox(view.toPage, { x: 0, y: 0, width: view.width, height: view.height })).toEqual(box)
  })
})

it('puts the visual bottom left of a page turned 90 degrees at its bottom right', () => {
  expect(applyMatrix(visualPage(box, 90).toPage, 0, 0)).toEqual([450, 80])
})
