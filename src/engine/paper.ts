/** Paper sizes in points. */
export const PAPER = { a3: [841.89, 1190.55], a4: [595.28, 841.89], a5: [419.53, 595.28], letter: [612, 792], legal: [612, 1008] } as const
export type Paper = keyof typeof PAPER
