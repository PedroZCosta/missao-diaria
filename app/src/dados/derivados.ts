import type { Dados } from './banco'
import { aguaVazia, type EstadoAgua } from '../dominio/agua'
import { calcularSequencia } from '../dominio/sequencia'
import { somaXp } from '../dominio/xp'
import { mesDe } from '../dominio/datas'
import type { PontoPeso } from '../dominio/peso'
import type { DayGoal } from '../dominio/tipos'

export const xpDoDia = (d: Dados, dia: string) => somaXp(d.xp_events.filter((e) => e.day === dia))

export const diasAtivos = (d: Dados) => new Set(d.checkins.map((c) => c.day))

export const sequenciaDe = (d: Dados, hoje: string) =>
  calcularSequencia({ diasAtivos: diasAtivos(d), diasFolga: new Set(d.rest_days.map((r) => r.day)), hoje })

export function aguaDe(d: Dados, dia: string): EstadoAgua {
  const w = d.water_logs.find((x) => x.day === dia)
  return w ? { bottle1: w.bottle1, bottle2: w.bottle2, half_cups: w.half_cups } : aguaVazia()
}

export const metasDoDia = (d: Dados, dia: string): DayGoal[] =>
  d.goals.filter((g) => g.day === dia).sort((a, b) => a.position - b.position)

/** Um ponto por dia: o peso digitado vale mais que o do Atalhos (RN7). */
export function pesosPorDia(d: Dados): PontoPeso[] {
  const porDia = new Map<string, number>()
  for (const w of [...d.weights].sort((a, b) => (a.source === 'manual' ? 1 : 0) - (b.source === 'manual' ? 1 : 0))) porDia.set(w.day, w.weight_kg)
  return [...porDia].map(([dia, kg]) => ({ dia, kg })).sort((a, b) => a.dia.localeCompare(b.dia))
}

export function gastosDoMes(d: Dados, mes: string) {
  const mapa = new Map<string, number>()
  for (const e of d.expenses) if (mesDe(e.day) === mes) mapa.set(e.category, (mapa.get(e.category) ?? 0) + e.amount_cents)
  const lista = [...mapa].map(([categoria, cents]) => ({ categoria, cents })).sort((a, b) => b.cents - a.cents)
  return { lista, total: lista.reduce((s, x) => s + x.cents, 0) }
}

export const primeiroDiaComDados = (d: Dados): string | null =>
  d.checkins.map((c) => c.day).sort()[0] ?? null
