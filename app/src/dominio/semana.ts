// Resumo dos hábitos de uma semana (M4), calculado na leitura a partir dos registros já gravados.
import { metaAguaBatida } from './agua'
import { diaDaSemana, segundaDaSemana, somarDias } from './datas'
import type { PontoPeso } from './peso'
import type { Checkin, Expense, WaterLog } from './tipos'

export type QualSemana = 'esta' | 'passada'

/** Na segunda-feira a semana nova está vazia: abre na passada (decisão 3, recomendada). */
export const semanaInicial = (hoje: string): QualSemana => (diaDaSemana(hoje) === 1 ? 'passada' : 'esta')

/** Segunda e domingo da semana escolhida. */
export function limitesDaSemana(hoje: string, qual: QualSemana): { seg: string; dom: string } {
  const seg = somarDias(segundaDaSemana(hoje), qual === 'passada' ? -7 : 0)
  return { seg, dom: somarDias(seg, 6) }
}

export interface ResumoSemana {
  checkins: number // dias com algum check-in
  treino: number | null // null = sem registro na semana
  dietaNoPlano: number | null
  agua3L: number | null
  sonoMedio: number | null // horas
  pesoMedio: number | null
  pesoVariacao: number | null // média desta semana menos a da anterior
  gastos: number | null // centavos
}

const media = (l: number[]) => (l.length ? l.reduce((s, x) => s + x, 0) / l.length : null)

/** Conta só de `seg` até `min(dom, hoje)`; hábito sem nenhum registro vem como null, nunca zero. */
export function resumoDaSemana(
  d: { checkins: Checkin[]; water_logs: WaterLog[]; expenses: Expense[] }, pesos: PontoPeso[], seg: string, hoje: string,
): ResumoSemana {
  const fim = somarDias(seg, 6) < hoje ? somarDias(seg, 6) : hoje
  const dentro = (dia: string) => dia >= seg && dia <= fim
  const cks = d.checkins.filter((c) => dentro(c.day))
  const noites = cks.filter((c) => c.kind === 'night')
  const comTreino = noites.filter((c) => c.workout_status !== null)
  const comDieta = noites.filter((c) => c.diet_score !== null)
  const aguas = d.water_logs.filter((w) => dentro(w.day))
  const sonos = cks.filter((c) => c.kind === 'morning' && c.sleep_hours !== null).map((c) => c.sleep_hours as number)
  const gastos = d.expenses.filter((e) => dentro(e.day))
  const pesoMedio = media(pesos.filter((p) => dentro(p.dia)).map((p) => p.kg))
  const segAnt = somarDias(seg, -7)
  const anterior = media(pesos.filter((p) => p.dia >= segAnt && p.dia < seg).map((p) => p.kg))
  return {
    checkins: new Set(cks.map((c) => c.day)).size,
    treino: comTreino.length ? comTreino.filter((c) => c.workout_status === 'done').length : null,
    dietaNoPlano: comDieta.length ? comDieta.filter((c) => c.diet_score === 3).length : null,
    agua3L: aguas.length ? aguas.filter((w) => metaAguaBatida(w)).length : null,
    sonoMedio: media(sonos),
    pesoMedio,
    pesoVariacao: pesoMedio !== null && anterior !== null ? Math.round((pesoMedio - anterior) * 10) / 10 : null,
    gastos: gastos.length ? gastos.reduce((s, e) => s + e.amount_cents, 0) : null,
  }
}

/** 7,1666 h vira "7 h 10"; hora cheia vira "8 h". */
export function horasEMinutos(h: number): string {
  const total = Math.round(h * 60)
  const min = total % 60
  return min ? `${Math.floor(total / 60)} h ${String(min).padStart(2, '0')}` : `${total / 60} h`
}
