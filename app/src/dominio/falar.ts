// Falar: interpretação e validação da resposta da IA (spec RN78 a RN105). Regras puras, sem rede e sem banco.
// A resposta é dado não confiável: só entram os campos da tela, cada um pela mesma regra do campo manual.
import { litros, totalAgua, type EstadoAgua } from './agua'
import { CHAVES_ORCAMENTO, ehFixo, fixosDoMes, idFixo, itemDoFixo, type Bolso, type ItemBolso } from './bolso'
import { CATEGORIAS_GASTO, CONFIG } from './config'
import { lerReais, reais } from './dinheiro'
import { LIMITES } from './falar-prompts'
import type { Sugestao } from './personalizacao'
import { formatarKg, precisaConfirmarPeso } from './peso'
import type { MetaRascunho } from './sugestoes'
import { AREAS_PRONTAS, MAX_METAS_DIA, type AreaId, type DayGoal, type Expense, type WorkoutStatus } from './tipos'

// ---------- chave (RN64, RN66) ----------

export type ResultadoChave = { ok: true; chave: string } | { ok: false; erro: string }

/**
 * Apara as pontas; vazia, com espaço no meio, fora de 20 a 300 caracteres ou com símbolo que chave do Google não usa é recusada sem chamada.
 * O Google não documenta prefixo nem tamanho fixos, então só o conjunto de caracteres é conferido. Chave de outro serviço ("sk-...") também é recusada.
 */
export function validarChave(texto: string): ResultadoChave {
  const chave = texto.trim()
  if (/^sk-/i.test(chave)) return { ok: false, erro: 'Essa chave é de outro serviço. Cole a chave criada no Google AI Studio.' }
  if (chave.length < 20 || chave.length > 300 || !/^[\w.-]+$/.test(chave)) return { ok: false, erro: 'Isso não parece uma chave. Cole de novo.' }
  return { ok: true, chave }
}
export const mascararChave = (final: string) => `•••• ${final}`

// ---------- erros da chamada (seção 7.6) ----------

export type ErroIa = 'sem_rede' | 'tempo' | 'chave_recusada' | 'limite' | 'indisponivel' | 'cancelado'
export const MENSAGEM_ERRO: Record<ErroIa, string> = {
  sem_rede: 'Sem internet. Preencha à mão.',
  tempo: 'A IA não respondeu a tempo. Tente de novo ou preencha à mão.',
  chave_recusada: 'A chave foi recusada. Confira em Ajustes.',
  limite: 'A IA recusou por limite de uso ou falta de crédito. Preencha à mão.',
  indisponivel: 'Não consegui entender agora. Tente de novo ou preencha à mão.',
  cancelado: '',
}
export const NADA_ENTENDIDO = 'Não entendi nada que caiba nesta tela.'

// ---------- comuns ----------

type Reg = Record<string, unknown>
const ehObj = (x: unknown): x is Reg => typeof x === 'object' && x !== null && !Array.isArray(x)
const numero = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const cortar = (s: string, max: number) => [...s].slice(0, max).join('')
const texto = (x: unknown, max: number) => (typeof x === 'string' ? cortar(x.trim(), max) : '')
const listaDe = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
/** Comparação sem maiúsculas e sem acentos (RN91, RN92, RN105). */
export const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

export interface Marca { antes?: string; confira?: boolean }
export interface NaoEntrou { trecho: string; motivo: string }
/** O que o cartão Falar mostra depois de entender. `aplicou` falso: formulário intacto (RN84). */
export interface Retorno { aplicou: boolean; resumo: string; naoEntrou: NaoEntrou[]; dica?: string }

const MOTIVO: Record<string, (detalhe: string) => string> = {
  outro_dia: () => 'o Falar só registra hoje',
  duvida: (d) => (d ? `ficou em dúvida entre ${d}` : 'ficou em dúvida entre dois valores'),
  gasto: () => 'gasto se lança no check-in da noite ou no Bolso',
  manha: () => 'peso, sono, energia e metas novas ficam no check-in da manhã',
  noite: () => 'treino, dieta, água e metas cumpridas ficam no check-in da noite',
  agua_acrescimo: () => 'diga o total, por exemplo 2 litros',
  meta_inexistente: () => 'essa meta não existe hoje',
}
const DICA: [string, string][] = [
  ['gasto', 'Gasto se lança no check-in da noite ou no Bolso.'],
  ['manha', 'Peso, sono, energia e metas novas ficam no check-in da manhã.'],
  ['noite', 'Treino, dieta, água e metas cumpridas ficam no check-in da noite.'],
]

/** Ressalvas e trecho não entendido viram "Não entrou"; a dica aponta a tela certa quando o assunto é de outra (RN84). */
function lerRessalvas(b: Reg): { lista: NaoEntrou[]; dica?: string } {
  const lista: NaoEntrou[] = []
  const motivos = new Set<string>()
  for (const r of listaDe(b.ressalvas).slice(0, 10)) {
    if (!ehObj(r)) continue
    const trecho = texto(r.trecho, LIMITES.trecho)
    const motivo = typeof r.motivo === 'string' ? r.motivo.toLowerCase() : ''
    if (!trecho || !(motivo in MOTIVO)) continue
    motivos.add(motivo)
    lista.push({ trecho, motivo: MOTIVO[motivo](texto(r.detalhe, 40)) })
  }
  const solto = texto(b.nao_entendido, LIMITES.trecho)
  if (solto && !lista.some((n) => n.trecho === solto)) lista.push({ trecho: solto, motivo: 'não entendi' })
  return { lista, dica: DICA.find(([m]) => motivos.has(m))?.[1] }
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
const horasMin = (h: number) => {
  const m = Math.round(h * 60)
  return m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m / 60} h`
}

// ---------- manhã (RN88 a RN92) ----------

export interface FormManha { peso: string; sono: number | null; energia: number | null; metas: MetaRascunho[] }
export interface MarcasManha { peso?: Marca; sono?: Marca; energia?: Marca; metas: Record<number, Marca> }
export interface FalaManha extends Retorno { form: FormManha; marcas: MarcasManha }

const ENERGIA_NOME: Record<string, number> = { baixa: 1, fraca: 2, ok: 3, normal: 3, boa: 4, alta: 5 }

/** Aplica a resposta sobre o formulário da manhã: só os campos citados mudam (RN80); o resto vai para "Não entrou". */
export function aplicarManha(bruto: unknown, form: FormManha, apoio: { ultimoPeso: number | null; sugestoes: Sugestao[] }): FalaManha {
  const b = ehObj(bruto) ? bruto : {}
  const { lista: naoEntrou, dica } = lerRessalvas(b)
  const novo: FormManha = { ...form, metas: form.metas.map((m) => ({ ...m })) }
  const marcas: MarcasManha = { metas: {} }
  const resumo: string[] = []

  if (b.peso_kg != null) {
    const kg = numero(b.peso_kg)
    const arred = kg === null ? null : Math.round(kg * 10) / 10
    if (arred === null || arred < CONFIG.weightMin || arred > CONFIG.weightMax) {
      naoEntrou.push({ trecho: `peso ${texto(String(b.peso_kg), 12).replace('.', ',')}`, motivo: 'Peso fora do esperado, confere? Aceito de 30,0 a 300,0 kg.' })
    } else {
      novo.peso = formatarKg(arred)
      const antes = form.peso.trim()
      marcas.peso = { ...(antes && antes !== novo.peso ? { antes } : {}), ...(precisaConfirmarPeso(arred, apoio.ultimoPeso) ? { confira: true } : {}) }
      resumo.push(`peso ${novo.peso} kg`)
    }
  }

  if (b.sono_horas != null) {
    const h = numero(b.sono_horas)
    if (h === null || h < 3 || h > 12) {
      naoEntrou.push({ trecho: `sono de ${texto(String(b.sono_horas), 8).replace('.', ',')} h`, motivo: 'aceito de 3 a 12 horas' })
    } else {
      const meia = Math.round(h * 2) / 2
      novo.sono = meia
      marcas.sono = form.sono !== null && form.sono !== meia ? { antes: horasMin(form.sono) } : {}
      resumo.push(`sono ${horasMin(meia)}${Math.abs(meia - h) > 0.01 ? `, arredondado de ${horasMin(h)}` : ''}`)
    }
  }

  if (b.energia != null) {
    const e = typeof b.energia === 'string' ? ENERGIA_NOME[semAcento(b.energia)] ?? Number(b.energia) : b.energia
    if (typeof e !== 'number' || !Number.isInteger(e) || e < 1 || e > 5) {
      naoEntrou.push({ trecho: `energia ${texto(String(b.energia), 12)}`, motivo: 'a energia vai de 1 a 5' })
    } else {
      novo.energia = e
      marcas.energia = form.energia !== null && form.energia !== e ? { antes: String(form.energia) } : {}
      resumo.push(`energia ${e}`)
    }
  }

  // metas: só posições vazias, em ordem, criando linhas novas até 6; nunca troca uma preenchida (RN91, RN330)
  const faladas = listaDe(b.metas).filter(ehObj)
  let entraram = 0
  let cortadas = 0
  faladas.forEach((m, i) => {
    const inteiro = typeof m.titulo === 'string' ? m.titulo.trim() : ''
    const title = cortar(inteiro, 80)
    if (!title) return
    if (novo.metas.some((x) => semAcento(x.title) === semAcento(title))) return // já está na tela
    let vaga = i < MAX_METAS_DIA ? novo.metas.findIndex((x) => !x.title.trim()) : -1
    if (vaga < 0 && i < MAX_METAS_DIA && novo.metas.length < MAX_METAS_DIA) vaga = novo.metas.push({ title: '', area_slug: 'trabalho' }) - 1
    if (vaga < 0) return void naoEntrou.push({ trecho: title, motivo: 'não coube: limpe uma meta para trocar' })
    const sugerida = apoio.sugestoes.find((s) => semAcento(s.titulo) === semAcento(title))?.area
    const daIa = typeof m.area === 'string' ? AREAS_PRONTAS.find((a) => a === (m.area as string).toLowerCase()) : undefined
    const area_slug: AreaId = sugerida ?? daIa ?? novo.metas[vaga].area_slug
    novo.metas[vaga] = { title, area_slug }
    marcas.metas[vaga] = {}
    entraram++
    if ([...inteiro].length > 80) cortadas++
  })
  if (entraram) resumo.push(`${plural(entraram, 'meta', 'metas')}${cortadas ? ' (título cortado em 80 letras)' : ''}`)

  return { aplicou: resumo.length > 0, resumo: resumo.join(' · '), naoEntrou, dica, form: novo, marcas }
}

// ---------- gastos falados (RN96 a RN98, RN105) ----------

interface GastoLido { descricao: string; cents: number | null; categoria: string | null; item?: ItemBolso }

const categoriaValida = (x: unknown): string | null =>
  (typeof x === 'string' ? CATEGORIAS_GASTO.find((c) => semAcento(c) === semAcento(x)) : undefined) ?? null

/** RN105: a descrição bate com o nome de um item ativo pago por "eu" (igual, ou um contém o outro em palavras inteiras). */
function itemDaDescricao(descricao: string, itens: ItemBolso[]): ItemBolso | undefined {
  const d = semAcento(descricao)
  if (d.length < 3) return undefined
  return itens.find((it) => {
    const n = semAcento(it.nome)
    return n === d || ` ${n} `.includes(` ${d} `) || ` ${d} `.includes(` ${n} `)
  })
}
export const itensDoUsuario = (b: Bolso | null): ItemBolso[] => (b?.itens ?? []).filter((it) => it.ativo && it.pago_por === 'eu')

/** Lê a lista de gastos da resposta. Gasto com valor inválido ou de outro dia não entra; sem valor ou sem categoria fica pendente. */
function lerGastos(bruto: unknown, itens: ItemBolso[]): { gastos: GastoLido[]; naoEntrou: NaoEntrou[] } {
  const gastos: GastoLido[] = []
  const naoEntrou: NaoEntrou[] = []
  const todos = listaDe(bruto).filter(ehObj)
  todos.forEach((g, i) => {
    const descricao = texto(g.descricao, LIMITES.descricao)
    const v = numero(g.valor)
    const cents = v === null ? null : Math.round(v * 100)
    const rotulo = [descricao || 'gasto', cents !== null && cents > 0 && cents <= CONFIG.expenseMaxCents ? reais(cents) : ''].filter(Boolean).join(' ')
    if (i >= LIMITES.gastos) return void naoEntrou.push({ trecho: rotulo, motivo: `passou de ${LIMITES.gastos} gastos por frase` })
    if (g.quando != null && g.quando !== 'hoje') return void naoEntrou.push({ trecho: rotulo, motivo: MOTIVO.outro_dia('') })
    if (g.valor != null && v === null) return void naoEntrou.push({ trecho: rotulo, motivo: 'Digite um valor em reais, por exemplo 25,90.' })
    if (cents !== null && cents <= 0) return void naoEntrou.push({ trecho: rotulo, motivo: 'O valor precisa ser maior que zero.' })
    if (cents !== null && cents > CONFIG.expenseMaxCents) return void naoEntrou.push({ trecho: rotulo, motivo: 'O valor máximo é R$ 99.999,99.' })
    const item = descricao ? itemDaDescricao(descricao, itens) : undefined
    const categoria = item ? item.categoria_gasto ?? CHAVES_ORCAMENTO[item.categoria].gastos[0] : categoriaValida(g.categoria)
    gastos.push({ descricao, cents, categoria, item })
  })
  return { gastos, naoEntrou }
}

/** "32,00" para o campo de valor. */
export const centavosParaCampo = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')

// ---------- noite (RN93 a RN98) ----------

export interface GastoTela { category: string; amount_cents: number; note?: string; fala?: boolean }
/** Gasto falado sem valor ou sem categoria reconhecida: fica em "Falta completar" (RN97, RN98). */
export interface GastoPendente { id: number; descricao: string; categoria: string | null; valor: string }
export interface FormNoite {
  feitas: Record<string, boolean>
  treino: WorkoutStatus | null
  dieta: 1 | 2 | 3 | null
  agua: EstadoAgua
  gastos: GastoTela[]
  pendentes: GastoPendente[]
}
export interface MarcasNoite { metas: Record<string, Marca>; treino?: Marca; dieta?: Marca; agua?: Marca }
export interface FalaNoite extends Retorno { form: FormNoite; marcas: MarcasNoite }

const TREINO: Record<string, WorkoutStatus> = { treinei: 'done', descanso: 'rest', pulei: 'skipped' }
export const NOME_TREINO: Record<WorkoutStatus, string> = { done: 'Treinei', rest: 'Descanso', skipped: 'Pulei' }
const DIETA: Record<string, 1 | 2 | 3> = { no_plano: 3, mais_ou_menos: 2, fugi: 1 }
export const NOME_DIETA: Record<1 | 2 | 3, string> = { 3: 'No plano', 2: 'Mais ou menos', 1: 'Fugi do plano' }

/** RN95: total do dia no múltiplo de 250 ml mais próximo, primeiro em garrafas de 1,5 L e depois em meios copos. */
export function aguaDoTotal(ml: number): EstadoAgua {
  const total = Math.round(ml / CONFIG.halfCupMl) * CONFIG.halfCupMl
  const garrafas = Math.min(2, Math.floor(total / CONFIG.bottleMl))
  return { bottle1: garrafas >= 1, bottle2: garrafas >= 2, half_cups: (total - garrafas * CONFIG.bottleMl) / CONFIG.halfCupMl }
}

export function aplicarNoite(
  bruto: unknown, form: FormNoite, apoio: { metas: Pick<DayGoal, 'id' | 'position' | 'title'>[]; itens: ItemBolso[] },
): FalaNoite {
  const b = ehObj(bruto) ? bruto : {}
  const { lista: naoEntrou, dica } = lerRessalvas(b)
  const novo: FormNoite = { ...form, feitas: { ...form.feitas }, gastos: [...form.gastos], pendentes: [...form.pendentes] }
  const marcas: MarcasNoite = { metas: {} }
  const resumo: string[] = []

  // metas cumpridas: só as citadas mudam (RN93)
  const citadas = listaDe(b.metas).filter(ehObj)
  if (citadas.length && !apoio.metas.length) naoEntrou.push({ trecho: 'metas cumpridas', motivo: 'não há metas hoje' })
  else {
    const mudou = new Map<number, boolean>()
    for (const c of citadas) {
      const meta = apoio.metas.find((g) => g.position === c.posicao)
      if (!meta || typeof c.feita !== 'boolean') {
        naoEntrou.push({ trecho: `meta ${texto(String(c.posicao), 6)}`, motivo: MOTIVO.meta_inexistente('') })
        continue
      }
      novo.feitas[meta.id] = c.feita
      marcas.metas[meta.id] = {}
      mudou.set(meta.position, c.feita)
    }
    const nomes = (feita: boolean) => [...mudou].filter(([, f]) => f === feita).map(([p]) => p).sort().join(' e ')
    const sim = nomes(true)
    const nao = nomes(false)
    if (sim) resumo.push(`${sim.includes('e') ? 'metas' : 'meta'} ${sim} ${sim.includes('e') ? 'cumpridas' : 'cumprida'}`)
    if (nao) resumo.push(`${nao.includes('e') ? 'metas' : 'meta'} ${nao} ${nao.includes('e') ? 'não cumpridas' : 'não cumprida'}`)
  }

  if (b.treino != null) {
    const t = typeof b.treino === 'string' ? TREINO[b.treino.toLowerCase()] : undefined
    if (!t) naoEntrou.push({ trecho: `treino ${texto(String(b.treino), 20)}`, motivo: 'não entendi' })
    else {
      novo.treino = t
      marcas.treino = form.treino && form.treino !== t ? { antes: NOME_TREINO[form.treino] } : {}
      resumo.push(`treino ${NOME_TREINO[t]}`)
    }
  }
  if (b.dieta != null) {
    const d = typeof b.dieta === 'string' ? DIETA[b.dieta.toLowerCase()] : undefined
    if (!d) naoEntrou.push({ trecho: `dieta ${texto(String(b.dieta), 20)}`, motivo: 'não entendi' })
    else {
      novo.dieta = d
      marcas.dieta = form.dieta && form.dieta !== d ? { antes: NOME_DIETA[form.dieta] } : {}
      resumo.push(`dieta ${NOME_DIETA[d]}`)
    }
  }

  if (b.agua_ml != null) {
    const ml = numero(b.agua_ml)
    if (ml === null || ml < 0 || ml > CONFIG.waterMaxMl) {
      naoEntrou.push({ trecho: `água de ${texto(String(b.agua_ml), 10)} ml`, motivo: `aceito até ${litros(CONFIG.waterMaxMl)} no dia` })
    } else {
      novo.agua = aguaDoTotal(ml)
      const antes = totalAgua(form.agua)
      marcas.agua = antes !== totalAgua(novo.agua) ? { antes: litros(antes) } : {}
      resumo.push(`água ${litros(totalAgua(novo.agua))}`)
    }
  }

  const lidos = lerGastos(b.gastos, apoio.itens)
  naoEntrou.push(...lidos.naoEntrou)
  let proximo = form.pendentes.reduce((m, p) => Math.max(m, p.id), 0) + 1
  let soma = 0
  let prontos = 0
  let pendentes = 0
  for (const g of lidos.gastos) {
    if (g.cents !== null && g.categoria) {
      novo.gastos.push({ category: g.categoria, amount_cents: g.cents, note: g.descricao || undefined, fala: true })
      soma += g.cents
      prontos++
    } else {
      novo.pendentes.push({ id: proximo++, descricao: g.descricao || 'Gasto', categoria: g.categoria, valor: g.cents === null ? '' : centavosParaCampo(g.cents) })
      pendentes++
    }
  }
  if (prontos) resumo.push(`${plural(prontos, 'gasto', 'gastos')} (${reais(soma)})`)
  if (pendentes) resumo.push(`${plural(pendentes, 'gasto', 'gastos')} a completar`)

  return { aplicou: resumo.length > 0, resumo: resumo.join(' · '), naoEntrou, dica, form: novo, marcas }
}

// ---------- Bolso: folha "Conferir gastos" (RN99 a RN105) ----------

export interface LinhaGasto { id: number; descricao: string; valor: string; categoria: string | null; aviso?: string }
export interface FalaBolso extends Retorno { linhas: LinhaGasto[] }

/** RN104: aviso (não bloqueio) quando o gasto falado parece um fixo automático do mês. Comparação feita no aparelho. */
function avisoDeDobro(g: GastoLido, apoio: { bolso: Bolso | null; expenses: Expense[]; hoje: string }): string | undefined {
  const mes = apoio.hoje.slice(0, 7)
  const fixos = apoio.expenses.filter((e) => ehFixo(e) && e.day.startsWith(mes))
  const dia = (d: string) => String(+d.slice(8))
  if (g.item?.lancamento === 'automatico') {
    const lancado = fixos.find((e) => e.id === idFixo(mes, g.item!.id))
    if (lancado) return `Parece o fixo ${g.item.nome}, já lançado dia ${dia(lancado.day)}.`
    const previsto = fixosDoMes(apoio.bolso, apoio.hoje).find((f) => f.item.id === g.item!.id)
    if (previsto) return `Parece o fixo ${g.item.nome}, que entra dia ${dia(previsto.dia)}.`
  }
  const igual = fixos.find((e) => e.category === g.categoria && e.amount_cents === g.cents)
  return igual ? `Parece o fixo ${igual.note ?? itemDoFixo(igual.id)}, já lançado dia ${dia(igual.day)}.` : undefined
}

/** A frase do Bolso só aceita gastos; cada um vira uma linha da folha, completa ou não (RN99, RN101). */
export function interpretarBolso(bruto: unknown, apoio: { bolso: Bolso | null; expenses: Expense[]; hoje: string }): FalaBolso {
  const b = ehObj(bruto) ? bruto : {}
  const { lista: naoEntrou, dica } = lerRessalvas(b)
  const lidos = lerGastos(b.gastos, itensDoUsuario(apoio.bolso))
  naoEntrou.push(...lidos.naoEntrou)
  const linhas = lidos.gastos.map((g, i): LinhaGasto => ({
    id: i + 1, descricao: g.descricao || 'Gasto', valor: g.cents === null ? '' : centavosParaCampo(g.cents), categoria: g.categoria, aviso: avisoDeDobro(g, apoio),
  }))
  return { aplicou: linhas.length > 0, resumo: '', naoEntrou, dica, linhas }
}

/** Erro da linha na folha, ou vazio quando ela pode ser lançada (RN101). */
export function erroDaLinha(l: Pick<LinhaGasto, 'valor' | 'categoria'>): string {
  if (!l.valor.trim()) return 'Falta o valor'
  const r = lerReais(l.valor)
  if (!r.ok) return r.erro
  return l.categoria ? '' : 'Escolha a categoria'
}
