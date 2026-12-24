// Orçamento do próprio bolso e metas de poupança (spec bolso-e-metas, RN30 a RN55).
// Regras puras: validação do bloco "bolso" da configuração, fórmulas, mapeamento, fixos e previsões.
import { CATEGORIAS_GASTO, CONFIG } from './config'
import { dataCompleta, diaCurto, ehDiaValido, localDe, mudarMes, nomeMes, somarDias } from './datas'
import { ERRO_VALOR, lerCentavos, lerReais, reais } from './dinheiro'
import { LIMITES } from './falar-prompts'
import type { Expense, FixedRemoval, SavingsDeposit } from './tipos'

export type ChaveOrcamento = 'alimentacao' | 'assinaturas' | 'transporte' | 'moradia' | 'saude' | 'lazer' | 'estudo' | 'outros'

/** RN33: categorias do orçamento e as de gasto somadas em cada uma. A primeira é o padrão do fixo automático. */
export const CHAVES_ORCAMENTO: Record<ChaveOrcamento, { nome: string; gastos: readonly string[] }> = {
  alimentacao: { nome: 'Alimentação', gastos: ['Mercado', 'Restaurante'] },
  assinaturas: { nome: 'Assinaturas', gastos: ['Assinaturas'] },
  transporte: { nome: 'Transporte', gastos: ['Transporte'] },
  moradia: { nome: 'Moradia e contas', gastos: ['Moradia'] },
  saude: { nome: 'Saúde', gastos: ['Saúde'] },
  lazer: { nome: 'Lazer e pessoal', gastos: ['Lazer'] },
  estudo: { nome: 'Estudo e faculdade', gastos: ['Estudo'] },
  outros: { nome: 'Outros', gastos: ['Outros'] },
}
export const CHAVES = Object.keys(CHAVES_ORCAMENTO) as ChaveOrcamento[]

/** Gasto com categoria desconhecida (o backup aceita qualquer texto) soma em Outros. */
export function chaveDoGasto(categoria: string): ChaveOrcamento {
  return CHAVES.find((k) => CHAVES_ORCAMENTO[k].gastos.includes(categoria)) ?? 'outros'
}

export type Calculo =
  | { tipo: 'fixo'; valor_cents: number; quantidade_mes: number }
  | { tipo: 'duracao'; preco_cents: number; meses: number }
  | { tipo: 'consumo_dia'; qtd_dia: number; tamanho_embalagem: number; preco_cents: number; dias_mes: number; unidade?: string }
  | { tipo: 'trajeto'; km_ida_volta: number; vezes_semana: number; semanas_mes: number; custo_km_cents: number }

export interface ItemBolso {
  id: string
  nome: string
  categoria: ChaveOrcamento
  pago_por: 'eu' | 'outro'
  ativo: boolean
  lancamento: 'manual' | 'automatico'
  dia: number // 1 a 31; acima do último dia do mês usa o último (RN42)
  categoria_gasto?: string
  observacao?: string
  calculo: Calculo
}
export interface MetaPoupanca {
  id: string
  nome: string
  alvo_cents: number
  guardado_inicial_cents: number
  aporte_mensal_cents: number
  ativa: boolean
}
/** RN363: de qual arquivo e quando a renda e os itens vieram. Informativo: inválido vira nulo, sem recusar o arquivo. */
export interface OrigemBolso { arquivo: string; importado_em: string }
export interface Bolso {
  renda_mensal_cents: number
  itens: ItemBolso[]
  metas: MetaPoupanca[]
  origem?: OrigemBolso | null
  // Adendo 3: ausentes valem lista vazia e nulo (configuração de antes da versão 7)
  entradas_extras?: EntradaExtra[]
  me_devem?: MeDevem[]
  extrato?: DadosExtrato | null
  /** Lápides das entradas extras e dos me devem apagados, para a junção entre aparelhos não trazer de volta (Adendo 3, revisão de segurança). */
  apagados?: Apagado[]
}

// ---------- entradas extras, "pago com", "me devem" e dados do extrato (Adendo 3, RN381 a RN393) ----------

export type TipoEntrada = 'ferias' | 'decimo_terceiro' | 'venda' | 'pix' | 'reembolso' | 'me_devem' | 'outra'
export const TIPOS_ENTRADA: Record<TipoEntrada, string> = {
  ferias: 'Férias', decimo_terceiro: '13º salário', venda: 'Venda', pix: 'Pix recebido', reembolso: 'Reembolso', me_devem: 'Recebi de quem me devia', outra: 'Outra',
}
/** RN381: o tipo "Recebi de quem me devia" só nasce pelo "Recebi". */
export const TIPOS_DA_TELA: TipoEntrada[] = ['ferias', 'decimo_terceiro', 'venda', 'pix', 'reembolso', 'outra']
/** RN385: um item do plano pago com a entrada naquele mês, com os gastos que são dele. */
export interface VinculoPago { item_id: string; mes: string; gastos: string[] }
export interface EntradaExtra {
  id: string
  dia: string
  valor_cents: number
  descricao: string
  tipo: TipoEntrada
  me_devem_id: string | null
  paga: VinculoPago[]
  atualizado_em: string
}
export interface MeDevem { id: string; quem: string; valor_cents: number; desde: string; nota: string | null; atualizado_em: string }
export interface PeriodoExtrato { fonte: 'conta' | 'cartao'; de: string; ate: string }
/**
 * RN372: impressões (HMAC) das contrapartes, sem o nome, com a chave aleatória que as gerou; RN378: períodos importados, sem nome de arquivo.
 * `atualizado_em` decide, entre dois aparelhos, de qual ficam a chave e as impressões (os períodos se somam).
 */
export interface DadosExtrato { contas_proprias: string[]; fontes_salario: string[]; periodos: PeriodoExtrato[]; chave?: string; atualizado_em?: string }
/** Marca de um registro apagado de `entradas_extras` ou `me_devem`, com o momento em que saiu. */
export interface Apagado { lista: 'entradas' | 'me_devem'; id: string; em: string }
export const LIMITES_EXTRAS = { entradas: 500, meDevem: 50, vinculos: 10, gastosVinculo: 10, impressoes: 20, periodos: 60, descricao: 80, quem: 40, nota: 80, apagados: 600 } as const

export const entradasDe = (b: Bolso | null | undefined): EntradaExtra[] => b?.entradas_extras ?? []
export const meDevemDe = (b: Bolso | null | undefined): MeDevem[] => b?.me_devem ?? []
export const extratoDe = (b: Bolso | null | undefined): DadosExtrato => b?.extrato ?? { contas_proprias: [], fontes_salario: [], periodos: [] }

/** RN32: custo mensal em número real, arredondado uma vez para centavo inteiro (meio para cima). */
export function custoMensal(c: Calculo): number {
  const bruto = c.tipo === 'fixo' ? c.valor_cents * c.quantidade_mes
    : c.tipo === 'duracao' ? c.preco_cents / c.meses
      : c.tipo === 'consumo_dia' ? (c.qtd_dia / c.tamanho_embalagem) * c.preco_cents * c.dias_mes
        : c.km_ida_volta * c.vezes_semana * c.semanas_mes * c.custo_km_cents
  // corta o ruído de ponto flutuante (ex.: 1666,6666667 ou 7793,9999999) antes de arredondar
  return Math.round(Math.round(bruto * 1e6) / 1e6)
}

// ---------- validação (RN31) ----------

type Reg = Record<string, unknown>
const ehObj = (x: unknown): x is Reg => typeof x === 'object' && x !== null && !Array.isArray(x)
const ID = /^[a-z0-9-]{1,40}$/
const MAX = { itens: 150, metas: 20, nome: 60, observacao: 200, unidade: 20 }
const ateDuasCasas = (x: number) => Math.abs(x * 100 - Math.round(x * 100)) < 1e-6

interface Regra { inteiro?: boolean; zeroOk?: boolean; max?: number; duasCasas?: boolean; padrao?: number }
function numero(o: Reg, campo: string, onde: string, r: Regra): number | string {
  const v = o[campo]
  if (v === undefined && r.padrao !== undefined) return r.padrao
  if (typeof v === 'number' && Number.isFinite(v) && (!r.inteiro || Number.isInteger(v)) && (!r.duasCasas || ateDuasCasas(v)) &&
    (r.zeroOk ? v >= 0 : v > 0) && (r.max === undefined || v <= r.max)) return v
  const ate = r.max !== undefined ? ` e até ${r.max.toLocaleString('pt-BR')}` : ''
  const casas = r.duasCasas ? ', com até 2 casas decimais' : ''
  return `${onde ? `${onde}: ` : ''}${campo} precisa ser ${r.inteiro ? 'inteiro' : 'um número'} ${r.zeroOk ? 'maior ou igual a zero' : 'maior que zero'}${ate}${casas}.`
}
const nomeValido = (x: unknown): x is string => typeof x === 'string' && [...x.trim()].length >= 1 && [...x.trim()].length <= MAX.nome

function lerCalculo(c: unknown, onde: string): Calculo | string {
  if (!ehObj(c)) return `${onde}: calculo precisa ser um objeto com "tipo".`
  const n = (campo: string, r: Regra) => numero(c, campo, onde, r)
  const lista = (vals: (number | string)[]) => vals.find((v) => typeof v === 'string') as string | undefined
  if (c.tipo === 'fixo') {
    const v = [n('valor_cents', { inteiro: true }), n('quantidade_mes', { max: 100, duasCasas: true, padrao: 1 })]
    return lista(v) ?? { tipo: 'fixo', valor_cents: v[0] as number, quantidade_mes: v[1] as number }
  }
  if (c.tipo === 'duracao') {
    const v = [n('preco_cents', { inteiro: true }), n('meses', { inteiro: true, max: 120 })]
    return lista(v) ?? { tipo: 'duracao', preco_cents: v[0] as number, meses: v[1] as number }
  }
  if (c.tipo === 'consumo_dia') {
    const v = [n('qtd_dia', {}), n('tamanho_embalagem', {}), n('preco_cents', { inteiro: true }), n('dias_mes', { max: 31, duasCasas: true })]
    const erro = lista(v)
    if (erro) return erro
    if (c.unidade !== undefined && (typeof c.unidade !== 'string' || c.unidade.length > MAX.unidade)) return `${onde}: unidade precisa ser um texto de até ${MAX.unidade} letras.`
    return {
      tipo: 'consumo_dia', qtd_dia: v[0] as number, tamanho_embalagem: v[1] as number, preco_cents: v[2] as number, dias_mes: v[3] as number,
      ...(typeof c.unidade === 'string' ? { unidade: c.unidade } : {}),
    }
  }
  if (c.tipo === 'trajeto') {
    const v = [n('km_ida_volta', { max: 1000 }), n('vezes_semana', { max: 21 }), n('semanas_mes', { max: 5, padrao: 4.33 }), n('custo_km_cents', { duasCasas: true })]
    return lista(v) ?? { tipo: 'trajeto', km_ida_volta: v[0] as number, vezes_semana: v[1] as number, semanas_mes: v[2] as number, custo_km_cents: v[3] as number }
  }
  return `${onde}: calculo.tipo precisa ser fixo, duracao, consumo_dia ou trajeto.`
}

function lerItem(b: unknown, i: number): ItemBolso | string {
  if (!ehObj(b)) return `Item ${i + 1} é inválido.`
  if (typeof b.id !== 'string' || !ID.test(b.id)) return `Item ${i + 1}: id precisa ter de 1 a 40 caracteres, só letras minúsculas sem acento, números e "-".`
  const onde = `Item ${b.id}`
  if (!nomeValido(b.nome)) return `${onde}: nome precisa ter de 1 a ${MAX.nome} caracteres.`
  if (typeof b.categoria !== 'string' || !(CHAVES as string[]).includes(b.categoria)) return `${onde}: categoria precisa ser uma destas: ${CHAVES.join(', ')}.`
  const categoria = b.categoria as ChaveOrcamento
  if (b.pago_por !== 'eu' && b.pago_por !== 'outro') return `${onde}: pago_por precisa ser "eu" ou "outro".`
  if (typeof b.ativo !== 'boolean') return `${onde}: ativo precisa ser true ou false.`
  const lancamento = b.lancamento ?? 'manual'
  if (lancamento !== 'manual' && lancamento !== 'automatico') return `${onde}: lancamento precisa ser "manual" ou "automatico".`
  const dia = numero(b, 'dia', onde, { inteiro: true, max: 31, padrao: 1 })
  if (typeof dia === 'string') return dia
  const gastos = CHAVES_ORCAMENTO[categoria].gastos
  if (b.categoria_gasto !== undefined && (typeof b.categoria_gasto !== 'string' || !gastos.includes(b.categoria_gasto))) {
    return `${onde}: categoria_gasto precisa ser uma destas: ${gastos.join(', ')}.`
  }
  if (b.observacao !== undefined && (typeof b.observacao !== 'string' || b.observacao.length > MAX.observacao)) return `${onde}: observacao precisa ser um texto de até ${MAX.observacao} letras.`
  const calculo = lerCalculo(b.calculo, onde)
  if (typeof calculo === 'string') return calculo
  if (custoMensal(calculo) > CONFIG.expenseMaxCents) return `${onde}: o custo mensal calculado passa de R$ 99.999,99.`
  return {
    id: b.id, nome: b.nome.trim(), categoria, pago_por: b.pago_por, ativo: b.ativo, lancamento, dia,
    ...(typeof b.categoria_gasto === 'string' ? { categoria_gasto: b.categoria_gasto } : {}),
    ...(typeof b.observacao === 'string' ? { observacao: b.observacao } : {}),
    calculo,
  }
}

function lerMeta(m: unknown, i: number): MetaPoupanca | string {
  if (!ehObj(m)) return `Meta ${i + 1} é inválida.`
  if (typeof m.id !== 'string' || !ID.test(m.id)) return `Meta ${i + 1}: id precisa ter de 1 a 40 caracteres, só letras minúsculas sem acento, números e "-".`
  const onde = `Meta ${m.id}`
  if (!nomeValido(m.nome)) return `${onde}: nome precisa ter de 1 a ${MAX.nome} caracteres.`
  const v = [
    numero(m, 'alvo_cents', onde, { inteiro: true }),
    numero(m, 'guardado_inicial_cents', onde, { inteiro: true, zeroOk: true, padrao: 0 }),
    numero(m, 'aporte_mensal_cents', onde, { inteiro: true, zeroOk: true, max: CONFIG.expenseMaxCents, padrao: 0 }),
  ]
  const erro = v.find((x) => typeof x === 'string')
  if (typeof erro === 'string') return erro
  if (m.ativa !== undefined && typeof m.ativa !== 'boolean') return `${onde}: ativa precisa ser true ou false.`
  return { id: m.id, nome: m.nome.trim(), alvo_cents: v[0] as number, guardado_inicial_cents: v[1] as number, aporte_mensal_cents: v[2] as number, ativa: m.ativa ?? true }
}

/** Valida o bloco "bolso" inteiro; devolve a mensagem do primeiro erro (item ou meta e campo). */
export function lerBolso(bruto: unknown): Bolso | string {
  if (!ehObj(bruto)) return '"bolso" precisa ser um objeto.'
  if (bruto.renda_mensal_cents === undefined) return 'renda_mensal_cents é obrigatória.'
  const renda = numero(bruto, 'renda_mensal_cents', '', { inteiro: true, zeroOk: true, max: CONFIG.expenseMaxCents })
  if (typeof renda === 'string') return renda
  const itensBrutos = bruto.itens ?? []
  if (!Array.isArray(itensBrutos) || itensBrutos.length > MAX.itens) return `"itens" precisa ser uma lista de até ${MAX.itens} itens.`
  const metasBrutas = bruto.metas ?? []
  if (!Array.isArray(metasBrutas) || metasBrutas.length > MAX.metas) return `"metas" precisa ser uma lista de até ${MAX.metas} metas.`
  const itens: ItemBolso[] = []
  for (const [i, b] of itensBrutos.entries()) {
    const it = lerItem(b, i)
    if (typeof it === 'string') return it
    if (itens.some((x) => x.id === it.id)) return `id ${it.id} repetido em itens.`
    itens.push(it)
  }
  const metas: MetaPoupanca[] = []
  for (const [i, m] of metasBrutas.entries()) {
    const mt = lerMeta(m, i)
    if (typeof mt === 'string') return mt
    if (metas.some((x) => x.id === mt.id)) return `id ${mt.id} repetido em metas.`
    metas.push(mt)
  }
  const meDevem = lerMeDevem(bruto.me_devem)
  return {
    renda_mensal_cents: renda, itens, metas, ...(bruto.origem !== undefined ? { origem: lerOrigem(bruto.origem) } : {}),
    // RN393: só aparecem quando vieram; registro inválido é descartado sozinho, sem recusar a configuração
    ...(bruto.entradas_extras !== undefined ? { entradas_extras: lerEntradas(bruto.entradas_extras, meDevem) } : {}),
    ...(bruto.me_devem !== undefined ? { me_devem: meDevem } : {}),
    ...(bruto.extrato !== undefined ? { extrato: lerExtrato(bruto.extrato) } : {}),
    ...(bruto.apagados !== undefined ? { apagados: lerApagados(bruto.apagados) } : {}),
  }
}

const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const HEX16 = /^[0-9a-f]{16}$/
const HEX64 = /^[0-9a-f]{64}$/
const umaLinha = (x: unknown, max: number, min = 1): x is string =>
  typeof x === 'string' && !/[\n\r]/.test(x) && [...x.trim()].length >= min && [...x].length <= max
const centsOk = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= CONFIG.expenseMaxCents
const idOk = (x: unknown): x is string => typeof x === 'string' && x.length >= 1 && x.length <= 120
const isoOk = (x: unknown): x is string => typeof x === 'string' && !Number.isNaN(Date.parse(x))

function lerMeDevem(bruto: unknown): MeDevem[] {
  const out: MeDevem[] = []
  if (!Array.isArray(bruto)) return out
  for (const m of bruto) {
    if (out.length >= LIMITES_EXTRAS.meDevem) break
    if (!ehObj(m) || !idOk(m.id) || out.some((x) => x.id === m.id) || !umaLinha(m.quem, LIMITES_EXTRAS.quem) || !centsOk(m.valor_cents)
      || !ehDiaValido(m.desde) || !(m.nota == null || umaLinha(m.nota, LIMITES_EXTRAS.nota, 0)) || !isoOk(m.atualizado_em)) continue
    out.push({ id: m.id, quem: m.quem.trim(), valor_cents: m.valor_cents, desde: m.desde, nota: typeof m.nota === 'string' && m.nota.trim() ? m.nota.trim() : null, atualizado_em: m.atualizado_em })
  }
  return out
}

function lerEntradas(bruto: unknown, meDevem: MeDevem[]): EntradaExtra[] {
  const out: EntradaExtra[] = []
  if (!Array.isArray(bruto)) return out
  const gastosUsados = new Set<string>()
  const itensUsados = new Set<string>()
  for (const e of bruto) {
    if (out.length >= LIMITES_EXTRAS.entradas) break
    if (!ehObj(e) || !idOk(e.id) || out.some((x) => x.id === e.id) || !ehDiaValido(e.dia) || !centsOk(e.valor_cents)
      || !umaLinha(e.descricao, LIMITES_EXTRAS.descricao) || typeof e.tipo !== 'string' || !(e.tipo in TIPOS_ENTRADA) || !isoOk(e.atualizado_em)) continue
    if (e.paga !== undefined && (!Array.isArray(e.paga) || e.paga.length > LIMITES_EXTRAS.vinculos)) continue
    const paga: VinculoPago[] = []
    let ruim = false
    for (const v of (e.paga ?? []) as unknown[]) {
      if (!ehObj(v) || !idOk(v.item_id) || typeof v.mes !== 'string' || !MES_RE.test(v.mes) || !Array.isArray(v.gastos) || v.gastos.length > LIMITES_EXTRAS.gastosVinculo
        || v.gastos.some((g) => !idOk(g))) {
        ruim = true
        break
      }
      // um item, num mês, liga a uma entrada só; um gasto, a um vínculo só
      const chave = `${v.mes}|${v.item_id}`
      if (itensUsados.has(chave)) continue
      itensUsados.add(chave)
      const gastos = [...new Set(v.gastos as string[])].filter((g) => !gastosUsados.has(g))
      gastos.forEach((g) => gastosUsados.add(g))
      paga.push({ item_id: v.item_id, mes: v.mes, gastos })
    }
    if (ruim) continue
    const devedor = typeof e.me_devem_id === 'string' && meDevem.some((m) => m.id === e.me_devem_id) ? e.me_devem_id : null
    out.push({ id: e.id, dia: e.dia, valor_cents: e.valor_cents, descricao: e.descricao.trim(), tipo: e.tipo as TipoEntrada, me_devem_id: devedor, paga, atualizado_em: e.atualizado_em })
  }
  return out
}

function lerExtrato(bruto: unknown): DadosExtrato | null {
  if (!ehObj(bruto)) return null
  // impressão sem chave é do SHA-256 sem sal de antes: não serve mais e é descartada
  const chave = typeof bruto.chave === 'string' && HEX64.test(bruto.chave) ? bruto.chave : null
  const lista = (x: unknown) => (chave && Array.isArray(x) ? [...new Set(x.filter((h): h is string => typeof h === 'string' && HEX16.test(h)))].slice(-LIMITES_EXTRAS.impressoes) : [])
  const periodos = (Array.isArray(bruto.periodos) ? bruto.periodos : [])
    .filter((p): p is PeriodoExtrato => ehObj(p) && (p.fonte === 'conta' || p.fonte === 'cartao') && ehDiaValido(p.de) && ehDiaValido(p.ate) && p.de <= p.ate)
    .map((p) => ({ fonte: p.fonte, de: p.de, ate: p.ate }))
    .slice(-LIMITES_EXTRAS.periodos)
  return {
    contas_proprias: lista(bruto.contas_proprias), fontes_salario: lista(bruto.fontes_salario), periodos,
    ...(chave ? { chave } : {}), ...(isoOk(bruto.atualizado_em) ? { atualizado_em: bruto.atualizado_em } : {}),
  }
}

function lerApagados(bruto: unknown): Apagado[] {
  if (!Array.isArray(bruto)) return []
  const ok = bruto.filter((a): a is Apagado => ehObj(a) && (a.lista === 'entradas' || a.lista === 'me_devem') && idOk(a.id) && isoOk(a.em))
  return limitarApagados(ok.map((a) => ({ lista: a.lista, id: a.id, em: a.em })))
}

// ---------- junção entre aparelhos (Adendo 3, revisão de segurança) ----------
// A configuração sincroniza como documento único; entradas extras e me devem se juntam por `id`, pelo `atualizado_em` de cada um,
// e o apagado deixa lápide. Assim o que um aparelho criou não some quando o outro grava a configuração inteira depois.

const chaveApagado = (a: Pick<Apagado, 'lista' | 'id'>) => `${a.lista}|${a.id}`
/** Uma lápide por registro (a mais nova) e, acima do limite, ficam as mais novas. */
function limitarApagados(lista: Apagado[]): Apagado[] {
  const mapa = new Map<string, Apagado>()
  for (const a of lista) {
    const x = mapa.get(chaveApagado(a))
    if (!x || a.em > x.em) mapa.set(chaveApagado(a), a)
  }
  return [...mapa.values()].sort((a, b) => a.em.localeCompare(b.em) || chaveApagado(a).localeCompare(chaveApagado(b))).slice(-LIMITES_EXTRAS.apagados)
}

type ComCarimbo = { id: string; atualizado_em: string }
const LISTAS = [['entradas', 'entradas_extras'], ['me_devem', 'me_devem']] as const
const semCarimbo = (x: object | null | undefined) => JSON.stringify(x ? { ...x, atualizado_em: undefined } : null)

/**
 * Antes de gravar o Bolso no aparelho: o registro que sumiu ganha lápide; o que mudou sem carimbo novo (desfazer, "me devem" apagado
 * que solta a entrada) ou voltou depois de apagado ganha `atualizado_em` de agora; o extrato que mudou também.
 */
export function carimbarExtras(antes: Bolso | null | undefined, depois: Bolso, agoraIso: string): Bolso {
  let apagados = [...(antes?.apagados ?? []), ...(depois.apagados ?? [])]
  const novo: Bolso = { ...depois }
  for (const [lista, campo] of LISTAS) {
    const velhos: ComCarimbo[] = antes?.[campo] ?? []
    const atuais: ComCarimbo[] | undefined = depois[campo]
    if (!atuais && !velhos.length) continue
    const ficam = new Set((atuais ?? []).map((x) => x.id))
    for (const v of velhos) if (!ficam.has(v.id)) apagados.push({ lista, id: v.id, em: agoraIso })
    const carimbados = (atuais ?? []).map((x) => {
      const velho = velhos.find((v) => v.id === x.id)
      const lapide = apagados.find((a) => a.lista === lista && a.id === x.id)
      const mudouSemCarimbo = velho ? semCarimbo(velho) !== semCarimbo(x) && x.atualizado_em <= velho.atualizado_em : false
      return mudouSemCarimbo || (lapide && x.atualizado_em <= lapide.em) ? { ...x, atualizado_em: agoraIso } : x
    })
    apagados = apagados.filter((a) => a.lista !== lista || !ficam.has(a.id))
    ;(novo as unknown as Record<string, unknown>)[campo] = carimbados
  }
  const ext = depois.extrato
  if (ext && semCarimbo(ext) !== semCarimbo(antes?.extrato) && !(ext.atualizado_em && (!antes?.extrato?.atualizado_em || ext.atualizado_em > antes.extrato.atualizado_em))) {
    novo.extrato = { ...ext, atualizado_em: agoraIso }
  }
  if (apagados.length || depois.apagados) novo.apagados = limitarApagados(apagados)
  else delete novo.apagados
  return novo
}

/** O mais novo pelo carimbo; no empate, o de maior conteúdo, para os dois aparelhos chegarem ao mesmo resultado. */
const maisNovo = <T extends ComCarimbo>(a: T, b: T): T =>
  a.atualizado_em !== b.atualizado_em ? (a.atualizado_em > b.atualizado_em ? a : b) : JSON.stringify(a) >= JSON.stringify(b) ? a : b

/**
 * Junta o Bolso que venceu a configuração (`base`: renda, itens, metas e origem ficam dele) com o do outro aparelho:
 * entradas extras e me devem por `id`, o mais novo de cada; lápide mais nova que o registro apaga; o extrato mais novo
 * dá a chave e as impressões, e os períodos dos dois se somam. Comutativa nas listas e no extrato: os dois aparelhos chegam ao mesmo.
 */
export function juntarExtras(base: Bolso, outro: Bolso | null | undefined): Bolso {
  if (!outro) return base
  const apagados = limitarApagados([...(base.apagados ?? []), ...(outro.apagados ?? [])])
  const novo: Bolso = { ...base }
  for (const [lista, campo] of LISTAS) {
    const a: ComCarimbo[] | undefined = base[campo]
    const b: ComCarimbo[] | undefined = outro[campo]
    if (!a && !b) continue
    const porId = new Map<string, ComCarimbo>()
    for (const x of [...(a ?? []), ...(b ?? [])]) {
      const y = porId.get(x.id)
      porId.set(x.id, y ? maisNovo(y, x) : x)
    }
    const vivos = [...porId.values()].filter((x) => !apagados.some((l) => l.lista === lista && l.id === x.id && l.em >= x.atualizado_em))
    ;(novo as unknown as Record<string, unknown>)[campo] = vivos
  }
  if (novo.entradas_extras && novo.me_devem) {
    const devedores = new Set(novo.me_devem.map((m) => m.id))
    novo.entradas_extras = novo.entradas_extras.map((e) => (e.me_devem_id && !devedores.has(e.me_devem_id) ? { ...e, me_devem_id: null } : e))
  }
  const vivos = new Set([...(novo.entradas_extras ?? []).map((e) => `entradas|${e.id}`), ...(novo.me_devem ?? []).map((m) => `me_devem|${m.id}`)])
  const lapides = apagados.filter((l) => !vivos.has(chaveApagado(l)))
  if (lapides.length || base.apagados || outro.apagados) novo.apagados = lapides
  const [ea, eb] = [base.extrato, outro.extrato]
  if (ea && eb) {
    const ca = ea.atualizado_em ?? ''
    const cb = eb.atualizado_em ?? ''
    const vence = ca !== cb ? (ca > cb ? ea : eb) : JSON.stringify(ea) >= JSON.stringify(eb) ? ea : eb
    novo.extrato = { ...vence, periodos: juntarPeriodos([...ea.periodos, ...eb.periodos]) }
  } else if (ea || eb) novo.extrato = ea ?? eb
  return novo
}

/** RN378: períodos da mesma fonte que se tocam ou se sobrepõem viram um só; até 60, os mais antigos saem. */
export function juntarPeriodos(lista: PeriodoExtrato[]): PeriodoExtrato[] {
  const saida: PeriodoExtrato[] = []
  for (const fonte of ['conta', 'cartao'] as const) {
    const da = lista.filter((p) => p.fonte === fonte).sort((a, b) => a.de.localeCompare(b.de))
    for (const p of da) {
      const ultimo = saida[saida.length - 1]
      if (ultimo && ultimo.fonte === fonte && somarDias(ultimo.ate, 1) >= p.de) {
        if (p.ate > ultimo.ate) ultimo.ate = p.ate
      } else saida.push({ ...p })
    }
  }
  return saida.sort((a, b) => a.ate.localeCompare(b.ate)).slice(-LIMITES_EXTRAS.periodos)
}

/** RN393: o que o aparelho guarda do Adendo 3 e que importar o arquivo de configuração ou um app antigo não podem apagar. */
export function comExtrasDe(novo: Bolso, atual: Bolso | null | undefined): Bolso {
  const limpo: Bolso = { ...novo }
  delete limpo.entradas_extras
  delete limpo.me_devem
  delete limpo.extrato
  delete limpo.apagados
  if (!atual) return limpo
  const { entradas_extras, me_devem, extrato, apagados } = atual
  return {
    ...limpo,
    ...(entradas_extras !== undefined ? { entradas_extras } : {}),
    ...(me_devem !== undefined ? { me_devem } : {}),
    ...(extrato !== undefined ? { extrato } : {}),
    ...(apagados !== undefined ? { apagados } : {}),
  }
}

const MAX_ARQUIVO = 120
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/
function lerOrigem(o: unknown): OrigemBolso | null {
  if (!ehObj(o) || typeof o.arquivo !== 'string' || typeof o.importado_em !== 'string') return null
  const letras = [...o.arquivo].length
  if (letras < 1 || letras > MAX_ARQUIVO || !ISO.test(o.importado_em) || Number.isNaN(Date.parse(o.importado_em))) return null
  return { arquivo: o.arquivo, importado_em: o.importado_em }
}

/** RN363: só o nome do arquivo, sem pasta, cortado em 120 caracteres. */
export function origemDoArquivo(nome: string, importadoEm: string): OrigemBolso | null {
  const arquivo = [...(nome.split(/[\\/]/).pop() ?? '').trim()].slice(0, MAX_ARQUIVO).join('')
  return arquivo ? { arquivo, importado_em: importadoEm } : null
}

/** Texto da linha "Renda" (B7): o dia da importação no fuso do aparelho. */
export function textoDaOrigem(o: OrigemBolso | null | undefined): string {
  // nulo: criado ou editado no app, que zera a origem (H7.1); ausente: importado antes de a origem existir
  if (o === null) return 'definida no app'
  if (!o) return 'do arquivo de orçamento (data da importação não registrada)'
  return `do arquivo ${o.arquivo}, importado em ${dataCompleta(localDe(new Date(o.importado_em)).dia)}`
}

// ---------- metas (RN49 a RN53) ----------

const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
/** "2026-12" + 5 = "mai/2027" */
export function mesMais(mes: string, n: number): string {
  const total = +mes.slice(0, 4) * 12 + (+mes.slice(5, 7) - 1) + n
  return `${MESES_CURTOS[total % 12]}/${Math.floor(total / 12)}`
}

const ordemAporte = (a: SavingsDeposit, b: SavingsDeposit) => a.day.localeCompare(b.day) || a.created_at.localeCompare(b.created_at)

export interface EstadoMeta {
  guardado: number
  falta: number
  alem: number // excedente acima do alvo
  pct: number // 0 a 100, para a barra
  concluida: boolean
  aporteQueConcluiu: SavingsDeposit | null // null quando nasce concluída pela configuração
  previsao: string | null // "mai/2027"; null sem aporte planejado ou concluída
  aportes: SavingsDeposit[]
}

export function estadoMeta(m: MetaPoupanca, todos: SavingsDeposit[], mesAtual: string): EstadoMeta {
  const aportes = todos.filter((a) => a.meta_id === m.id).sort(ordemAporte)
  let guardado = m.guardado_inicial_cents
  let aporteQueConcluiu: SavingsDeposit | null = null
  for (const a of aportes) {
    const antes = guardado
    guardado += a.amount_cents
    if (antes < m.alvo_cents && guardado >= m.alvo_cents) aporteQueConcluiu = a
  }
  const concluida = guardado >= m.alvo_cents
  const falta = Math.max(0, m.alvo_cents - guardado)
  const previsao = concluida || m.aporte_mensal_cents === 0 ? null : mesMais(mesAtual, Math.ceil(falta / m.aporte_mensal_cents))
  return {
    guardado, falta, alem: Math.max(0, guardado - m.alvo_cents), pct: Math.min(100, (guardado / m.alvo_cents) * 100),
    concluida, aporteQueConcluiu, previsao, aportes,
  }
}

/** RN55: metas cujo aporte que cruzou o alvo foi registrado neste dia (ganham o bônus de conclusão). */
export function metasConcluidasNoDia(metas: MetaPoupanca[], aportes: SavingsDeposit[], dia: string): string[] {
  return metas.filter((m) => estadoMeta(m, aportes, dia.slice(0, 7)).aporteQueConcluiu?.registered_day === dia).map((m) => m.id)
}

export type ResultadoAporte = { ok: true; cents: number; day: string } | { ok: false; erro: string }

/** RN50: valor de R$ 0,01 até o máximo, data não futura e até 31 dias antes de hoje. */
export function validarAporte(valor: string, data: string, hoje: string): ResultadoAporte {
  const r = lerReais(valor)
  if (!r.ok) return r
  const min = somarDias(hoje, -31)
  if (!ehDiaValido(data) || data > hoje || data < min) return { ok: false, erro: `Escolha uma data entre ${diaCurto(min)} e hoje.` }
  return { ok: true, cents: r.cents, day: data }
}

// ---------- fixos automáticos (RN41 a RN47) ----------

export const idFixo = (mes: string, itemId: string) => `fixo:${mes}:${itemId}`
export const ehFixo = (e: Pick<Expense, 'id'>) => e.id.startsWith('fixo:')
export const itemDoFixo = (id: string) => id.split(':')[2] ?? ''
const ultimoDia = (mes: string) => new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate()

export interface FixoDoMes { item: ItemBolso; id: string; dia: string; valor: number; categoria: string; devido: boolean }

/** Fixos elegíveis do mês do dia lógico de hoje; `devido` quando o dia do item já chegou (RN41, RN42). */
export function fixosDoMes(b: Bolso | null, hoje: string): FixoDoMes[] {
  if (!b) return []
  const mes = hoje.slice(0, 7)
  return b.itens
    .filter((it) => it.pago_por === 'eu' && it.ativo && it.lancamento === 'automatico')
    .map((item) => {
      const dia = `${mes}-${String(Math.min(item.dia, ultimoDia(mes))).padStart(2, '0')}`
      return { item, id: idFixo(mes, item.id), dia, valor: custoMensal(item.calculo), categoria: item.categoria_gasto ?? CHAVES_ORCAMENTO[item.categoria].gastos[0], devido: hoje >= dia }
    })
    .filter((f) => f.valor > 0)
    .sort((a, b) => a.dia.localeCompare(b.dia) || a.item.nome.localeCompare(b.item.nome))
}

/** RN362: par marcado como "Não é repetido" neste aparelho, com o gasto à mão como estava na hora. */
export interface DobroIgnorado { fixo_id: string; gasto_id: string; amount_cents: number; category: string; note: string | null; mes: string }
/** RN360: fixo automático e gasto lançado à mão que parecem o mesmo gasto. `nome` é o nome do item do fixo. */
export interface ParRepetido { fixo: Expense; manual: Expense; nome: string; valoresDiferentes: boolean }

export const marcaDoPar = (p: ParRepetido, mes: string): DobroIgnorado =>
  ({ fixo_id: p.fixo.id, gasto_id: p.manual.id, amount_cents: p.manual.amount_cents, category: p.manual.category, note: p.manual.note, mes })
const marcaVale = (m: DobroIgnorado, fixo: Expense, manual: Expense) =>
  m.fixo_id === fixo.id && m.gasto_id === manual.id && m.amount_cents === manual.amount_cents && m.category === manual.category && m.note === manual.note

/** RN362: guarda a marca nova e descarta as de meses anteriores ao mês passado. */
export function ignorarPar(marcas: DobroIgnorado[], nova: DobroIgnorado, hoje: string): DobroIgnorado[] {
  const minimo = mudarMes(hoje, -1).slice(0, 7)
  return [...marcas.filter((m) => m.mes >= minimo && !(m.fixo_id === nova.fixo_id && m.gasto_id === nova.gasto_id)), nova]
}

/**
 * RN360: pares prováveis do mês. Critério (a): mesma categoria e mesmo valor. Critério (b): mesma chave do orçamento e a
 * descrição do gasto à mão igual ao nome do item (sem maiúsculas, acentos e espaços das pontas), com qualquer valor.
 * Um a um: (a) antes de (b) e, no mesmo critério, o gasto à mão lançado por último. Pares ignorados não entram.
 */
export function provaveisRepetidos(expenses: Expense[], b: Bolso | null, mes: string, ignorados: DobroIgnorado[] = []): ParRepetido[] {
  const doMes = expenses.filter((e) => e.day.startsWith(mes))
  const fixos = doMes.filter(ehFixo).sort((x, y) => x.day.localeCompare(y.day) || x.id.localeCompare(y.id))
  const manuais = doMes.filter((e) => !ehFixo(e)).sort((x, y) => y.day.localeCompare(x.day) || y.updated_at.localeCompare(x.updated_at))
  const nomeDe = (f: Expense) => b?.itens.find((it) => it.id === itemDoFixo(f.id))?.nome ?? f.note ?? itemDoFixo(f.id)
  const criterios = [
    (f: Expense, m: Expense) => m.category === f.category && m.amount_cents === f.amount_cents,
    (f: Expense, m: Expense) => chaveDoGasto(m.category) === chaveDoGasto(f.category) && m.note !== null && nomeSemAcento(m.note) === nomeSemAcento(nomeDe(f)),
  ]
  const usados = new Set<string>()
  const pares: ParRepetido[] = []
  for (const casa of criterios) {
    for (const f of fixos) {
      if (usados.has(f.id)) continue
      const m = manuais.find((x) => !usados.has(x.id) && casa(f, x) && !ignorados.some((g) => marcaVale(g, f, x)))
      if (!m) continue
      usados.add(f.id).add(m.id)
      pares.push({ fixo: f, manual: m, nome: nomeDe(f), valoresDiferentes: f.amount_cents !== m.amount_cents })
    }
  }
  return pares.sort((x, y) => x.fixo.day.localeCompare(y.fixo.day) || x.fixo.id.localeCompare(y.fixo.id))
}

// ---------- visão do mês (RN34 a RN39) ----------

const zeros = () => Object.fromEntries(CHAVES.map((k) => [k, 0])) as Record<ChaveOrcamento, number>

/** RN386: um vínculo calculado. `valor` é V (custo do item hoje, 0 se saiu do plano); `pago` é G (gastos do vínculo, do mês dele). */
export interface CalcVinculo { v: VinculoPago; nome: string; item: ItemBolso | null; valor: number; gastos: Expense[]; pago: number; comprometido: number }
/** RN387: quanto a entrada soma em cada aba, já tirados os itens que ela paga. */
export interface ContribEntrada { entrada: EntradaExtra; entrou: boolean; real: number; planejada: number; prevista: number; vinculos: CalcVinculo[]; livre: number }
/** Um item do plano do mês pago com uma entrada (de qualquer mês). */
export interface PagoNoMes { chave: ChaveOrcamento; item: ItemBolso; entrada: EntradaExtra; valor: number; pago: number }

/** RN385: item que pode ser pago com uma entrada: ativo, pago por mim e com custo. */
export const itemPagavel = (it: ItemBolso | undefined | null): it is ItemBolso => !!it && it.ativo && it.pago_por === 'eu' && custoMensal(it.calculo) > 0

export function calcularVinculo(b: Bolso, v: VinculoPago, expenses: Expense[]): CalcVinculo {
  const bruto = b.itens.find((x) => x.id === v.item_id)
  const item = itemPagavel(bruto) ? bruto : null
  // o fixo automático do item naquele mês entra no vínculo sozinho (RN385)
  const ids = new Set([...v.gastos, idFixo(v.mes, v.item_id)])
  const gastos = expenses.filter((e) => ids.has(e.id) && e.day.startsWith(v.mes))
  const valor = item ? custoMensal(item.calculo) : 0
  const pago = gastos.reduce((s, e) => s + e.amount_cents, 0)
  return { v, nome: bruto?.nome ?? v.item_id, item, valor, gastos, pago, comprometido: Math.max(valor, pago) }
}

export function contribuicao(b: Bolso, e: EntradaExtra, expenses: Expense[], hoje: string): ContribEntrada {
  const vinculos = e.paga.map((v) => calcularVinculo(b, v, expenses))
  const soma = (f: (c: CalcVinculo) => number) => vinculos.reduce((s, c) => s + f(c), 0)
  const entrou = e.dia <= hoje
  const livre = e.valor_cents - soma((c) => c.comprometido)
  return { entrada: e, entrou, real: entrou ? e.valor_cents - soma((c) => c.pago) : 0, planejada: e.valor_cents - soma((c) => c.valor), prevista: livre, vinculos, livre }
}

export interface ResumoBolso {
  renda: number
  planejado: number // soma de planejadoPorChave
  planejadoPorChave: Record<ChaveOrcamento, number> // plan' (RN387): sem os itens pagos com entrada neste mês
  real: number // soma de realPorChave
  realPorChave: Record<ChaveOrcamento, number> // realR: sem os gastos dos vínculos cuja entrada já entrou
  realPrevistoPorChave: Record<ChaveOrcamento, number> // realP: sem os gastos de todos os vínculos do mês
  aportesPlanejados: number
  aportesNoMes: number // só o dinheiro deste mês: o que "já estava guardado" fica fora
  sobraPlanejada: number
  sobraReal: number
  metasPedemAMais: number // RN38: quanto os aportes planejados passam da sobra; 0 se cabem (sem entradas extras, DC5)
  totalEstimado: number // RN39, referência
  morandoSozinho: number
  extras: { real: number; planejada: number; prevista: number; contribuicoes: ContribEntrada[]; aindaVaiEntrar: number }
  pagos: PagoNoMes[]
  removidos: string[] // ids dos itens com o fixo removido deste mês (RN44), fora do planejado
}

/** Valor guardado que saiu do dinheiro do mês. Sem o campo (registro antigo) vale como "deste mês". */
export const veioDoMes = (a: Pick<SavingsDeposit, 'from_savings'>) => a.from_savings !== true

/** Aportes feitos até o fim do mês: o estado de uma meta num mês passado não enxerga o que foi guardado depois. */
export const aportesAteOMes = (aportes: SavingsDeposit[], mes: string) => aportes.filter((a) => a.day.slice(0, 7) <= mes)

/**
 * Visão do mês (RN34 a RN39) com as entradas extras e o "pago com" (Adendo 3, RN383, RN387). `hoje` decide se uma entrada do mês
 * já entrou; sem ele, todas as do mês contam como entradas. Sem entrada nem vínculo, os números são os de antes.
 * `remocoes` são as marcas de fixo removido (RN44): o item removido deste mês sai do planejado; o gasto já lançado continua no real.
 */
export function resumoDoMes(
  b: Bolso, expenses: Expense[], aportes: SavingsDeposit[], mes: string, hoje = `${mes}-31`, remocoes: Pick<FixedRemoval, 'mes' | 'item_id'>[] = [],
): ResumoBolso {
  const removidos = new Set(remocoes.filter((m) => m.mes === mes).map((m) => m.item_id))
  const planejadoPorChave = zeros()
  const realPorChave = zeros()
  let totalEstimado = 0
  let moradiaInativa = 0
  for (const it of b.itens) {
    const custo = custoMensal(it.calculo)
    if (it.ativo) totalEstimado += custo
    else if (it.categoria === 'moradia') moradiaInativa += custo
    if (it.ativo && it.pago_por === 'eu' && !removidos.has(it.id)) planejadoPorChave[it.categoria] += custo
  }
  for (const e of expenses) if (e.day.startsWith(mes)) realPorChave[chaveDoGasto(e.category)] += e.amount_cents
  const soma = (r: Record<ChaveOrcamento, number>) => CHAVES.reduce((s, k) => s + r[k], 0)
  const planejadoBruto = soma(planejadoPorChave)
  const realPrevistoPorChave = { ...realPorChave }
  const pagos: PagoNoMes[] = []
  const entradas = entradasDe(b)
  for (const e of entradas) {
    for (const v of e.paga) {
      if (v.mes !== mes) continue
      const c = calcularVinculo(b, v, expenses)
      // item removido deste mês já está fora do planejado: não desconta de novo
      if (c.item && !removidos.has(c.item.id)) {
        planejadoPorChave[c.item.categoria] -= c.valor
        pagos.push({ chave: c.item.categoria, item: c.item, entrada: e, valor: c.valor, pago: c.pago })
      }
      for (const g of c.gastos) {
        const k = chaveDoGasto(g.category)
        realPrevistoPorChave[k] -= g.amount_cents
        if (e.dia <= hoje) realPorChave[k] -= g.amount_cents
      }
    }
  }
  const contribuicoes = entradas.filter((e) => e.dia.startsWith(mes)).sort((x, y) => x.dia.localeCompare(y.dia) || x.id.localeCompare(y.id))
    .map((e) => contribuicao(b, e, expenses, hoje))
  const somaC = (f: (c: ContribEntrada) => number) => contribuicoes.reduce((s, c) => s + f(c), 0)
  const extras = {
    real: somaC((c) => c.real), planejada: somaC((c) => c.planejada), prevista: somaC((c) => c.prevista), contribuicoes,
    aindaVaiEntrar: somaC((c) => (c.entrou ? 0 : c.entrada.valor_cents)),
  }
  const planejado = soma(planejadoPorChave)
  const real = soma(realPorChave)
  const ateOMes = aportesAteOMes(aportes, mes)
  const aportesPlanejados = b.metas
    .filter((m) => m.ativa && !estadoMeta(m, ateOMes, mes).concluida)
    .reduce((s, m) => s + m.aporte_mensal_cents, 0)
  const aportesNoMes = aportes.filter((a) => a.day.startsWith(mes) && veioDoMes(a)).reduce((s, a) => s + a.amount_cents, 0)
  const renda = b.renda_mensal_cents
  return {
    renda, planejado, planejadoPorChave, real, realPorChave, realPrevistoPorChave, aportesPlanejados, aportesNoMes,
    sobraPlanejada: renda + extras.planejada - planejado - aportesPlanejados,
    sobraReal: renda + extras.real - real - aportesNoMes,
    metasPedemAMais: Math.max(0, aportesPlanejados - (renda - planejadoBruto)),
    totalEstimado, morandoSozinho: totalEstimado + moradiaInativa, extras, pagos, removidos: [...removidos],
  }
}

/**
 * Sobra prevista no fim do mês (M5, RN387): o que já passou do plano conta pelo real, o resto pelo planejado.
 * renda + entradas − soma por categoria de max(planejado, real) − max(aportes planejados, aportes do mês).
 */
export function sobraPrevista(r: ResumoBolso): number {
  const gastos = CHAVES.reduce((s, k) => s + Math.max(r.planejadoPorChave[k], r.realPrevistoPorChave[k]), 0)
  return r.renda + r.extras.prevista - gastos - Math.max(r.aportesPlanejados, r.aportesNoMes)
}

/** RN389: o que já saiu e o que ainda vai sair, por chave e nas metas; somados, dão as linhas da aba "Prevista". */
export function jaSaiuEAinda(r: ResumoBolso): { jaSaiu: number; aindaVaiSair: number } {
  let jaSaiu = r.aportesNoMes
  let aindaVaiSair = Math.max(0, r.aportesPlanejados - r.aportesNoMes)
  for (const k of CHAVES) {
    jaSaiu += r.realPrevistoPorChave[k]
    aindaVaiSair += Math.max(0, r.planejadoPorChave[k] - r.realPrevistoPorChave[k])
  }
  return { jaSaiu, aindaVaiSair }
}

// ---------- livre para gastar (Bolso simples) ----------

/** Uma meta com o que ainda falta guardar nela neste mês. */
export interface GuardarNaMeta { meta: MetaPoupanca; valor: number }

/**
 * Quanto ainda dá para gastar até o fim do mês. Entra: renda, entradas extras que já entraram, gastos do mês, o que foi
 * guardado do dinheiro deste mês, fixos automáticos que ainda vão ser lançados (não removidos) e o que falta guardar nas
 * metas no mês. Não entra: limite de categoria ainda não gasto (é teto, não conta certa) nem dinheiro que já estava guardado.
 */
export interface LivreDoMes {
  entrou: number // renda mais entradas extras que já entraram (sem o que elas já pagaram)
  gastos: number
  guardadoNoMes: number // só o que saiu do dinheiro deste mês
  noBolso: number // entrou menos gastos menos guardadoNoMes; pode ser negativo
  contas: FixoDoMes[] // contas certas que ainda vão sair
  contasQueVencem: number
  metas: GuardarNaMeta[]
  paraGuardar: number
  livre: number // nunca negativo
  faltamParaMetas: number // quanto falta para cumprir as metas do mês; 0 se cabem
  passouDaRenda: number // gastos e contas acima do que entrou: aqui sim falta dinheiro
  dias: number // dias que faltam no mês, contando hoje
  porDia: number // livre dividido pelos dias, em centavos arredondados para baixo
  fimDoMes: string
  apertado: boolean // livre abaixo de 10% da renda
  guardouMaisQueARenda: boolean // o guardado deste mês passa do que entrou: provavelmente já estava guardado
}

export function livreParaGastar(
  r: ResumoBolso, b: Bolso, expenses: Expense[], aportes: SavingsDeposit[], mes: string, hoje: string,
): LivreDoMes {
  const entrou = r.renda + r.extras.real
  const noBolso = entrou - r.real - r.aportesNoMes
  const lancados = new Set(expenses.filter((e) => e.day.startsWith(mes)).map((e) => e.id))
  const removidos = new Set(r.removidos)
  const contas = fixosDoMes(b, `${mes}-01`).filter((f) => !lancados.has(f.id) && !removidos.has(f.item.id))
  const contasQueVencem = contas.reduce((s, f) => s + f.valor, 0)
  const ateOMes = aportesAteOMes(aportes, mes)
  const metas: GuardarNaMeta[] = []
  for (const m of b.metas) {
    if (!m.ativa || m.aporte_mensal_cents <= 0) continue
    const e = estadoMeta(m, ateOMes, mes)
    if (e.concluida) continue
    const jaGuardou = e.aportes.filter((a) => a.day.startsWith(mes) && veioDoMes(a)).reduce((s, a) => s + a.amount_cents, 0)
    const valor = Math.min(e.falta, Math.max(0, m.aporte_mensal_cents - jaGuardou))
    if (valor > 0) metas.push({ meta: m, valor })
  }
  const paraGuardar = metas.reduce((s, x) => s + x.valor, 0)
  const disponivel = noBolso - contasQueVencem
  const livre = Math.max(0, disponivel - paraGuardar)
  const passouDaRenda = Math.max(0, r.real + contasQueVencem - entrou)
  // a parte que é gasto acima da renda aparece em passouDaRenda, não aqui
  // o que já foi guardado no mês já saiu do bolso (noBolso), então o teto é só o que as metas ainda pedem
  const faltamParaMetas = Math.min(paraGuardar, Math.max(0, paraGuardar - disponivel))
  const ultimo = ultimoDia(mes)
  const dia = hoje.startsWith(mes) ? +hoje.slice(8, 10) : 1
  const dias = Math.max(1, ultimo - dia + 1)
  return {
    entrou, gastos: r.real, guardadoNoMes: r.aportesNoMes, noBolso, contas, contasQueVencem, metas, paraGuardar, livre, faltamParaMetas, passouDaRenda,
    dias, porDia: Math.floor(livre / dias), fimDoMes: `${mes}-${String(ultimo).padStart(2, '0')}`,
    apertado: livre > 0 && livre < r.renda * 0.1, guardouMaisQueARenda: r.aportesNoMes > 0 && r.aportesNoMes > entrou,
  }
}

// ---------- "De onde vem" a sobra (Adendo 2, RN352 a RN356, RN365) ----------

export type TipoSobra = 'prevista' | 'real' | 'planejada'
/** Uma parcela que sai da renda: uma chave do orçamento ou as metas. `quantidade` é de gastos, itens, valores ou metas, conforme a aba. */
export interface LinhaSobra { id: ChaveOrcamento | 'metas'; nome: string; valor: number; quantidade: number; detalhe: string; jaSaiu?: number; aindaVaiSair?: number }
/** RN388: uma entrada extra na conta da aba, com quanto ela soma ali. */
export interface LinhaEntrada { entrada: EntradaExtra; valor: number; detalhe: string; falta: number }
export interface ContaSobra {
  tipo: TipoSobra
  renda: number
  extras: { total: number; linhas: LinhaEntrada[] } // RN388: "+ Entradas extras", logo depois da renda
  linhas: LinhaSobra[]
  total: number // renda mais entradas menos a soma das linhas, centavo a centavo
  acimaDoPlano: { nome: string; excesso: number }[] // abas real e prevista
  semGasto: string[] // aba real: chaves planejadas sem gasto
  jaSaiu: number // aba prevista (RN389)
  aindaVaiSair: number
  outrosMeses: string | null // RN388: itens deste mês pagos com entrada de outro mês, fora da conta
}

/** "Férias R$ 2.000,00, menos Tatuagem R$ 1.100,00, entra dia 20" (RN388), com o valor que a aba tira por item. */
function detalheDaEntrada(c: ContribEntrada, tipo: TipoSobra, hoje: string): string {
  const e = c.entrada
  const partes = [`${e.descricao} ${reais(e.valor_cents)}`]
  for (const v of c.vinculos) {
    if (!v.item) partes.push(`${v.nome}: item que saiu do plano`)
    else partes.push(`menos ${v.nome} ${reais(tipo === 'real' ? v.pago : tipo === 'planejada' ? v.valor : v.comprometido)}`)
  }
  let texto = partes.join(', ')
  if (e.dia > hoje) texto += `, entra dia ${+e.dia.slice(8)}`
  return texto
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/**
 * RN356: as três contas saem do mesmo `resumoDoMes` que o topo da tela, sem outro caminho de cálculo.
 * As quantidades vêm de uma passada sobre os gastos e os aportes do mês (RN33: categoria desconhecida conta em Outros).
 */
export function contaDaSobra(tipo: TipoSobra, r: ResumoBolso, b: Bolso, expenses: Expense[], aportes: SavingsDeposit[], mes: string, hoje = `${mes}-31`): ContaSobra {
  const qtd = zeros()
  const fixos = zeros()
  const qtdFixos = zeros()
  for (const e of expenses) {
    if (!e.day.startsWith(mes)) continue
    const k = chaveDoGasto(e.category)
    qtd[k]++
    if (ehFixo(e)) {
      fixos[k] += e.amount_cents
      qtdFixos[k]++
    }
  }
  const linhas: LinhaSobra[] = []
  const nome = (k: ChaveOrcamento) => CHAVES_ORCAMENTO[k].nome
  const semOsPagos = (k: ChaveOrcamento) => r.pagos.filter((p) => p.chave === k).map((p) => `sem ${p.item.nome} (paga com ${p.entrada.descricao})`)
  if (tipo === 'real') {
    for (const k of CHAVES) {
      if (r.realPorChave[k] <= 0) continue
      const inclui = qtdFixos[k] ? ` · inclui ${reais(fixos[k])} de ${plural(qtdFixos[k], 'fixo já lançado', 'fixos já lançados')}` : ''
      linhas.push({ id: k, nome: nome(k), valor: r.realPorChave[k], quantidade: qtd[k], detalhe: `${plural(qtd[k], 'gasto', 'gastos')}${inclui}` })
    }
  } else if (tipo === 'planejada') {
    for (const k of CHAVES) {
      if (r.planejadoPorChave[k] <= 0) continue
      const n = b.itens.filter((it) => it.categoria === k && it.ativo && it.pago_por === 'eu' && !r.removidos.includes(it.id) && !r.pagos.some((p) => p.item.id === it.id)).length
      linhas.push({ id: k, nome: nome(k), valor: r.planejadoPorChave[k], quantidade: n, detalhe: [plural(n, 'item', 'itens'), ...semOsPagos(k)].join(' · ') })
    }
  } else {
    for (const k of CHAVES) {
      const plan = r.planejadoPorChave[k]
      const real = r.realPrevistoPorChave[k]
      const valor = Math.max(plan, real)
      if (valor <= 0) continue
      // RN389: já saiu X, ainda vai sair Y; X + Y é o valor da linha
      const ainda = Math.max(0, plan - real)
      const segundo = plan === 0 ? 'fora do plano' : real > plan ? `${reais(real - plan)} acima do plano` : `ainda vai sair ${reais(ainda)}`
      const detalhe = [`já saiu ${reais(real)}`, segundo, ...semOsPagos(k)].join(' · ')
      linhas.push({ id: k, nome: nome(k), valor, quantidade: qtd[k], detalhe, jaSaiu: real, aindaVaiSair: ainda })
    }
  }
  // do maior para o menor; o sort é estável, então o empate fica na ordem de CHAVES
  linhas.sort((x, y) => y.valor - x.valor)

  const doMes = aportes.filter((a) => a.day.startsWith(mes) && veioDoMes(a))
  if (tipo === 'real' && r.aportesNoMes > 0) {
    linhas.push({ id: 'metas', nome: 'Guardado nas metas', valor: r.aportesNoMes, quantidade: doMes.length, detalhe: plural(doMes.length, 'valor', 'valores') })
  } else if (tipo === 'planejada' && r.aportesPlanejados > 0) {
    const n = b.metas.filter((m) => m.ativa && !estadoMeta(m, aportesAteOMes(aportes, mes), mes).concluida).length
    linhas.push({ id: 'metas', nome: 'Guardar nas metas', valor: r.aportesPlanejados, quantidade: n, detalhe: plural(n, 'meta', 'metas') })
  } else if (tipo === 'prevista' && Math.max(r.aportesPlanejados, r.aportesNoMes) > 0) {
    const ainda = Math.max(0, r.aportesPlanejados - r.aportesNoMes)
    linhas.push({
      id: 'metas', nome: 'Metas', valor: Math.max(r.aportesPlanejados, r.aportesNoMes), quantidade: doMes.length,
      detalhe: `já guardou ${reais(r.aportesNoMes)} · ainda vai guardar ${reais(ainda)}`, jaSaiu: r.aportesNoMes, aindaVaiSair: ainda,
    })
  }

  const realDaAba = tipo === 'prevista' ? r.realPrevistoPorChave : r.realPorChave
  const acimaDoPlano = tipo === 'planejada' ? [] : CHAVES
    .filter((k) => r.planejadoPorChave[k] > 0 && realDaAba[k] > r.planejadoPorChave[k])
    .map((k) => ({ nome: nome(k), excesso: realDaAba[k] - r.planejadoPorChave[k] }))
    .sort((x, y) => y.excesso - x.excesso)
  const semGasto = tipo === 'real' ? CHAVES.filter((k) => r.planejadoPorChave[k] > 0 && r.realPorChave[k] === 0).map(nome) : []

  // RN388: entradas do mês; na aba real, só as que já entraram
  const extrasLinhas: LinhaEntrada[] = r.extras.contribuicoes
    .filter((c) => tipo !== 'real' || c.entrou)
    .map((c) => ({ entrada: c.entrada, valor: c[tipo], detalhe: detalheDaEntrada(c, tipo, hoje), falta: Math.max(0, -c.livre) }))
  const totalExtras = r.extras[tipo]
  const deFora = r.pagos.filter((p) => !p.entrada.dia.startsWith(mes))
  const outrosMeses = tipo === 'real' || !deFora.length ? null
    : `Pago com entradas de outros meses: ${listaCurta(deFora.map((p) => `${p.item.nome} ${reais(p.valor)} (${p.entrada.descricao} de ${nomeMes(p.entrada.dia)})`))}. Não está na conta acima.`
  const somaLinhas = linhas.reduce((s, l) => s + l.valor, 0)
  return {
    tipo, renda: r.renda, extras: { total: totalExtras, linhas: extrasLinhas }, linhas, total: r.renda + totalExtras - somaLinhas, acimaDoPlano, semGasto,
    jaSaiu: linhas.reduce((s, l) => s + (l.jaSaiu ?? 0), 0), aindaVaiSair: linhas.reduce((s, l) => s + (l.aindaVaiSair ?? 0), 0), outrosMeses,
  }
}

const listaCurta = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`)

/** RN365: as até 3 maiores saídas da conta, para "O que mais pesa". */
export const oQueMaisPesa = (c: ContaSobra): LinhaSobra[] => [...c.linhas].sort((x, y) => y.valor - x.valor).slice(0, 3)

/** RN353: um gasto vai para a linha da chave dele; Outros recebe também as categorias fora da lista (RN357). */
export const gastosDaChave = (expenses: Expense[], k: ChaveOrcamento, mes: string): Expense[] =>
  listaDeGastos(expenses, mes).filter((e) => chaveDoGasto(e.category) === k)

// ---------- editar gastos na tela (Adendo 1, RN289 a RN296) ----------

/** RN290: do dia 1 do mês anterior ao de hoje até hoje (dia lógico). */
export function janelaDeGastos(hoje: string): { min: string; max: string } {
  return { min: `${mudarMes(hoje, -1).slice(0, 7)}-01`, max: hoje }
}

/** RN290: editável é o gasto variável (não fixo) com o dia dentro da janela. */
export function gastoEditavel(e: Pick<Expense, 'id' | 'day'>, hoje: string): boolean {
  const j = janelaDeGastos(hoje)
  return !ehFixo(e) && e.day >= j.min && e.day <= j.max
}

/** Gasto importado do extrato do banco (Adendo 3, RN370). */
export const ehDoExtrato = (e: Pick<Expense, 'id'>) => e.id.startsWith('extrato:')

/** RN380: dias aceitos na edição. O gasto do extrato muda só dentro do próprio mês (até hoje); os outros, na janela da RN290. */
export function janelaDoGasto(e: Pick<Expense, 'id' | 'day'>, hoje: string): { min: string; max: string } {
  if (!ehDoExtrato(e)) return janelaDeGastos(hoje)
  const mes = e.day.slice(0, 7)
  const fim = `${mes}-${String(ultimoDia(mes)).padStart(2, '0')}`
  return { min: `${mes}-01`, max: fim < hoje ? fim : hoje }
}

/** RN380: na tela, o gasto do extrato é editável em qualquer mês; os outros seguem a RN290. A IA continua com `gastoEditavel`. */
export const gastoEditavelNaTela = (e: Pick<Expense, 'id' | 'day'>, hoje: string): boolean => (ehDoExtrato(e) ? e.day <= hoje : gastoEditavel(e, hoje))

/** RN289: gastos do mês, do dia mais recente para o mais antigo e, no mesmo dia, do gravado por último para o primeiro. */
export function listaDeGastos(expenses: Expense[], mes: string): Expense[] {
  return expenses.filter((e) => e.day.startsWith(mes)).sort((a, b) => b.day.localeCompare(a.day) || b.updated_at.localeCompare(a.updated_at))
}

/** O que a folha "Editar gasto" (e a conversa com a IA) informa: textos como digitados. */
export interface CamposGasto { valor: string; categoria: string; descricao: string; dia: string }
export type GastoValidado = Pick<Expense, 'amount_cents' | 'category' | 'note' | 'day'>
export type ErrosGasto = Partial<Record<keyof CamposGasto, string>>
export type ResultadoGasto = { ok: true; gasto: GastoValidado } | { ok: false; erros: ErrosGasto }

/**
 * RN291: valor de R$ 0,01 ao máximo, categoria da lista (ou a `categoriaAtual` de um gasto antigo, se não foi trocada),
 * descrição de uma linha com até 80 caracteres (vazia vira nulo) e dia dentro da janela, nunca futuro.
 */
export function validarGasto(c: CamposGasto, hoje: string, categoriaAtual?: string, j = janelaDeGastos(hoje)): ResultadoGasto {
  const erros: ErrosGasto = {}
  const valor = lerReais(c.valor)
  if (!valor.ok) erros.valor = valor.erro
  if (!(CATEGORIAS_GASTO as readonly string[]).includes(c.categoria) && c.categoria !== categoriaAtual) erros.categoria = 'Escolha a categoria.'
  const descricao = c.descricao.replace(/\s+/g, ' ').trim()
  const letras = [...descricao].length
  if (letras > LIMITES.descricao) erros.descricao = `${letras} de ${LIMITES.descricao}. Encurte a descrição.`
  if (!ehDiaValido(c.dia) || c.dia < j.min || c.dia > j.max) erros.dia = `Escolha um dia entre ${diaCurto(j.min)} e ${j.max === hoje ? 'hoje' : diaCurto(j.max)}.`
  if (!valor.ok || Object.keys(erros).length) return { ok: false, erros }
  return { ok: true, gasto: { amount_cents: valor.cents, category: c.categoria, note: descricao || null, day: c.dia } }
}

// ---------- criar e editar metas na tela (Adendo 1, RN298 a RN305) ----------

/** RN299: o alvo e o já guardado aceitam mais que um gasto (entrada de apartamento). */
export const ALVO_MAX_CENTS = 999_999_999
export const MAX_METAS = MAX.metas
export const ERRO_LIMITE_METAS = `Você já tem ${MAX.metas} metas. Apague uma para criar outra.`

/** O que a folha de meta (e a conversa com a IA) informa: textos como digitados. Vazio em "já guardado" e "por mês" vale zero. */
export interface CamposMeta { nome: string; alvo: string; guardado: string; mensal: string }
export type MetaValidada = Pick<MetaPoupanca, 'nome' | 'alvo_cents' | 'guardado_inicial_cents' | 'aporte_mensal_cents'>
export type ErrosMeta = Partial<Record<keyof CamposMeta, string>>
export type ResultadoMeta = { ok: true; meta: MetaValidada } | { ok: false; erros: ErrosMeta }

/** Nome sem diferenciar maiúsculas nem acentos, para achar repetido ("viagem" e "Viagem"). */
export const nomeSemAcento = (nome: string) => nome.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** RN299: mesmos limites do arquivo (RN31), nome único entre as `outras` metas. `idAtual` é a própria meta, na edição. */
export function validarMeta(c: CamposMeta, metas: MetaPoupanca[], idAtual?: string): ResultadoMeta {
  const erros: ErrosMeta = {}
  const nome = c.nome.replace(/\s+/g, ' ').trim()
  if (!nomeValido(nome)) erros.nome = `O nome precisa ter de 1 a ${MAX.nome} caracteres.`
  else if (metas.some((m) => m.id !== idAtual && nomeSemAcento(m.nome) === nomeSemAcento(nome))) erros.nome = 'Já existe uma meta com este nome.'
  const alvo = lerCentavos(c.alvo)
  if (alvo === null) erros.alvo = ERRO_VALOR
  else if (alvo <= 0) erros.alvo = 'O valor alvo precisa ser maior que zero.'
  else if (alvo > ALVO_MAX_CENTS) erros.alvo = 'O valor alvo máximo é R$ 9.999.999,99.'
  const guardado = c.guardado.trim() ? lerCentavos(c.guardado) : 0
  if (guardado === null) erros.guardado = ERRO_VALOR
  else if (guardado > ALVO_MAX_CENTS) erros.guardado = 'O valor máximo é R$ 9.999.999,99.'
  const mensal = c.mensal.trim() ? lerCentavos(c.mensal) : 0
  if (mensal === null) erros.mensal = ERRO_VALOR
  else if (mensal > CONFIG.expenseMaxCents) erros.mensal = 'O valor máximo é R$ 99.999,99.'
  if (alvo === null || guardado === null || mensal === null || Object.keys(erros).length) return { ok: false, erros }
  return { ok: true, meta: { nome, alvo_cents: alvo, guardado_inicial_cents: guardado, aporte_mensal_cents: mensal } }
}

/**
 * RN300: id no formato do arquivo (`[a-z0-9-]`, até 40), feito do nome e de um trecho aleatório, para nunca repetir
 * o de uma meta apagada. `aleatorio` vem de quem grava (o domínio é puro).
 */
export function idDeMeta(nome: string, aleatorio: string): string {
  const base = nomeSemAcento(nome).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '')
  const fim = aleatorio.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)
  return base ? `${base}-${fim}` : `meta-${fim}`
}

export const mesmaMeta = (a: MetaPoupanca, b: MetaPoupanca) =>
  a.id === b.id && a.nome === b.nome && a.alvo_cents === b.alvo_cents && a.guardado_inicial_cents === b.guardado_inicial_cents &&
  a.aporte_mensal_cents === b.aporte_mensal_cents && a.ativa === b.ativa

/** RN302: o que a edição fez com a conclusão. `xp` diz se os 50 XP entraram (concluiu por aporte) ou saíram (tinha concluído por aporte). */
export type EfeitoMeta = { tipo: 'concluiu' | 'reabriu'; xp: boolean } | null
export function efeitoNaMeta(antes: MetaPoupanca, depois: MetaPoupanca, aportes: SavingsDeposit[]): EfeitoMeta {
  const a = estadoMeta(antes, aportes, '2000-01') // o mês só serve à previsão, que aqui não é usada
  const d = estadoMeta(depois, aportes, '2000-01')
  if (!a.concluida && d.concluida) return { tipo: 'concluiu', xp: d.aporteQueConcluiu !== null }
  if (a.concluida && !d.concluida) return { tipo: 'reabriu', xp: a.aporteQueConcluiu !== null }
  return null
}

/** Textos do aviso depois de salvar a meta (seção A7 do adendo). */
export function mensagemDaEdicao(efeito: EfeitoMeta): string {
  if (efeito?.tipo === 'concluiu') return efeito.xp ? 'Meta concluída! +50 XP' : 'Meta concluída.'
  if (efeito?.tipo === 'reabriu') return efeito.xp ? 'Meta reaberta. Os 50 XP da conclusão saíram.' : 'Meta reaberta.'
  return 'Meta atualizada.'
}

// ---------- entradas extras e "me devem" na tela (Adendo 3, RN381 a RN392) ----------

export interface CamposEntrada { valor: string; descricao: string; tipo: TipoEntrada; dia: string }
export type ErrosEntrada = Partial<Record<keyof CamposEntrada, string>>
export type EntradaValidada = Pick<EntradaExtra, 'valor_cents' | 'descricao' | 'tipo' | 'dia'>
export const ERRO_LIMITE_ENTRADAS = 'Você chegou a 500 entradas extras. Apague as mais antigas para criar outra.'
export const AVISO_ENTRADA_IGUAL = 'Já existe uma entrada igual neste dia.'

/** RN381: dias aceitos para uma entrada: de 24 meses antes de hoje até 12 meses depois. */
export const janelaDeEntradas = (hoje: string) => ({ min: mudarMes(hoje, -24), max: mudarMes(hoje, 12) })

/** RN381: valor de R$ 0,01 ao máximo, descrição de 1 a 80 caracteres numa linha, tipo da lista (ou o atual, na edição) e dia na janela. */
export function validarEntrada(c: CamposEntrada, hoje: string, tipoAtual?: TipoEntrada): { ok: true; entrada: EntradaValidada } | { ok: false; erros: ErrosEntrada } {
  const erros: ErrosEntrada = {}
  const valor = lerReais(c.valor)
  if (!valor.ok) erros.valor = valor.erro
  const descricao = c.descricao.replace(/\s+/g, ' ').trim()
  const letras = [...descricao].length
  if (!letras) erros.descricao = 'Escreva uma descrição.'
  else if (letras > LIMITES_EXTRAS.descricao) erros.descricao = `${letras} de ${LIMITES_EXTRAS.descricao}. Encurte a descrição.`
  if (!TIPOS_DA_TELA.includes(c.tipo) && c.tipo !== tipoAtual) erros.tipo = 'Escolha o tipo.'
  const j = janelaDeEntradas(hoje)
  if (!ehDiaValido(c.dia) || c.dia < j.min || c.dia > j.max) erros.dia = `Escolha um dia entre ${dataCompleta(j.min)} e ${dataCompleta(j.max)}.`
  if (!valor.ok || Object.keys(erros).length) return { ok: false, erros }
  return { ok: true, entrada: { valor_cents: valor.cents, descricao, tipo: c.tipo, dia: c.dia } }
}

/** RN381: mesma data, valor e descrição de outra entrada: permitido, com aviso antes de salvar. */
export const entradaIgual = (lista: EntradaExtra[], e: EntradaValidada, idAtual?: string) =>
  lista.some((x) => x.id !== idAtual && x.dia === e.dia && x.valor_cents === e.valor_cents && nomeSemAcento(x.descricao) === nomeSemAcento(e.descricao))

/** RN391: o que falta é derivado: quanto, menos a soma das entradas com o `me_devem_id` dela. */
export function estadoMeDevem(m: MeDevem, entradas: EntradaExtra[]): { recebido: number; falta: number; quitado: boolean; recebidoEm: string | null } {
  const recebimentos = entradas.filter((e) => e.me_devem_id === m.id)
  const recebido = recebimentos.reduce((s, e) => s + e.valor_cents, 0)
  const falta = Math.max(0, m.valor_cents - recebido)
  const recebidoEm = recebimentos.reduce<string | null>((d, e) => (d === null || e.dia > d ? e.dia : d), null)
  return { recebido, falta, quitado: falta === 0, recebidoEm }
}

export interface CamposMeDevem { quem: string; valor: string; desde: string; nota: string }
export type ErrosMeDevem = Partial<Record<keyof CamposMeDevem, string>>
export type MeDevemValidado = Pick<MeDevem, 'quem' | 'valor_cents' | 'desde' | 'nota'>
export const ERRO_LIMITE_ME_DEVEM = 'Você chegou a 50 registros em Me devem. Apague um para anotar outro.'

/** RN390 e RN392: quem com 1 a 40 caracteres, quanto de R$ 0,01 ao máximo (nunca menos que o já recebido), desde de 10 anos atrás até hoje. */
export function validarMeDevem(c: CamposMeDevem, hoje: string, recebido = 0): { ok: true; meDevem: MeDevemValidado } | { ok: false; erros: ErrosMeDevem } {
  const erros: ErrosMeDevem = {}
  const quem = c.quem.replace(/\s+/g, ' ').trim()
  if (!quem || [...quem].length > LIMITES_EXTRAS.quem) erros.quem = `Diga quem te deve, com até ${LIMITES_EXTRAS.quem} caracteres.`
  const valor = lerReais(c.valor)
  if (!valor.ok) erros.valor = valor.erro
  else if (valor.cents < recebido) erros.valor = `Você já recebeu ${reais(recebido)} desta dívida.`
  const min = mudarMes(hoje, -120)
  if (!ehDiaValido(c.desde) || c.desde < min || c.desde > hoje) erros.desde = `Escolha um dia entre ${dataCompleta(min)} e hoje.`
  const nota = c.nota.replace(/\s+/g, ' ').trim()
  if ([...nota].length > LIMITES_EXTRAS.nota) erros.nota = `${[...nota].length} de ${LIMITES_EXTRAS.nota}. Encurte a nota.`
  if (!valor.ok || Object.keys(erros).length) return { ok: false, erros }
  return { ok: true, meDevem: { quem, valor_cents: valor.cents, desde: c.desde, nota: nota || null } }
}

/** RN391: o valor não passa do que falta; o dia vai de "desde" até hoje. */
export function validarRecebi(valor: string, dia: string, m: MeDevem, falta: number, hoje: string): { ok: true; cents: number; dia: string } | { ok: false; erros: { valor?: string; dia?: string } } {
  const erros: { valor?: string; dia?: string } = {}
  const v = lerReais(valor)
  if (!v.ok) erros.valor = v.erro
  else if (v.cents > falta) erros.valor = `O valor passa do que falta (${reais(falta)}).`
  if (!ehDiaValido(dia) || dia < m.desde || dia > hoje) erros.dia = `Escolha um dia entre ${dataCompleta(m.desde)} e hoje.`
  if (!v.ok || Object.keys(erros).length) return { ok: false, erros }
  return { ok: true, cents: v.cents, dia }
}

/** RN391: a entrada que nasce do "Recebi". */
export const descricaoDoRecebi = (m: MeDevem) => [...`${m.quem} (me devia)`].slice(0, LIMITES_EXTRAS.descricao).join('')

// ---------- "pago com" (RN385, RN386) ----------

/** O vínculo do item naquele mês, se houver (um item, num mês, liga a uma entrada só). */
export function vinculoDoItem(b: Bolso, itemId: string, mes: string): { entrada: EntradaExtra; v: VinculoPago } | null {
  for (const entrada of entradasDe(b)) {
    const v = entrada.paga.find((x) => x.item_id === itemId && x.mes === mes)
    if (v) return { entrada, v }
  }
  return null
}

/** RN385: entradas que podem pagar um item: do mês corrente, de até 12 meses atrás ou das próximas, da mais recente para a mais antiga. */
export const entradasParaPagar = (b: Bolso, hoje: string): EntradaExtra[] =>
  entradasDe(b).filter((e) => e.dia >= `${mudarMes(hoje, -12).slice(0, 7)}-01`).sort((x, y) => y.dia.localeCompare(x.dia))

/** RN385: gastos do mês, de qualquer chave e sem outro vínculo, com o valor do item ou a descrição igual ao nome (critérios da RN360). */
export function gastosParecidos(b: Bolso, item: ItemBolso, mes: string, expenses: Expense[]): Expense[] {
  const usados = new Set(entradasDe(b).flatMap((e) => e.paga.filter((v) => !(v.item_id === item.id && v.mes === mes)).flatMap((v) => v.gastos)))
  const custo = custoMensal(item.calculo)
  return listaDeGastos(expenses, mes).filter((e) => !usados.has(e.id) && e.id !== idFixo(mes, item.id)
    && (e.amount_cents === custo || (e.note !== null && nomeSemAcento(e.note) === nomeSemAcento(item.nome))))
}

/**
 * RN385: liga o item do mês à entrada `alvo` (ou desliga, com `alvo` nulo). Tira o vínculo anterior do item naquele mês e os gastos
 * escolhidos de qualquer outro vínculo; as entradas que mudam ganham `atualizado_em` novo.
 */
export function comVinculo(entradas: EntradaExtra[], itemId: string, mes: string, alvo: { entradaId: string; gastos: string[] } | null, agoraIso: string): EntradaExtra[] {
  const gastos = new Set(alvo?.gastos ?? [])
  return entradas.map((e) => {
    let paga = e.paga.filter((v) => !(v.item_id === itemId && v.mes === mes)).map((v) => ({ ...v, gastos: v.gastos.filter((g) => !gastos.has(g)) }))
    if (alvo && e.id === alvo.entradaId) paga = [...paga, { item_id: itemId, mes, gastos: [...gastos].slice(0, LIMITES_EXTRAS.gastosVinculo) }].slice(-LIMITES_EXTRAS.vinculos)
    const mudou = JSON.stringify(paga) !== JSON.stringify(e.paga)
    return mudou ? { ...e, paga, atualizado_em: agoraIso } : e
  })
}

/** RN385: itens pagos com entrada no mês passado que continuam no plano deste mês, sem vínculo: voltaram à conta. */
export function itensQueVoltaram(b: Bolso, hoje: string): string[] {
  const mes = hoje.slice(0, 7)
  const anterior = mudarMes(hoje, -1).slice(0, 7)
  const nomes: string[] = []
  for (const e of entradasDe(b)) {
    for (const v of e.paga) {
      if (v.mes !== anterior) continue
      const item = b.itens.find((it) => it.id === v.item_id)
      if (itemPagavel(item) && !vinculoDoItem(b, item.id, mes) && !nomes.includes(item.nome)) nomes.push(item.nome)
    }
  }
  return nomes
}

// ---------- criar e editar o orçamento na tela (avaliação heurística, H7.1) ----------
// Pela tela só nasce item de cálculo fixo, uma vez por mês. Itens com outro cálculo (vindos do arquivo) ficam só para leitura.

export const MAX_ITENS = MAX.itens
export const ERRO_LIMITE_ITENS = `Você já tem ${MAX.itens} itens no orçamento. Remova um para criar outro.`

/** O que a tela de item informa: textos como digitados, a categoria do passo e se o gasto entra sozinho no dia. */
export interface CamposItem { nome: string; valor: string; dia: string; automatico: boolean; categoria: ChaveOrcamento }
export type ErrosItem = Partial<Record<'nome' | 'valor' | 'dia', string>>
export type ResultadoItem = { ok: true; item: ItemBolso } | { ok: false; erros: ErrosItem }

/** Item que a tela sabe editar: cálculo fixo, uma vez por mês. */
export const itemEditavel = (it: ItemBolso) => it.calculo.tipo === 'fixo' && it.calculo.quantidade_mes === 1

/** Renda mensal: de zero ao teto de um gasto. Vazio não vale, para zero ser uma escolha. */
export function validarRenda(texto: string): { ok: true; cents: number } | { ok: false; erro: string } {
  const cents = texto.trim() ? lerCentavos(texto) : null
  if (cents === null) return { ok: false, erro: texto.trim() ? ERRO_VALOR : 'Digite quanto entra por mês. Pode ser 0,00.' }
  if (cents > CONFIG.expenseMaxCents) return { ok: false, erro: 'O valor máximo é R$ 99.999,99.' }
  return { ok: true, cents }
}

/** id no formato do arquivo (`[a-z0-9-]`, até 40), feito do nome; repetido ganha "-2", "-3" e assim por diante. */
export function novoIdItem(nome: string, itens: Pick<ItemBolso, 'id'>[]): string {
  const base = nomeSemAcento(nome).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '') || 'item'
  const usados = new Set(itens.map((it) => it.id))
  if (!usados.has(base)) return base
  let n = 2
  while (usados.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

/**
 * Mesmos limites do arquivo (RN31): nome de 1 a 60 letras, único entre os `itens` (sem diferenciar maiúsculas nem acentos),
 * valor de R$ 0,01 ao teto e dia de 1 a 31. `idAtual` é o próprio item, na edição: ele mantém id e o que a tela não mostra
 * (pago por, ativo, categoria do gasto, observação). Item novo nasce pago por mim, ativo, com id de `novoIdItem`.
 */
export function validarItem(c: CamposItem, itens: ItemBolso[], idAtual?: string): ResultadoItem {
  const erros: ErrosItem = {}
  const nome = c.nome.replace(/\s+/g, ' ').trim()
  if (!nomeValido(nome)) erros.nome = `O nome precisa ter de 1 a ${MAX.nome} caracteres.`
  else if (itens.some((it) => it.id !== idAtual && nomeSemAcento(it.nome) === nomeSemAcento(nome))) erros.nome = 'Já existe um item com este nome.'
  const valor = lerCentavos(c.valor)
  if (valor === null) erros.valor = ERRO_VALOR
  else if (valor <= 0) erros.valor = 'O valor precisa ser maior que zero.'
  else if (valor > CONFIG.expenseMaxCents) erros.valor = 'O valor máximo é R$ 99.999,99.'
  const dia = /^\d{1,2}$/.test(c.dia.trim()) ? +c.dia.trim() : NaN
  if (!(dia >= 1 && dia <= 31)) erros.dia = 'Escolha um dia entre 1 e 31.'
  if (valor === null || Object.keys(erros).length) return { ok: false, erros }
  const antes = idAtual !== undefined ? itens.find((it) => it.id === idAtual) : undefined
  // a categoria do gasto só fica se continuar dentro da categoria do orçamento
  const gasto = antes?.categoria_gasto && CHAVES_ORCAMENTO[c.categoria].gastos.includes(antes.categoria_gasto) ? { categoria_gasto: antes.categoria_gasto } : {}
  return {
    ok: true,
    item: {
      id: antes?.id ?? novoIdItem(nome, itens), nome, categoria: c.categoria, pago_por: antes?.pago_por ?? 'eu', ativo: antes?.ativo ?? true,
      lancamento: c.automatico ? 'automatico' : 'manual', dia, ...gasto, ...(antes?.observacao !== undefined ? { observacao: antes.observacao } : {}),
      calculo: { tipo: 'fixo', valor_cents: valor, quantidade_mes: 1 },
    },
  }
}
