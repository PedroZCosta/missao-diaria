// Contas e textos puros das abas Dia, Análise e Peso da Dieta (separados das telas para poder testar).
import { compararComPlano, ehMedidaDireta, type ItemExtra, type MotivoDesvio, type OpcaoPlano, type PlanoAlimentar, type RegistroRefeicao } from '../dominio/dieta'
import { diasEntre, nomeDia } from '../dominio/datas'

export const fmt = (n: number, casas = 0) => n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
/** Número de nutriente: inteiro a partir de 10, uma casa abaixo disso. */
export const fmtNutri = (n: number) => fmt(n, Math.abs(n) < 10 && n !== 0 ? 1 : 0)
export const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`
export const diaMesAno = (dia: string) => `${diaMes(dia)}/${dia.slice(0, 4)}`

/** "Hoje", "Ontem" ou o dia da semana. */
export function rotuloDia(dia: string, hoje: string): string {
  const d = diasEntre(dia, hoje)
  if (d === 0) return 'Hoje'
  if (d === 1) return 'Ontem'
  const n = nomeDia(dia)
  return n.charAt(0).toUpperCase() + n.slice(1)
}

/** "ficou dentro do plano, com 12 kcal de diferença" ou "ficou 320 kcal acima do plano". Tom neutro. */
export function textoDiferenca(diferencaKcal: number, alvo = 'do plano'): string {
  const c = compararComPlano(diferencaKcal)
  if (c.situacao === 'dentro') return `ficou dentro ${alvo}, com ${fmt(c.kcal)} kcal de diferença`
  return `ficou ${fmt(c.kcal)} kcal ${c.situacao} ${alvo}`
}

const PLURAIS: Record<string, string> = {
  fatia: 'fatias', unidade: 'unidades', folha: 'folhas', 'colher de chá': 'colheres de chá', 'colher de sopa': 'colheres de sopa',
  'fatia grande': 'fatias grandes', xícara: 'xícaras', lata: 'latas', concha: 'conchas', pote: 'potes', copo: 'copos',
}
export const nomeMedida = (medida: string, quantidade: number) => (quantidade === 1 ? medida : PLURAIS[medida] ?? medida)

/** Quantidade curta de um item: "90 g", "200 ml" ou "2 fatias, 50 g" (sem peso conhecido: "2 fatias"). */
export function quantidadeCurta(op: Pick<OpcaoPlano, 'quantidade' | 'medida'>, gramas: number | null, unidade: 'g' | 'ml' = 'g'): string {
  if (ehMedidaDireta(op.medida)) return `${fmt(op.quantidade, op.quantidade % 1 ? 1 : 0)} ${op.medida}`
  const base = `${fmt(op.quantidade, op.quantidade % 1 ? 1 : 0)} ${nomeMedida(op.medida, op.quantidade)}`
  return gramas === null ? base : `${base}, ${fmt(gramas)} ${unidade}`
}

/** Primeiro trecho do nome da refeição: "Desjejum / Pós-treino" vira "Desjejum". */
export const nomeCurto = (nome: string) => nome.split(' /')[0]

/**
 * Refeição que pede atenção hoje: a última que já passou da hora sem registro; senão, a próxima sem registro.
 * Em outro dia, ou com tudo registrado, devolve -1.
 */
export function refeicaoPendente(plano: PlanoAlimentar, registrosDoDia: readonly RegistroRefeicao[], dia: string, hoje: string, horaAgora: string): number {
  if (dia !== hoje) return -1
  const feitas = new Set(registrosDoDia.filter((r) => r.dia === dia && r.estado !== null).map((r) => r.refeicaoId))
  const R = plano.refeicoes
  for (let i = R.length - 1; i >= 0; i--) if (!feitas.has(R[i].id) && R[i].hora <= horaAgora) return i
  return R.findIndex((r) => !feitas.has(r.id))
}

export const NOMES_MOTIVO: Record<MotivoDesvio, string> = { fome: 'Fome', rua: 'Rua', social: 'Social', esqueci: 'Esqueci', outro: 'Outro' }

/** "Comi no lugar dela" quando todos os itens do plano foram desmarcados; senão "comi além dela". */
export const modoSaida = (desmarcados: readonly number[], totalItens: number): 'lugar' | 'mais' =>
  totalItens > 0 && desmarcados.length >= totalItens ? 'lugar' : 'mais'

/** Texto curto de um extra: "Pão de queijo, 1 unidade" ou "Sobremesa (320 kcal estimadas)". */
export function textoExtra(e: ItemExtra, nomeAlimento: (id: string) => string): string {
  if (e.tipo === 'livre') return `${e.descricao} (${fmt(e.kcal)} kcal estimadas)`
  return `${nomeAlimento(e.alimentoId)}, ${quantidadeCurta({ quantidade: e.quantidade, medida: e.medida }, null)}`
}

/** Rótulo do botão de variante: "Plano" vira "Principal"; "Substituição 1", "Troca 1". */
export const rotuloVariante = (nome: string) => (nome === 'Plano' ? 'Principal' : nome.replace('Substituição', 'Troca'))

/** Sufixo para nomes repetidos na mesma refeição (duas frutas): "primeira", "segunda"... */
const ORDINAIS = ['primeira', 'segunda', 'terceira', 'quarta', 'quinta']
export function sufixosRepetidos(nomes: readonly string[]): (string | null)[] {
  const total = new Map<string, number>()
  for (const n of nomes) total.set(n, (total.get(n) ?? 0) + 1)
  const visto = new Map<string, number>()
  return nomes.map((n) => {
    if ((total.get(n) ?? 0) < 2) return null
    const i = visto.get(n) ?? 0
    visto.set(n, i + 1)
    return ORDINAIS[i] ?? `${i + 1}ª`
  })
}

/** Ritmo com sinal: "−0,16 kg" ou "+0,20 kg". */
export const textoRitmo = (kgSemana: number) => `${kgSemana < 0 ? '−' : '+'}${fmt(Math.abs(kgSemana), 2)} kg`

/** Lê um número digitado com vírgula ou ponto; null se não for número. */
export function lerNumero(texto: string): number | null {
  let t = texto.trim()
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '') // "2.890" é dois mil e oitocentos e noventa
  t = t.replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(t)) return null
  return parseFloat(t)
}

/** Reta de mínimos quadrados pelas pesagens usadas (a mesma conta do ritmo): kg no dia `d`. null com menos de 2 pontos. */
export function retaDoRitmo(usados: readonly { dia: string; kg: number }[]): ((dia: string) => number) | null {
  if (usados.length < 2) return null
  const ini = usados[0].dia
  const xs = usados.map((p) => diasEntre(ini, p.dia))
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = usados.reduce((a, p) => a + p.kg, 0) / usados.length
  let sxy = 0
  let sxx = 0
  usados.forEach((p, i) => { sxy += (xs[i] - mx) * (p.kg - my); sxx += (xs[i] - mx) ** 2 })
  if (!sxx) return null
  const b = sxy / sxx
  return (dia: string) => my + b * (diasEntre(ini, dia) - mx)
}

/** Explicação de uma pesagem suspeita: o salto para o vizinho do dia seguinte (ou do anterior). */
export function explicarSuspeito(pontos: readonly { dia: string; kg: number }[], dia: string): string | null {
  const i = pontos.findIndex((p) => p.dia === dia)
  if (i < 0) return null
  const p = pontos[i]
  const prox = pontos[i + 1] && diasEntre(p.dia, pontos[i + 1].dia) === 1 ? pontos[i + 1] : null
  const ant = pontos[i - 1] && diasEntre(pontos[i - 1].dia, p.dia) === 1 ? pontos[i - 1] : null
  const viz = prox && Math.abs(prox.kg - p.kg) >= (ant ? Math.abs(ant.kg - p.kg) : 0) ? prox : ant
  if (!viz) return null
  const dif = Math.abs(viz.kg - p.kg)
  const quando = viz === prox ? 'no dia seguinte' : 'no dia anterior'
  const direcao = (viz === prox ? viz.kg < p.kg : viz.kg > p.kg) ? 'a menos' : 'a mais'
  return `${quando} veio ${fmt(viz.kg, 1)} kg, ${fmt(dif, 1)} kg ${direcao} em 24 horas, o que não é mudança de gordura. Parece erro de pesagem.`
}
