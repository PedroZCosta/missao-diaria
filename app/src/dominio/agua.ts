import { CONFIG } from './config'
import type { WaterLog } from './tipos'

export type EstadoAgua = Pick<WaterLog, 'bottle1' | 'bottle2' | 'half_cups'>
export const aguaVazia = (): EstadoAgua => ({ bottle1: false, bottle2: false, half_cups: 0 })

export const totalAgua = (w: EstadoAgua): number =>
  CONFIG.bottleMl * (Number(w.bottle1) + Number(w.bottle2)) + CONFIG.halfCupMl * w.half_cups

export const metaAguaBatida = (w: EstadoAgua) => totalAgua(w) >= CONFIG.waterGoalMl
export const podeAddMeioCopo = (w: EstadoAgua) => totalAgua(w) + CONFIG.halfCupMl <= CONFIG.waterMaxMl
export const podeDesfazer = (w: EstadoAgua) => w.half_cups > 0

export function alternarGarrafa(w: EstadoAgua, n: 1 | 2): EstadoAgua {
  const prox = { ...w, [n === 1 ? 'bottle1' : 'bottle2']: !(n === 1 ? w.bottle1 : w.bottle2) }
  return totalAgua(prox) > CONFIG.waterMaxMl ? w : prox
}
export const addMeioCopo = (w: EstadoAgua): EstadoAgua => (podeAddMeioCopo(w) ? { ...w, half_cups: w.half_cups + 1 } : w)
/** RN95: total do dia no múltiplo de 250 ml mais próximo, primeiro em garrafas de 1,5 L e depois em meios copos. */
export function aguaDoTotal(ml: number): EstadoAgua {
  const total = Math.round(ml / CONFIG.halfCupMl) * CONFIG.halfCupMl
  const garrafas = Math.min(2, Math.floor(total / CONFIG.bottleMl))
  return { bottle1: garrafas >= 1, bottle2: garrafas >= 2, half_cups: (total - garrafas * CONFIG.bottleMl) / CONFIG.halfCupMl }
}

export const desfazerMeioCopo = (w: EstadoAgua): EstadoAgua => (podeDesfazer(w) ? { ...w, half_cups: w.half_cups - 1 } : w)

/** 20 XP uma única vez no dia, ao chegar a 3 L (RN28). Recalculado a cada gravação, nunca duplica. */
export const xpAgua = (w: EstadoAgua | null): number => (w && metaAguaBatida(w) ? CONFIG.xp.water : 0)

export function litros(ml: number): string {
  return `${(+(ml / 1000).toFixed(2)).toString().replace('.', ',')} L`
}
export function textoAgua(ml: number): string {
  const acima = ml > CONFIG.waterGoalMl ? ', acima da meta' : ''
  return `${litros(ml)} de ${litros(CONFIG.waterGoalMl)}${acima}`
}
