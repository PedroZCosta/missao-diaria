import { CONFIG } from './config'
import { ehFimDeSemana } from './datas'

/** Meta de sono pelo tipo de dia do check-in da manhã (RN23). Folga e feriado não mudam a meta. */
export const metaSono = (dia: string): number =>
  ehFimDeSemana(dia) ? CONFIG.sleepGoalWeekend : CONFIG.sleepGoalWeekday

/** XP de sono contra a meta do dia (RN25): cheio, metade se faltar até 1 h, zero abaixo. */
export function xpSono(horas: number | null, meta: number): number {
  if (horas === null) return 0
  if (horas >= meta) return CONFIG.xp.sleepFull
  if (horas >= meta - 1) return CONFIG.xp.sleepNear
  return 0
}

export const horasValidas = (h: number) => Number.isFinite(h) && h >= 0 && h <= 24 && (h * 2) % 1 === 0
export const formatarHoras = (h: number) => `${String(h).replace('.', ',')} h`
