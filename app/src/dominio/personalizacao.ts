// Personalização do usuário: nome, nomes das áreas, metas sugeridas, agenda e bolso (orçamento e metas). O app nasce genérico;
// os dados entram por um JSON importado em Ajustes e ficam só no aparelho (IndexedDB).
import { ehPronta, ehSlugProprio, lerAreasProprias, type AreaPropria } from './areas'
import { lerBolso, type Bolso } from './bolso'
import { diaDaSemana, ehDiaValido } from './datas'
import { AREAS, AREAS_PRONTAS, type AreaId, type AreaPronta } from './tipos'

export interface Bloco { inicio: string; fim?: string; titulo: string; area: AreaId }
export const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'] as const
export type DiaChave = (typeof DIAS_SEMANA)[number]
export interface Agenda {
  periodo: { inicio: string; fim: string } | null // sem período, a agenda vale em qualquer data
  semana: Partial<Record<DiaChave, Bloco[]>>
  especiais: Record<string, Bloco[]> // datas AAAA-MM-DD que trocam a semana padrão
}
export interface Sugestao { titulo: string; area: AreaId }
export interface Personalizacao {
  nome: string
  areas: Record<AreaPronta, string> // nomes atuais das 20 prontas (RN341)
  areas_proprias: AreaPropria[] // criadas na tela; apagada só marca (RN337 a RN343)
  metas_sugeridas: Sugestao[]
  agenda: Agenda
  bolso: Bolso | null // orçamento e metas (configuração versão 2); null quando nunca foi importado
}

const MAX = { nome: 40, areaNome: 30, titulo: 80, sugestoes: 12, blocosPorDia: 60, especiais: 400 }

export const agendaVaziaPadrao = (): Agenda => ({ periodo: null, semana: {}, especiais: {} })

export const SUGESTOES_PADRAO: Sugestao[] = [
  { titulo: 'Treinar hoje', area: 'treino' },
  { titulo: 'Comer dentro do plano', area: 'dieta' },
  { titulo: 'Dormir no horário', area: 'sono' },
  { titulo: 'Concluir a tarefa principal do trabalho', area: 'trabalho' },
  { titulo: 'Avançar no projeto pessoal', area: 'projeto' },
  { titulo: 'Estudar 1 módulo', area: 'estudo' },
]

export function personalizacaoPadrao(): Personalizacao {
  return {
    nome: '',
    areas: Object.fromEntries(AREAS_PRONTAS.map((s) => [s, AREAS[s].nome])) as Record<AreaPronta, string>,
    areas_proprias: [],
    metas_sugeridas: SUGESTOES_PADRAO.map((s) => ({ ...s })),
    agenda: agendaVaziaPadrao(),
    bolso: null,
  }
}

export const agendaEstaVazia = (a: Agenda) =>
  Object.values(a.semana).every((l) => !l?.length) && Object.keys(a.especiais).length === 0

/** Blocos do dia (ordenados) ou null se o dia está fora do período ou sem blocos. */
export function agendaDoDia(a: Agenda, dia: string): Bloco[] | null {
  if (a.periodo && (dia < a.periodo.inicio || dia > a.periodo.fim)) return null
  const blocos = a.especiais[dia] ?? a.semana[DIAS_SEMANA[diaDaSemana(dia)]]
  if (!blocos?.length) return null
  return [...blocos].sort((x, y) => x.inicio.localeCompare(y.inicio))
}

type Reg = Record<string, unknown>
const ehObj = (x: unknown): x is Reg => typeof x === 'object' && x !== null && !Array.isArray(x)
const texto = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= max
const hora = (x: unknown): x is string => typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x)

export type ResultadoPersonalizacao = { ok: true; config: Personalizacao } | { ok: false; erro: string }
const falha = (erro: string): ResultadoPersonalizacao => ({ ok: false, erro })

/**
 * Área conhecida na configuração: pronta ou própria. Lida do aparelho (backup, sincronização), vale qualquer `slug` de própria, mesmo
 * apagada ou ainda não definida, para a configuração inteira nunca ser recusada por isso (RN347). No arquivo importado (`estrito`),
 * só pronta ou própria não apagada do mesmo arquivo (RN349).
 */
type AreaValida = (x: unknown) => x is AreaId

function lerBlocos(lista: unknown, onde: string, areaValida: AreaValida): Bloco[] | string {
  if (!Array.isArray(lista)) return `${onde} precisa ser uma lista de blocos.`
  if (lista.length > MAX.blocosPorDia) return `${onde} tem blocos demais (máximo ${MAX.blocosPorDia}).`
  const saida: Bloco[] = []
  for (const [i, b] of lista.entries()) {
    const rotulo = `Bloco ${i + 1} de ${onde}`
    if (!ehObj(b)) return `${rotulo} é inválido.`
    if (!hora(b.inicio)) return `${rotulo}: "inicio" precisa ser uma hora HH:MM.`
    if (b.fim !== undefined && (!hora(b.fim) || b.fim <= b.inicio)) return `${rotulo}: "fim" precisa ser uma hora HH:MM depois do início.`
    if (!texto(b.titulo, MAX.titulo)) return `${rotulo}: "titulo" é obrigatório (até ${MAX.titulo} letras).`
    if (!areaValida(b.area)) return `${rotulo}: "area" desconhecida.`
    saida.push({ inicio: b.inicio, ...(b.fim ? { fim: b.fim } : {}), titulo: b.titulo.trim(), area: b.area })
  }
  return saida
}

function lerAgenda(bruto: unknown, areaValida: AreaValida): Agenda | string {
  if (!ehObj(bruto)) return '"agenda" precisa ser um objeto.'
  const agenda = agendaVaziaPadrao()
  if (bruto.periodo != null) {
    const p = bruto.periodo
    if (!ehObj(p) || !ehDiaValido(p.inicio) || !ehDiaValido(p.fim) || p.fim < p.inicio) return '"periodo" precisa de "inicio" e "fim" em AAAA-MM-DD, com o fim depois do início.'
    agenda.periodo = { inicio: p.inicio, fim: p.fim }
  }
  if (bruto.semana !== undefined) {
    if (!ehObj(bruto.semana)) return '"semana" precisa ser um objeto.'
    for (const [k, v] of Object.entries(bruto.semana)) {
      if (!(DIAS_SEMANA as readonly string[]).includes(k)) return `Dia da semana "${k}" desconhecido. Use ${DIAS_SEMANA.join(', ')}.`
      const r = lerBlocos(v, `"${k}"`, areaValida)
      if (typeof r === 'string') return r
      agenda.semana[k as DiaChave] = r
    }
  }
  if (bruto.especiais !== undefined) {
    if (!ehObj(bruto.especiais)) return '"especiais" precisa ser um objeto.'
    const chaves = Object.keys(bruto.especiais)
    if (chaves.length > MAX.especiais) return `"especiais" tem datas demais (máximo ${MAX.especiais}).`
    for (const k of chaves) {
      if (!ehDiaValido(k)) return `Data especial "${k}" inválida. Use AAAA-MM-DD.`
      const r = lerBlocos(bruto.especiais[k], k, areaValida)
      if (typeof r === 'string') return r
      agenda.especiais[k] = r
    }
  }
  return agenda
}

/** Valida o conteúdo da configuração (campos opcionais; o que faltar fica no padrão). `estrito`: arquivo importado em Ajustes (RN349). */
export function validarPersonalizacao(bruto: unknown, estrito = false): ResultadoPersonalizacao {
  if (!ehObj(bruto)) return falha('A configuração precisa ser um objeto JSON.')
  const config = personalizacaoPadrao()
  if (bruto.nome !== undefined) {
    if (typeof bruto.nome !== 'string' || bruto.nome.length > MAX.nome) return falha(`"nome" precisa ser um texto de até ${MAX.nome} letras.`)
    config.nome = bruto.nome.trim()
  }
  if (bruto.areas !== undefined) {
    if (!ehObj(bruto.areas)) return falha('"areas" precisa ser um objeto.')
    for (const [k, v] of Object.entries(bruto.areas)) {
      if (!ehPronta(k)) return falha(`Área "${k}" desconhecida. Use ${AREAS_PRONTAS.join(', ')}.`)
      if (!texto(v, MAX.areaNome)) return falha(`O nome da área "${k}" precisa ter de 1 a ${MAX.areaNome} letras.`)
      config.areas[k] = v.trim()
    }
  }
  if (bruto.areas_proprias !== undefined) {
    const p = lerAreasProprias(bruto.areas_proprias, Object.values(config.areas))
    if (typeof p === 'string') return falha(p)
    config.areas_proprias = p
  }
  const areaValida: AreaValida = estrito
    ? (x): x is AreaId => ehPronta(x) || config.areas_proprias.some((a) => a.slug === x && !a.apagada)
    : (x): x is AreaId => ehPronta(x) || ehSlugProprio(x)
  if (bruto.metas_sugeridas !== undefined) {
    const l = bruto.metas_sugeridas
    if (!Array.isArray(l) || l.length > MAX.sugestoes) return falha(`"metas_sugeridas" precisa ser uma lista de até ${MAX.sugestoes} itens.`)
    const sugestoes: Sugestao[] = []
    for (const [i, s] of l.entries()) {
      if (!ehObj(s) || !texto(s.titulo, MAX.titulo) || !areaValida(s.area)) {
        return falha(`A meta sugerida ${i + 1} precisa de "titulo" e de uma "area" conhecida.`)
      }
      sugestoes.push({ titulo: s.titulo.trim(), area: s.area })
    }
    config.metas_sugeridas = sugestoes
  }
  if (bruto.agenda !== undefined) {
    const a = lerAgenda(bruto.agenda, areaValida)
    if (typeof a === 'string') return falha(a)
    config.agenda = a
  }
  if (bruto.bolso != null) {
    const b = lerBolso(bruto.bolso)
    if (typeof b === 'string') return falha(b)
    config.bolso = b
  }
  return { ok: true, config }
}
