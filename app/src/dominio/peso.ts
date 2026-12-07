import { CONFIG } from './config'
import { somarDias } from './datas'

export type ResultadoPeso = { ok: true; kg: number } | { ok: false; erro: string }

/** Aceita vírgula ou ponto, 30,0 a 300,0 kg, uma casa decimal (RN3). */
export function lerPeso(texto: string): ResultadoPeso {
  const t = texto.trim().replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(t)) return { ok: false, erro: 'Digite o peso em quilos, por exemplo 84,2.' }
  const kg = Math.round(parseFloat(t) * 10) / 10
  if (kg < CONFIG.weightMin || kg > CONFIG.weightMax) {
    return { ok: false, erro: 'Peso fora do esperado, confere? Aceito de 30,0 a 300,0 kg.' }
  }
  return { ok: true, kg }
}

export const precisaConfirmarPeso = (kg: number, ultimo: number | null): boolean =>
  ultimo !== null && Math.abs(kg - ultimo) > CONFIG.weightConfirmDelta

export const formatarKg = (kg: number) => kg.toFixed(1).replace('.', ',')

export interface PontoPeso { dia: string; kg: number }

/** Média móvel de 7 dias usando só os dias com dado, sem interpolar (RN18). */
export function mediaMovel7(pontos: PontoPeso[]): PontoPeso[] {
  return pontos.map((p) => {
    const ini = somarDias(p.dia, -6)
    const janela = pontos.filter((q) => q.dia >= ini && q.dia <= p.dia)
    const media = janela.reduce((s, q) => s + q.kg, 0) / janela.length
    return { dia: p.dia, kg: Math.round(media * 100) / 100 }
  })
}
