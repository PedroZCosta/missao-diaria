import { describe, expect, it } from 'vitest'
import { faseDoCeu } from './ceu'

// Data fixa em hora local; só a hora e o minuto contam.
const as = (h: number, m = 0) => new Date(2026, 11, 22, h, m)

describe('fase do céu pela hora local', () => {
  it('amanhecer de 5h até antes das 8h', () => {
    expect(faseDoCeu(as(5))).toBe('amanhecer')
    expect(faseDoCeu(as(7, 59))).toBe('amanhecer')
  })
  it('dia de 8h até antes das 17h', () => {
    expect(faseDoCeu(as(8))).toBe('dia')
    expect(faseDoCeu(as(12, 30))).toBe('dia')
    expect(faseDoCeu(as(16, 59))).toBe('dia')
  })
  it('entardecer de 17h até antes das 19h30', () => {
    expect(faseDoCeu(as(17))).toBe('entardecer')
    expect(faseDoCeu(as(19, 29))).toBe('entardecer')
  })
  it('noite de 19h30 até antes das 5h, passando pela meia noite', () => {
    expect(faseDoCeu(as(19, 30))).toBe('noite')
    expect(faseDoCeu(as(23, 59))).toBe('noite')
    expect(faseDoCeu(as(0))).toBe('noite')
    expect(faseDoCeu(as(4, 59))).toBe('noite')
  })
})
