// Orçamento do próprio bolso e metas de poupança (spec bolso-e-metas, RN30 a RN55).
// Regras puras: validação do bloco "bolso" da configuração, fórmulas, mapeamento, fixos e previsões.
import { CATEGORIAS_GASTO, CONFIG } from './config'
import { dataCompleta, diaCurto, ehDiaValido, localDe, mudarMes, somarDias } from './datas'
import { ERRO_VALOR, lerCentavos, lerReais, reais } from './dinheiro'
import { LIMITES } from './falar-prompts'
import type { Expense, SavingsDeposit } from './tipos'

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
export interface Bolso { renda_mensal_cents: number; itens: ItemBolso[]; metas: MetaPoupanca[]; origem?: OrigemBolso | null }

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
  return { renda_mensal_cents: renda, itens, metas, ...(bruto.origem !== undefined ? { origem: lerOrigem(bruto.origem) } : {}) }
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

export interface ResumoBolso {
  renda: number
  planejado: number
  planejadoPorChave: Record<ChaveOrcamento, number>
  real: number
  realPorChave: Record<ChaveOrcamento, number>
  aportesPlanejados: number
  aportesNoMes: number
  sobraPlanejada: number
  sobraReal: number
  metasPedemAMais: number // RN38: quanto os aportes planejados passam da sobra; 0 se cabem
  totalEstimado: number // RN39, referência
  morandoSozinho: number
}

export function resumoDoMes(b: Bolso, expenses: Expense[], aportes: SavingsDeposit[], mes: string): ResumoBolso {
  const planejadoPorChave = zeros()
  const realPorChave = zeros()
  let totalEstimado = 0
  let moradiaInativa = 0
  for (const it of b.itens) {
    const custo = custoMensal(it.calculo)
    if (it.ativo) totalEstimado += custo
    else if (it.categoria === 'moradia') moradiaInativa += custo
    if (it.ativo && it.pago_por === 'eu') planejadoPorChave[it.categoria] += custo
  }
  for (const e of expenses) if (e.day.startsWith(mes)) realPorChave[chaveDoGasto(e.category)] += e.amount_cents
  const soma = (r: Record<ChaveOrcamento, number>) => CHAVES.reduce((s, k) => s + r[k], 0)
  const planejado = soma(planejadoPorChave)
  const real = soma(realPorChave)
  const aportesPlanejados = b.metas
    .filter((m) => m.ativa && !estadoMeta(m, aportes, mes).concluida)
    .reduce((s, m) => s + m.aporte_mensal_cents, 0)
  const aportesNoMes = aportes.filter((a) => a.day.startsWith(mes)).reduce((s, a) => s + a.amount_cents, 0)
  const renda = b.renda_mensal_cents
  return {
    renda, planejado, planejadoPorChave, real, realPorChave, aportesPlanejados, aportesNoMes,
    sobraPlanejada: renda - planejado - aportesPlanejados,
    sobraReal: renda - real - aportesNoMes,
    metasPedemAMais: Math.max(0, aportesPlanejados - (renda - planejado)),
    totalEstimado, morandoSozinho: totalEstimado + moradiaInativa,
  }
}

/**
 * Sobra prevista no fim do mês (M5): o que já passou do plano conta pelo real, o resto pelo planejado.
 * renda − soma por categoria de max(planejado, real) − max(aportes planejados, aportes do mês).
 */
export function sobraPrevista(r: ResumoBolso): number {
  const gastos = CHAVES.reduce((s, k) => s + Math.max(r.planejadoPorChave[k], r.realPorChave[k]), 0)
  return r.renda - gastos - Math.max(r.aportesPlanejados, r.aportesNoMes)
}

// ---------- "De onde vem" a sobra (Adendo 2, RN352 a RN356, RN365) ----------

export type TipoSobra = 'prevista' | 'real' | 'planejada'
/** Uma parcela que sai da renda: uma chave do orçamento ou as metas. `quantidade` é de gastos, itens, valores ou metas, conforme a aba. */
export interface LinhaSobra { id: ChaveOrcamento | 'metas'; nome: string; valor: number; quantidade: number; detalhe: string }
export interface ContaSobra {
  tipo: TipoSobra
  renda: number
  linhas: LinhaSobra[]
  total: number // renda menos a soma das linhas, centavo a centavo
  acimaDoPlano: { nome: string; excesso: number }[] // abas real e prevista
  semGasto: string[] // aba real: chaves planejadas sem gasto
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/**
 * RN356: as três contas saem do mesmo `resumoDoMes` que o topo da tela, sem outro caminho de cálculo.
 * As quantidades vêm de uma passada sobre os gastos e os aportes do mês (RN33: categoria desconhecida conta em Outros).
 */
export function contaDaSobra(tipo: TipoSobra, r: ResumoBolso, b: Bolso, expenses: Expense[], aportes: SavingsDeposit[], mes: string): ContaSobra {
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
  if (tipo === 'real') {
    for (const k of CHAVES) {
      if (r.realPorChave[k] <= 0) continue
      const inclui = qtdFixos[k] ? ` · inclui ${reais(fixos[k])} de ${plural(qtdFixos[k], 'fixo já lançado', 'fixos já lançados')}` : ''
      linhas.push({ id: k, nome: nome(k), valor: r.realPorChave[k], quantidade: qtd[k], detalhe: `${plural(qtd[k], 'gasto', 'gastos')}${inclui}` })
    }
  } else if (tipo === 'planejada') {
    for (const k of CHAVES) {
      if (r.planejadoPorChave[k] <= 0) continue
      const n = b.itens.filter((it) => it.categoria === k && it.ativo && it.pago_por === 'eu').length
      linhas.push({ id: k, nome: nome(k), valor: r.planejadoPorChave[k], quantidade: n, detalhe: plural(n, 'item', 'itens') })
    }
  } else {
    for (const k of CHAVES) {
      const plan = r.planejadoPorChave[k]
      const real = r.realPorChave[k]
      const valor = Math.max(plan, real)
      if (valor <= 0) continue
      const detalhe = plan === 0 ? 'fora do plano' : real > plan ? `pelo real, ${reais(real - plan)} acima do plano de ${reais(plan)}` : `pelo plano, já saiu ${reais(real)}`
      linhas.push({ id: k, nome: nome(k), valor, quantidade: qtd[k], detalhe })
    }
  }
  // do maior para o menor; o sort é estável, então o empate fica na ordem de CHAVES
  linhas.sort((x, y) => y.valor - x.valor)

  const doMes = aportes.filter((a) => a.day.startsWith(mes))
  if (tipo === 'real' && r.aportesNoMes > 0) {
    linhas.push({ id: 'metas', nome: 'Guardado nas metas', valor: r.aportesNoMes, quantidade: doMes.length, detalhe: plural(doMes.length, 'valor', 'valores') })
  } else if (tipo === 'planejada' && r.aportesPlanejados > 0) {
    const n = b.metas.filter((m) => m.ativa && !estadoMeta(m, aportes, mes).concluida).length
    linhas.push({ id: 'metas', nome: 'Guardar nas metas', valor: r.aportesPlanejados, quantidade: n, detalhe: plural(n, 'meta', 'metas') })
  } else if (tipo === 'prevista' && Math.max(r.aportesPlanejados, r.aportesNoMes) > 0) {
    const peloGuardado = r.aportesNoMes > r.aportesPlanejados
    linhas.push({
      id: 'metas', nome: 'Metas', valor: Math.max(r.aportesPlanejados, r.aportesNoMes), quantidade: doMes.length,
      detalhe: peloGuardado ? 'pelo que já guardou' : 'pelo plano',
    })
  }

  const acimaDoPlano = tipo === 'planejada' ? [] : CHAVES
    .filter((k) => r.planejadoPorChave[k] > 0 && r.realPorChave[k] > r.planejadoPorChave[k])
    .map((k) => ({ nome: nome(k), excesso: r.realPorChave[k] - r.planejadoPorChave[k] }))
    .sort((x, y) => y.excesso - x.excesso)
  const semGasto = tipo === 'real' ? CHAVES.filter((k) => r.planejadoPorChave[k] > 0 && r.realPorChave[k] === 0).map(nome) : []
  return { tipo, renda: r.renda, linhas, total: r.renda - linhas.reduce((s, l) => s + l.valor, 0), acimaDoPlano, semGasto }
}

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
export function validarGasto(c: CamposGasto, hoje: string, categoriaAtual?: string): ResultadoGasto {
  const erros: ErrosGasto = {}
  const valor = lerReais(c.valor)
  if (!valor.ok) erros.valor = valor.erro
  if (!(CATEGORIAS_GASTO as readonly string[]).includes(c.categoria) && c.categoria !== categoriaAtual) erros.categoria = 'Escolha a categoria.'
  const descricao = c.descricao.replace(/\s+/g, ' ').trim()
  const letras = [...descricao].length
  if (letras > LIMITES.descricao) erros.descricao = `${letras} de ${LIMITES.descricao}. Encurte a descrição.`
  const j = janelaDeGastos(hoje)
  if (!ehDiaValido(c.dia) || c.dia < j.min || c.dia > j.max) erros.dia = `Escolha um dia entre ${diaCurto(j.min)} e hoje.`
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
