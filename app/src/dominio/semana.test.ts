import { describe, expect, it } from 'vitest'
import { horasEMinutos, limitesDaSemana, resumoDaSemana, semanaInicial } from './semana'
import type { Checkin, Expense, WaterLog } from './tipos'

const ck = (day: string, kind: Checkin['kind'], p: Partial<Checkin> = {}): Checkin => ({
  id: `${day}:${kind}`, day, kind, sleep_hours: null, sleep_quality: null, energy: null, workout_status: null, diet_score: null,
  created_at: `${day}T10:00:00Z`, updated_at: `${day}T10:00:00Z`, ...p,
})
const agua = (day: string, b1: boolean, b2: boolean): WaterLog => ({ day, bottle1: b1, bottle2: b2, half_cups: 0, total_ml: 0, xp_granted: false, updated_at: `${day}T12:00:00.000Z` })
const gasto = (id: string, day: string, cents: number): Expense => ({ id, day, category: 'Mercado', amount_cents: cents, note: null, checkin_id: null, updated_at: `${day}T12:00:00.000Z` })

describe('qual semana abre (M4)', () => {
  it('na segunda abre a semana passada, nos outros dias esta', () => {
    expect(semanaInicial('2026-12-07')).toBe('passada')
    expect(semanaInicial('2026-12-08')).toBe('esta')
    expect(semanaInicial('2026-12-13')).toBe('esta')
  })
  it('limites da semana passada e desta', () => {
    expect(limitesDaSemana('2026-12-07', 'passada')).toEqual({ seg: '2026-11-30', dom: '2026-12-06' })
    expect(limitesDaSemana('2026-12-09', 'esta')).toEqual({ seg: '2026-12-07', dom: '2026-12-13' })
  })
})

describe('resumo da semana (M4)', () => {
  const dias = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']
  const dados = {
    checkins: [
      ...dias.flatMap((d) => [ck(d, 'morning', { sleep_hours: 7 }), ck(d, 'night', { workout_status: 'done', diet_score: 3 })]),
      ck('2026-12-02', 'morning', { sleep_hours: 8 }),
      ck('2026-12-07', 'morning', { sleep_hours: 9 }), // outra semana
    ],
    water_logs: [...dias.map((d) => agua(d, true, true)), agua('2026-12-02', true, false)],
    expenses: [...dias.map((d, i) => gasto(`g${i}`, d, 6000)), gasto('fixo:2026-12:natacao', '2026-12-05', 9900), gasto('x', '2026-12-07', 100)],
  }
  const pesos = [{ dia: '2026-11-26', kg: 71.8 }, { dia: '2026-11-27', kg: 71.6 }, { dia: '2026-12-03', kg: 71.2 }, { dia: '2026-12-05', kg: 71.0 }]
  it('conta os hábitos da semana passada vista na segunda 7/12', () => {
    const r = resumoDaSemana(dados, pesos, '2026-11-30', '2026-12-07')
    expect(r).toEqual({
      checkins: 5, treino: 4, dietaNoPlano: 4, agua3L: 4, sonoMedio: 7.2, pesoMedio: 71.1, pesoVariacao: -0.6, gastos: 33900,
    })
  })
  it('esta semana conta só até hoje; sem registro vem null, nunca zero', () => {
    const r = resumoDaSemana(dados, pesos, '2026-12-07', '2026-12-07')
    expect(r.checkins).toBe(1)
    expect(r.sonoMedio).toBe(9)
    expect(r.treino).toBeNull()
    expect(r.dietaNoPlano).toBeNull()
    expect(r.agua3L).toBeNull()
    expect(r.pesoMedio).toBeNull()
    expect(r.gastos).toBe(100)
  })
  it('noite com "pulei" conta como registro de treino com zero vezes', () => {
    const r = resumoDaSemana({ checkins: [ck('2026-12-07', 'night', { workout_status: 'skipped' })], water_logs: [], expenses: [] }, [], '2026-12-07', '2026-12-08')
    expect(r.treino).toBe(0)
    expect(r.gastos).toBeNull()
  })
  it('formata horas e minutos', () => {
    expect(horasEMinutos(7.1666)).toBe('7 h 10')
    expect(horasEMinutos(8)).toBe('8 h')
    expect(horasEMinutos(6.5)).toBe('6 h 30')
  })
})
