import { somarDias } from '../datas'
import { calcularItens, escolhasPadrao, nutrientesDe, somar, totalRefeicao, type ContextoDieta, type Totais } from './contas'
import { gramasPorMedida } from './medidas'
import { CHAVES_NUTRIENTES, type EscolhasRefeicao, type EstadoRefeicao, type ItemExtra, type MotivoDesvio, type Nutrientes, type PlanoAlimentar, type RefeicaoPlano, type RegistroRefeicao } from './tipos'

// Registros do que foi comido e as contas em cima deles: comido por refeição, plano contra comido no dia e
// aderência da semana. Um registro por refeição por dia; sem registro, a refeição conta como "sem registro".

export const idRegistro = (dia: string, refeicaoId: string) => `${dia}:${refeicaoId}`

/** Registro novo de uma refeição. "Segui" leva todos os itens; para "comi outra coisa no lugar", passe todos os índices em `desmarcados`. */
export function novoRegistro(d: {
  dia: string; refeicaoId: string; planoId: string; estado: EstadoRefeicao | null; agora: Date
  escolhas?: EscolhasRefeicao; desmarcados?: number[]; extras?: ItemExtra[]; motivo?: MotivoDesvio | null
}): RegistroRefeicao {
  return {
    id: idRegistro(d.dia, d.refeicaoId), dia: d.dia, refeicaoId: d.refeicaoId, planoId: d.planoId, estado: d.estado,
    escolhas: d.escolhas ?? escolhasPadrao(), desmarcados: d.desmarcados ?? [], extras: d.extras ?? [], motivo: d.motivo ?? null,
    atualizadoEm: d.agora.toISOString(),
  }
}

/** Nutrientes de um extra. Texto livre só tem kcal (o resto fica sem dado). */
export function nutrientesDoExtra(e: ItemExtra, ctx: ContextoDieta): Nutrientes {
  if (e.tipo === 'livre') {
    const r = nutrientesDe(null, null)
    r.kcal = Number.isFinite(e.kcal) ? e.kcal : 0
    return r
  }
  const alimento = ctx.tabela.get(e.alimentoId) ?? null
  const { gramas } = gramasPorMedida(alimento ? e.alimentoId : null, e.medida, ctx.ajustes)
  return nutrientesDe(alimento, gramas === null ? null : e.quantidade * gramas)
}

/**
 * O que foi comido numa refeição registrada: itens do plano (da variante e opções escolhidas) menos os desmarcados,
 * mais os extras. "Segui" ignora os desmarcados. Sem estado (só escolhas), devolve null.
 */
export function comidoDaRefeicao(refeicao: RefeicaoPlano, reg: RegistroRefeicao | null | undefined, ctx: ContextoDieta): Totais | null {
  if (!reg || reg.estado === null) return null
  const itens = calcularItens(refeicao, reg.escolhas, ctx)
  const fora = reg.estado === 'segui' ? new Set<number>() : new Set(reg.desmarcados)
  return somar([...itens.filter((i) => !fora.has(i.indice)).map((i) => i.nutrientes), ...reg.extras.map((e) => nutrientesDoExtra(e, ctx))])
}

export interface ResumoRefeicaoDia {
  refeicaoId: string
  estado: EstadoRefeicao | null
  /** Plano com as escolhas do dia. */
  plano: Totais
  /** null: refeição sem registro. */
  comido: Totais | null
}

export interface ResumoDia {
  dia: string
  /** Plano do dia inteiro, com as escolhas feitas (variantes, opções e assados). */
  plano: Totais
  /** Só as refeições registradas, para comparar com o comido sem punir as que faltam registrar. */
  planoRegistrado: Totais
  comido: Totais
  registradas: string[]
  /** Todas as refeições do plano registradas. */
  completo: boolean
  /** comido menos planoRegistrado, em kcal. */
  diferencaKcal: number
  porRefeicao: ResumoRefeicaoDia[]
}

/** Plano contra comido num dia. `registros` pode trazer outros dias: só os do dia entram. */
export function resumirDia(plano: PlanoAlimentar, dia: string, registros: readonly RegistroRefeicao[], ctx: ContextoDieta): ResumoDia {
  const doDia = new Map(registros.filter((r) => r.dia === dia).map((r) => [r.refeicaoId, r]))
  const porRefeicao = plano.refeicoes.map((r): ResumoRefeicaoDia => {
    const reg = doDia.get(r.id)
    return { refeicaoId: r.id, estado: reg?.estado ?? null, plano: totalRefeicao(r, reg?.escolhas ?? escolhasPadrao(), ctx), comido: comidoDaRefeicao(r, reg, ctx) }
  })
  const feitas = porRefeicao.filter((x) => x.comido !== null)
  const planoRegistrado = somar(feitas.map((x) => x.plano))
  const comido = somar(feitas.map((x) => x.comido!))
  return {
    dia, plano: somar(porRefeicao.map((x) => x.plano)), planoRegistrado, comido,
    registradas: feitas.map((x) => x.refeicaoId), completo: feitas.length === plano.refeicoes.length && plano.refeicoes.length > 0,
    diferencaKcal: comido.valores.kcal - planoRegistrado.valores.kcal, porRefeicao,
  }
}

/** Abaixo disso (em kcal), o dia "ficou dentro do plano". */
export const TOLERANCIA_DIA_KCAL = 30
export type ComparacaoDia = { situacao: 'dentro' | 'acima' | 'abaixo'; kcal: number }
export function compararComPlano(diferencaKcal: number): ComparacaoDia {
  const kcal = Math.round(Math.abs(diferencaKcal))
  return { situacao: kcal < TOLERANCIA_DIA_KCAL ? 'dentro' : diferencaKcal > 0 ? 'acima' : 'abaixo', kcal }
}

// ---------- semana ----------

/** Os 7 dias que terminam em `fim` (inclusive), do mais antigo para o mais novo. */
export const diasDaSemanaAte = (fim: string): string[] => Array.from({ length: 7 }, (_, i) => somarDias(fim, i - 6))

export interface AderenciaSemana {
  segui: number
  troquei: number
  sai: number
  /** Refeições registradas na semana. */
  registradas: number
  /** Seguidas mais trocadas: "N de M refeições registradas ficaram no plano". */
  noPlano: number
  /** Dias × refeições do plano. */
  possiveis: number
  semRegistro: number
  /** Motivos de troca ou saída, do mais frequente para o menos. */
  motivos: { motivo: MotivoDesvio; vezes: number }[]
}

/** Conta a semana. Sem sequência que zera: um dia fora do plano não apaga os outros. */
export function aderenciaSemana(registros: readonly RegistroRefeicao[], dias: readonly string[], refeicoesPorDia: number): AderenciaSemana {
  const conjunto = new Set(dias)
  const c = { segui: 0, troquei: 0, sai: 0 }
  const mot = new Map<MotivoDesvio, number>()
  for (const r of registros) {
    if (!conjunto.has(r.dia) || r.estado === null) continue
    c[r.estado]++
    if (r.motivo && r.estado !== 'segui') mot.set(r.motivo, (mot.get(r.motivo) ?? 0) + 1)
  }
  const registradas = c.segui + c.troquei + c.sai
  const possiveis = dias.length * refeicoesPorDia
  return {
    ...c, registradas, noPlano: c.segui + c.troquei, possiveis, semRegistro: Math.max(0, possiveis - registradas),
    motivos: [...mot].map(([motivo, vezes]) => ({ motivo, vezes })).sort((a, b) => b.vezes - a.vezes),
  }
}

/**
 * Média de vários dias (para a semana): soma dividida pelo número de dias. As contagens de itens com e sem dado
 * também viram média por dia, para o aviso de "dado parcial" valer como num dia só (somadas, quase tudo ficaria parcial).
 */
export function mediaDeTotais(lista: readonly Totais[]): Totais {
  const s = somar(lista)
  const n = lista.length
  if (!n) return s
  for (const k of CHAVES_NUTRIENTES) {
    s.valores[k] /= n
    s.semDado[k] = Math.round(s.semDado[k] / n)
    // arredonda para cima: um nutriente que tem dado em algum dia não pode virar "nenhum item com dado"
    s.comDado[k] = Math.ceil(s.comDado[k] / n)
  }
  return s
}
