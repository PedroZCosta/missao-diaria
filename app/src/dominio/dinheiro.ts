import { CONFIG } from './config'

export type ResultadoValor = { ok: true; cents: number } | { ok: false; erro: string }

/** Lê "1.234,56", "12,5" ou "R$ 20" em centavos inteiros, sem conferir limites; nulo quando o texto não é um valor. */
export function lerCentavos(texto: string): number | null {
  let t = texto.replace(/R\$|\s/g, '')
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(parseFloat(t) * 100) : null
}

export const ERRO_VALOR = 'Digite um valor em reais, por exemplo 25,90.'

/** Converte "1.234,56", "12,5" ou "R$ 20" em centavos inteiros (RN5, CA7). */
export function lerReais(texto: string): ResultadoValor {
  const cents = lerCentavos(texto)
  if (cents === null) return { ok: false, erro: ERRO_VALOR }
  if (cents <= 0) return { ok: false, erro: 'O valor precisa ser maior que zero.' }
  if (cents > CONFIG.expenseMaxCents) return { ok: false, erro: 'O valor máximo é R$ 99.999,99.' }
  return { ok: true, cents }
}

export function reais(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ')
}

/** Centavos como o usuário digita num campo de valor: 3200 vira "32,00" e 500000 vira "5.000,00". */
export const reaisDeCampo = (cents: number): string => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
