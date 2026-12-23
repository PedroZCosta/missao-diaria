import { gramasDaOpcao, type OrigemPeso } from './medidas'
import { NOMES_NUTRIENTES, REFERENCIAS_DIARIAS, UNIDADES, MICROS_A_VISTA, MICROS_DEMAIS } from './referencias'
import { normalizarTexto } from './texto'
import { CHAVES_NUTRIENTES, type AjustesDieta, type Alimento, type ChaveNutriente, type EscolhasRefeicao, type ItemPlano, type Nutrientes, type OpcaoPlano, type PlanoAlimentar, type RefeicaoPlano, type TabelaAlimentos } from './tipos'

// Contas da dieta, todas puras: totais por item, refeição e dia, regra do assado, percentuais dos macros e
// vitaminas e minerais contra a referência diária. "Sem dado" (null) nunca vira zero: é contado à parte.

/** O que as contas precisam além do plano: a tabela de alimentos e os ajustes do usuário. */
export interface ContextoDieta { tabela: TabelaAlimentos; ajustes: AjustesDieta }

export const ajustesVazios = (): AjustesDieta => ({ pesosMedida: {}, alimentoPorTexto: {}, medidaNoTotal: {}, confirmadas: [], metaKg: null, gastoFormulaKcal: null })
export const escolhasPadrao = (): EscolhasRefeicao => ({ variante: 0, opcoes: {}, assado: {} })

/** Regra do assado: pesar 30% a menos do alimento assado; as kcal são as da quantidade do plano. */
export const FATOR_ASSADO = 0.7
/** kcal por grama de proteína, carboidrato e gordura. */
export const KCAL_POR_GRAMA = { proteina: 4, carboidrato: 4, gordura: 9 } as const

/** Opção com os ajustes do usuário aplicados: alimento escolhido para o texto e gramas da medida. */
export interface OpcaoEfetiva {
  opcao: OpcaoPlano
  alimentoId: string | null
  alimento: Alimento | null
  gramas: number | null
  origemPeso: OrigemPeso
}

export function opcaoEfetiva(opcao: OpcaoPlano, ctx: ContextoDieta): OpcaoEfetiva {
  const chave = normalizarTexto(opcao.nome)
  const alimentoId = ctx.ajustes.alimentoPorTexto[chave] ?? opcao.alimentoId
  const alimento = (alimentoId && ctx.tabela.get(alimentoId)) || null
  const { gramas, origem } = gramasDaOpcao(opcao, alimento ? alimentoId : null, ctx.ajustes, chave)
  return { opcao, alimentoId: alimento ? alimentoId : null, alimento, gramas, origemPeso: origem }
}

/** Nutrientes de uma quantidade de um alimento. Sem alimento ou sem gramas, tudo fica sem dado. */
export function nutrientesDe(alimento: Alimento | null, gramas: number | null): Nutrientes {
  const r = {} as Nutrientes
  for (const k of CHAVES_NUTRIENTES) {
    const v = alimento?.por100[k]
    r[k] = alimento && gramas !== null && v !== null && v !== undefined ? (v * gramas) / 100 : null
  }
  return r
}

/** Soma de nutrientes. `semDado[k]` conta quantos itens não tinham o valor; `comDado[k]`, quantos tinham. */
export interface Totais {
  valores: Record<ChaveNutriente, number>
  semDado: Record<ChaveNutriente, number>
  comDado: Record<ChaveNutriente, number>
}

const zeros = () => Object.fromEntries(CHAVES_NUTRIENTES.map((k) => [k, 0])) as Record<ChaveNutriente, number>
export const totaisVazios = (): Totais => ({ valores: zeros(), semDado: zeros(), comDado: zeros() })
const ehTotais = (x: Nutrientes | Totais): x is Totais => 'valores' in x

export function somar(lista: readonly (Nutrientes | Totais)[]): Totais {
  const t = totaisVazios()
  for (const n of lista) {
    for (const k of CHAVES_NUTRIENTES) {
      if (ehTotais(n)) {
        t.valores[k] += n.valores[k]
        t.semDado[k] += n.semDado[k]
        t.comDado[k] += n.comDado[k]
      } else if (n[k] === null) t.semDado[k]++
      else {
        t.valores[k] += n[k] as number
        t.comDado[k]++
      }
    }
  }
  return t
}

export interface ItemCalculado {
  /** Índice do item na variante. */
  indice: number
  item: ItemPlano
  opcaoIndice: number
  opcao: OpcaoEfetiva
  /** Gramas que valem para as contas (null: peso desconhecido). */
  gramas: number | null
  /** Gramas a pesar no prato: com a regra do assado, 30% a menos. */
  gramasPesar: number | null
  assado: boolean
  nutrientes: Nutrientes
}

/** Variante válida das escolhas (volta para a principal se o índice não existir). */
export const varianteEscolhida = (r: RefeicaoPlano, e: EscolhasRefeicao) => (e.variante >= 0 && e.variante < r.variantes.length ? e.variante : 0)

/** Itens da refeição com a opção escolhida de cada "OU", a variante escolhida e a regra do assado. */
export function calcularItens(refeicao: RefeicaoPlano, escolhas: EscolhasRefeicao, ctx: ContextoDieta): ItemCalculado[] {
  const vi = varianteEscolhida(refeicao, escolhas)
  return refeicao.variantes[vi].itens.map((item, indice) => {
    const pedida = escolhas.opcoes[indice] ?? 0
    const opcaoIndice = pedida >= 0 && pedida < item.opcoes.length ? pedida : 0
    const opcao = opcaoEfetiva(item.opcoes[opcaoIndice], ctx)
    const assado = item.carboidrato && escolhas.assado[indice] === true
    const gramas = opcao.gramas
    return { indice, item, opcaoIndice, opcao, gramas, gramasPesar: gramas === null ? null : assado ? gramas * FATOR_ASSADO : gramas, assado, nutrientes: nutrientesDe(opcao.alimento, gramas) }
  })
}

export const totalItens = (itens: readonly ItemCalculado[]) => somar(itens.map((i) => i.nutrientes))
export const totalRefeicao = (refeicao: RefeicaoPlano, escolhas: EscolhasRefeicao, ctx: ContextoDieta) => totalItens(calcularItens(refeicao, escolhas, ctx))

/** Total do plano no dia, com as escolhas de cada refeição (ausente = principal e primeira opção de cada "OU"). */
export function totalDiaPlano(plano: PlanoAlimentar, escolhas: Readonly<Record<string, EscolhasRefeicao>>, ctx: ContextoDieta): { total: Totais; porRefeicao: Record<string, Totais> } {
  const porRefeicao: Record<string, Totais> = {}
  for (const r of plano.refeicoes) porRefeicao[r.id] = totalRefeicao(r, escolhas[r.id] ?? escolhasPadrao(), ctx)
  return { total: somar(Object.values(porRefeicao)), porRefeicao }
}

// ---------- macros ----------

export interface PercentuaisMacros { proteina: number; carboidrato: number; gordura: number }

/**
 * Parte das kcal de cada macro (4, 4 e 9 kcal por grama), em inteiros que somam 100 (maior resto).
 * Pode diferir um pouco do total de kcal da tabela, que não é exatamente 4/4/9.
 */
export function percentuaisMacros(t: Totais): PercentuaisMacros {
  const chaves = ['proteina', 'carboidrato', 'gordura'] as const
  const kcal = chaves.map((k) => Math.max(0, t.valores[k]) * KCAL_POR_GRAMA[k])
  const soma = kcal.reduce((a, b) => a + b, 0)
  if (!soma) return { proteina: 0, carboidrato: 0, gordura: 0 }
  const brutos = kcal.map((v) => (v / soma) * 100)
  const pisos = brutos.map(Math.floor)
  let resto = 100 - pisos.reduce((a, b) => a + b, 0)
  for (const [, i] of brutos.map((v, i) => [v - pisos[i], i] as const).sort((a, b) => b[0] - a[0])) if (resto-- > 0) pisos[i]++
  return { proteina: pisos[0], carboidrato: pisos[1], gordura: pisos[2] }
}

/** Gramas de cada macro por quilo de peso. */
export const gramasPorKg = (t: Totais, kg: number): PercentuaisMacros => ({
  proteina: t.valores.proteina / kg, carboidrato: t.valores.carboidrato / kg, gordura: t.valores.gordura / kg,
})

// ---------- vitaminas e minerais ----------

/** A partir de quantos itens sem o dado o total é marcado como parcial (como no protótipo). */
export const LIMIAR_PARCIAL = 3

export type SituacaoMicro = 'sem-dado' | 'abaixo' | 'adequado' | 'acima-do-limite'
export interface AvaliacaoMicro {
  chave: ChaveNutriente
  nome: string
  unidade: string
  /** null quando não há dado que permita dizer o total. */
  valor: number | null
  referencia: number
  limite: number | null
  /** Percentual da referência (ou do limite, no sódio). */
  percentual: number | null
  situacao: SituacaoMicro
  /** Alguns itens não têm o dado: o total real tende a ser maior. */
  parcial: boolean
  itensSemDado: number
  itensComDado: number
}

/** Abaixo de 70% da referência conta como "abaixo". */
export const PERCENTUAL_BAIXO = 70

/**
 * Compara o total com a referência diária. "Sem dado" quando nenhum item tem o valor, ou quando o total é ínfimo
 * (menos de 5% da referência) e muitos itens não têm o dado: aí o número diria mais sobre a tabela do que sobre a comida.
 */
export function avaliarMicronutrientes(t: Totais, chaves: readonly ChaveNutriente[] = [...MICROS_A_VISTA, ...MICROS_DEMAIS]): AvaliacaoMicro[] {
  return chaves.flatMap((k): AvaliacaoMicro[] => {
    const ref = REFERENCIAS_DIARIAS[k]
    if (!ref) return []
    const v = t.valores[k]
    const sem = t.semDado[k]
    const com = t.comDado[k]
    const base = { chave: k, nome: NOMES_NUTRIENTES[k], unidade: UNIDADES[k], referencia: ref.ref, limite: ref.limite ?? null, itensSemDado: sem, itensComDado: com }
    if (!com || (v < 0.05 * ref.ref && sem >= LIMIAR_PARCIAL)) return [{ ...base, valor: null, percentual: null, situacao: 'sem-dado' as const, parcial: false }]
    const percentual = ref.limite ? (v / ref.limite) * 100 : (v / ref.ref) * 100
    const situacao: SituacaoMicro = ref.limite ? (v > ref.limite ? 'acima-do-limite' : 'adequado') : percentual < PERCENTUAL_BAIXO ? 'abaixo' : 'adequado'
    return [{ ...base, valor: v, percentual, situacao, parcial: sem >= LIMIAR_PARCIAL }]
  })
}
