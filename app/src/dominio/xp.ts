import { CONFIG } from './config'
import { metaSono, xpSono } from './sono'
import { xpAgua } from './agua'
import type { AreaId, Checkin, DayGoal, WaterLog, XpEvent } from './tipos'

export interface EntradaXpDia {
  day: string
  morning: Checkin | null
  night: Checkin | null
  goals: DayGoal[]
  hasWeight: boolean
  water: WaterLog | null
  aportes?: number // aportes registrados neste dia lógico (RN55)
  metasConcluidas?: string[] // metas cujo aporte que cruzou o alvo foi registrado neste dia
}

/**
 * Eventos de XP do dia, derivados do estado do dia (idempotente: regravar o mesmo dia não duplica).
 * O teto diário corta o excedente na ordem dos eventos (RN9).
 */
export function eventosXpDoDia(e: EntradaXpDia): XpEvent[] {
  const bruto: Omit<XpEvent, 'id'>[] = []
  const add = (reason: string, area: AreaId | null, points: number, source_id = e.day) => {
    if (points > 0) bruto.push({ day: e.day, area_slug: area, points, reason, source_id })
  }
  if (e.morning) add('checkin_morning', null, CONFIG.xp.morning)
  if (e.night) add('checkin_night', null, CONFIG.xp.night)
  if (e.morning) add('sleep', 'sono', xpSono(e.morning.sleep_hours, metaSono(e.day)))
  if (e.hasWeight) add('weight', null, CONFIG.xp.weight)
  for (const g of e.goals) if (g.done) add('goal_done', g.area_slug, CONFIG.xp.goalDone, g.id)
  if (e.night?.workout_status === 'done') add('workout', 'treino', CONFIG.xp.workout)
  if (e.night?.diet_score === 3) add('diet', 'dieta', CONFIG.xp.dietBest)
  if (e.night?.diet_score === 2) add('diet', 'dieta', CONFIG.xp.dietMid)
  add('water', 'dieta', xpAgua(e.water))
  // poupança entra depois da água, sujeita ao mesmo teto (RN55): 15 por dia com aporte, 50 por meta concluída
  if (e.aportes) add('savings_deposit', null, CONFIG.xp.savingsDeposit)
  for (const id of e.metasConcluidas ?? []) add('savings_goal_done', null, CONFIG.xp.savingsGoalDone, id)

  let restante: number = CONFIG.dailyCap
  const saida: XpEvent[] = []
  for (const ev of bruto) {
    if (restante <= 0) break
    const pontos = Math.min(ev.points, restante)
    restante -= pontos
    saida.push({ ...ev, points: pontos, id: `${ev.reason}:${ev.source_id}` })
  }
  return saida
}

export const somaXp = (eventos: XpEvent[]) => eventos.reduce((s, x) => s + x.points, 0)

/** XP acumulado para o nível N: 100 x N^1,5, arredondado (RN10). */
export const limiteNivel = (n: number) => Math.round(100 * Math.pow(n, 1.5))

export interface Nivel { nivel: number; xpNoNivel: number; xpParaProximo: number }

/** Nível sobe e nunca desce: depende só do XP acumulado. Nível 1 é o piso. */
export function nivelDoXp(xp: number): Nivel {
  let n = 1
  while (xp >= limiteNivel(n + 1)) n++
  const base = n === 1 ? 0 : limiteNivel(n)
  return { nivel: n, xpNoNivel: xp - base, xpParaProximo: limiteNivel(n + 1) - base }
}

/** XP por área (RN348): soma por qualquer `slug`, inclusive o desconhecido; sem área vai para "geral", que sempre existe. */
export function xpPorArea(eventos: XpEvent[]): Record<string, number> {
  const r: Record<string, number> = { geral: 0 }
  for (const ev of eventos) {
    const k = ev.area_slug ?? 'geral'
    r[k] = (r[k] ?? 0) + ev.points
  }
  return r
}
