import { diasEntre, somarDias } from '../datas'
import { mediaMovel7, type PontoPeso } from '../peso'

// Dieta x balança: peso de tendência (média móvel de 7 dias), ritmo em kg por semana (reta pelos pontos, sem os
// suspeitos), projeção até a meta e gasto estimado pelo que foi comido mais o déficit que a balança mostra.
// Os pontos vêm de `pesosPorDia` (dados/derivados.ts), já um por dia.

/** Diferença entre dois dias seguidos acima da qual a pesagem é suspeita: não dá para perder ou ganhar isso de gordura. */
export const SALTO_SUSPEITO_KG = 2
/** Janela, em dias para cada lado, usada para decidir qual dos dois pontos do salto destoa. */
const JANELA_VIZINHOS = 7
export const KCAL_POR_KG = 7700
/** Mínimos para mostrar o ritmo. */
export const MIN_PESAGENS_RITMO = 3
export const MIN_DIAS_RITMO = 7

export interface PontoPesoAnalisado extends PontoPeso { suspeito: boolean }

const mediana = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Marca pesagens suspeitas: entre dois dias seguidos com diferença maior que SALTO_SUSPEITO_KG, fica suspeito o ponto
 * que mais se afasta da mediana dos vizinhos (até 7 dias para cada lado, sem os dois do salto). Sem vizinhos, nenhum.
 */
export function marcarSuspeitos(pontos: readonly PontoPeso[]): PontoPesoAnalisado[] {
  const ord = [...pontos].sort((a, b) => a.dia.localeCompare(b.dia))
  const suspeitos = new Set<string>()
  for (let i = 1; i < ord.length; i++) {
    const a = ord[i - 1]
    const b = ord[i]
    if (diasEntre(a.dia, b.dia) !== 1 || Math.abs(b.kg - a.kg) <= SALTO_SUSPEITO_KG) continue
    const viz = ord.filter((p) => p !== a && p !== b && Math.abs(diasEntre(a.dia, p.dia)) <= JANELA_VIZINHOS && !suspeitos.has(p.dia)).map((p) => p.kg)
    if (!viz.length) continue
    const m = mediana(viz)
    suspeitos.add(Math.abs(a.kg - m) >= Math.abs(b.kg - m) ? a.dia : b.dia)
  }
  return ord.map((p) => ({ ...p, suspeito: suspeitos.has(p.dia) }))
}

export type SituacaoMeta = 'sem-meta' | 'projetada' | 'ja-na-meta' | 'sem-queda' | 'poucos-dados'

export interface AnalisePeso {
  pontos: PontoPesoAnalisado[]
  /** Pontos usados nas contas (sem os suspeitos, a menos que `contarSuspeitos`). */
  usados: PontoPeso[]
  /** Média móvel de 7 dias dos pontos usados. */
  tendencia: PontoPeso[]
  /** Último valor da tendência. */
  kgTendencia: number | null
  ultimo: PontoPeso | null
  /** kg por semana (negativo = perdendo), pela reta de mínimos quadrados. null com poucos dados. */
  ritmoKgSemana: number | null
  metaKg: number | null
  /** Dia estimado para chegar à meta no ritmo atual. */
  projecao: { dia: string; semanas: number } | null
  situacaoMeta: SituacaoMeta
}

export function analisarPeso(pontos: readonly PontoPeso[], opcoes: { metaKg?: number | null; contarSuspeitos?: boolean } = {}): AnalisePeso {
  const marcados = marcarSuspeitos(pontos)
  const usados = marcados.filter((p) => opcoes.contarSuspeitos || !p.suspeito).map(({ dia, kg }) => ({ dia, kg }))
  const tendencia = mediaMovel7(usados)
  const kgTendencia = tendencia.at(-1)?.kg ?? null
  const metaKg = opcoes.metaKg ?? null
  const base = { pontos: marcados, usados, tendencia, kgTendencia, ultimo: marcados.length ? { dia: marcados.at(-1)!.dia, kg: marcados.at(-1)!.kg } : null, metaKg }

  const span = usados.length ? diasEntre(usados[0].dia, usados.at(-1)!.dia) : 0
  if (usados.length < MIN_PESAGENS_RITMO || span < MIN_DIAS_RITMO) return { ...base, ritmoKgSemana: null, projecao: null, situacaoMeta: 'poucos-dados' }

  // reta pelos pontos usados: x em dias desde o primeiro
  const xs = usados.map((p) => diasEntre(usados[0].dia, p.dia))
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = usados.reduce((a, p) => a + p.kg, 0) / usados.length
  let sxy = 0
  let sxx = 0
  usados.forEach((p, i) => { sxy += (xs[i] - mx) * (p.kg - my); sxx += (xs[i] - mx) ** 2 })
  const b = sxy / sxx
  const ritmoKgSemana = b * 7

  if (metaKg === null) return { ...base, ritmoKgSemana, projecao: null, situacaoMeta: 'sem-meta' }
  if (kgTendencia !== null && metaKg >= kgTendencia) return { ...base, ritmoKgSemana, projecao: null, situacaoMeta: 'ja-na-meta' }
  if (b >= 0 || kgTendencia === null) return { ...base, ritmoKgSemana, projecao: null, situacaoMeta: 'sem-queda' }
  const dias = (metaKg - kgTendencia) / b
  const ultimoDia = usados.at(-1)!.dia
  return { ...base, ritmoKgSemana, projecao: { dia: somarDias(ultimoDia, Math.round(dias)), semanas: dias / 7 }, situacaoMeta: 'projetada' }
}

// ---------- gasto estimado ----------

/** Janela de dias (até hoje) usada para a média do comido. */
export const JANELA_GASTO_DIAS = 14
/** Dias completos de registro (todas as refeições) na janela para mostrar o gasto estimado. */
export const MIN_DIAS_COMPLETOS_GASTO = 7
/** Diferença, em kcal por dia, abaixo da qual plano e balança "contam a mesma história". */
export const LIMIAR_CONCLUSAO_KCAL = 150

export interface DiaComido { dia: string; completo: boolean; kcal: number }

export type ConclusaoGasto = 'plano-mais-rapido' | 'balanca-mais-rapida' | 'mesma-historia'
export interface GastoEstimado {
  disponivel: boolean
  /** Quantos dias completos ainda faltam para mostrar (0 quando disponível). */
  faltamDias: number
  diasCompletos: number
  pesagens: number
  mediaComidaKcal: number | null
  /** kcal por dia abaixo do gasto que o ritmo da balança indica (7.700 kcal por kg). */
  deficitBalancaKcal: number | null
  /** Arredondado a 10 kcal. */
  gastoKcal: number | null
  /** Com o gasto pela fórmula: kg por semana que o plano faria esperar. */
  ritmoPeloPlanoKgSemana: number | null
  conclusao: ConclusaoGasto | null
}

/**
 * Gasto estimado pelos dados: média do comido nos dias completos da janela mais o déficit que a balança mostra.
 * Precisa de MIN_DIAS_COMPLETOS_GASTO dias completos e do ritmo do peso. Com `gastoFormulaKcal`, compara com o plano.
 */
export function estimarGasto(d: { analise: AnalisePeso; dias: readonly DiaComido[]; hoje: string; planoKcal: number; gastoFormulaKcal?: number | null }): GastoEstimado {
  const ini = somarDias(d.hoje, -(JANELA_GASTO_DIAS - 1))
  const completos = d.dias.filter((x) => x.completo && x.dia >= ini && x.dia <= d.hoje)
  const ritmo = d.analise.ritmoKgSemana
  const vazio = { diasCompletos: completos.length, pesagens: d.analise.usados.length, mediaComidaKcal: null, deficitBalancaKcal: null, gastoKcal: null, ritmoPeloPlanoKgSemana: null, conclusao: null }
  if (completos.length < MIN_DIAS_COMPLETOS_GASTO || ritmo === null) return { ...vazio, disponivel: false, faltamDias: Math.max(0, MIN_DIAS_COMPLETOS_GASTO - completos.length) }
  const media = completos.reduce((s, x) => s + x.kcal, 0) / completos.length
  const deficit = (-ritmo * KCAL_POR_KG) / 7
  const gasto = media + deficit
  let ritmoPlano: number | null = null
  let conclusao: ConclusaoGasto | null = null
  if (d.gastoFormulaKcal) {
    const deficitPlano = d.gastoFormulaKcal - d.planoKcal
    ritmoPlano = -(deficitPlano * 7) / KCAL_POR_KG
    conclusao = Math.abs(deficitPlano - deficit) <= LIMIAR_CONCLUSAO_KCAL ? 'mesma-historia' : deficitPlano > deficit ? 'plano-mais-rapido' : 'balanca-mais-rapida'
  }
  return { ...vazio, disponivel: true, faltamDias: 0, mediaComidaKcal: media, deficitBalancaKcal: deficit, gastoKcal: Math.round(gasto / 10) * 10, ritmoPeloPlanoKgSemana: ritmoPlano, conclusao }
}
