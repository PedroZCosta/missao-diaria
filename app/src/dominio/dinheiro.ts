import { CONFIG } from './config'

export type ResultadoValor = { ok: true; cents: number } | { ok: false; erro: string }

/** Converte "1.234,56", "12,5" ou "R$ 20" em centavos inteiros (RN5, CA7). */
export function lerReais(texto: string): ResultadoValor {
  let t = texto.replace(/R\$|\s/g, '')
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return { ok: false, erro: 'Digite um valor em reais, por exemplo 25,90.' }
  const cents = Math.round(parseFloat(t) * 100)
  if (cents <= 0) return { ok: false, erro: 'O valor precisa ser maior que zero.' }
  if (cents > CONFIG.expenseMaxCents) return { ok: false, erro: 'O valor máximo é R$ 99.999,99.' }
  return { ok: true, cents }
}

export function reais(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ')
}
