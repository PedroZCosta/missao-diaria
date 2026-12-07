import { CONFIG } from './config'
import { diaDaSemana, somarDias } from './datas'

export interface EntradaSequencia {
  diasAtivos: Set<string> // dias com check-in da manhã ou da noite (RN11)
  diasFolga: Set<string> // folgas declaradas
  hoje: string
}
export interface Sequencia { atual: number; recorde: number; escudos: number }

/** Domingo vem como folga padrão (RN12). */
export const ehFolga = (dia: string, folgas: Set<string>) => folgas.has(dia) || diaDaSemana(dia) === 0

/**
 * Sequência com folga e escudo (RN11 a RN14).
 * Dia ativo soma; folga sem check-in não quebra nem soma; dia perdido gasta um escudo ou zera a sequência.
 * Hoje ainda não conta como perdido. Recorde e XP nunca são perdidos.
 */
export function calcularSequencia({ diasAtivos, diasFolga, hoje }: EntradaSequencia): Sequencia {
  const ativos = [...diasAtivos].filter((d) => d <= hoje).sort()
  if (!ativos.length) return { atual: 0, recorde: 0, escudos: 0 }
  let atual = 0, recorde = 0, escudos = 0
  for (let d = ativos[0]; d <= hoje; d = somarDias(d, 1)) {
    if (diasAtivos.has(d)) {
      atual++
      if (atual % CONFIG.shieldEvery === 0) escudos = Math.min(CONFIG.shieldMax, escudos + 1)
      recorde = Math.max(recorde, atual)
    } else if (ehFolga(d, diasFolga) || d === hoje) {
      continue
    } else if (escudos > 0) {
      escudos--
    } else {
      atual = 0
    }
  }
  return { atual, recorde, escudos }
}
