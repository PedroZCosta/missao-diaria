// Regras puras da agenda editável: validação do registro, expansão de séries e exceções, edição, textos e posição na grade.
// Dia e hora são texto de relógio de parede (RN180): as contas usam `somarDias`, `diasEntre` e `diaDaSemana`, nunca `Date` no fuso do aparelho.
import { dataCompleta, dataLonga, diaDaSemana, diasEntre, ehDiaValido, mudarMes, nomeMes, segundaDaSemana, somarDias } from './datas'
import { ehAreaId } from './areas'
import type { AgendaEvent, AreaId, ExcecaoAlterada, ExcecaoEvento } from './tipos'

export const MAX_AGENDA = { titulo: 80, nota: 500, excecoes: 400, id: 100, uid: 255 }
export const MIN_DIA = 1440
/** A série chegou ao teto de exceções (RN197): o mesmo texto na tela e na conversa com a IA. */
export const ERRO_TETO_EXCECOES = 'Esta série já tem alterações avulsas demais. Edite ou apague todos.'
const TODOS_OS_DIAS = [0, 1, 2, 3, 4, 5, 6]
const DIAS_UTEIS = [1, 2, 3, 4, 5]

type Reg = Record<string, unknown>
const ehObj = (x: unknown): x is Reg => typeof x === 'object' && x !== null && !Array.isArray(x)
export const ehHora = (x: unknown): x is string => typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x)
const ehTitulo = (x: unknown): x is string => typeof x === 'string' && x.length >= 1 && x.length <= MAX_AGENDA.titulo && x.trim() === x
// qualquer área no formato da RN347: a que o aparelho ainda não conhece aparece como "Área não encontrada"
const ehArea = ehAreaId
const ehDuracao = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < MIN_DIA
const ehNota = (x: unknown): x is string | null => x === null || (typeof x === 'string' && x.length >= 1 && x.length <= MAX_AGENDA.nota)
const ehData = (x: unknown): x is string => typeof x === 'string' && !Number.isNaN(Date.parse(x))

export const minutosDe = (hora: string): number => +hora.slice(0, 2) * 60 + +hora.slice(3, 5)
export const horaDe = (min: number): string => {
  const m = ((min % MIN_DIA) + MIN_DIA) % MIN_DIA
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
/** Fim antes do início vale como "termina no dia seguinte"; igual ao início é evento pontual (RN181). */
export const duracaoEntre = (inicio: string, fim: string): number => (minutosDe(fim) - minutosDe(inicio) + MIN_DIA) % MIN_DIA
export const fimDe = (inicio: string, duracao: number): { hora: string; diaSeguinte: boolean } =>
  ({ hora: horaDe(minutosDe(inicio) + duracao), diaSeguinte: minutosDe(inicio) + duracao >= MIN_DIA })

// ---------- validação única (backup e recebimento da sincronização) ----------

/** Registro limpo: só os campos conhecidos. `updated_at` só vem quando o bruto trazia um texto (o backup recarimba, a sincronização usa a data do servidor). */
export type EventoLido = Omit<AgendaEvent, 'updated_at'> & { updated_at?: string }

function lerExcecao(x: unknown): ExcecaoEvento | null {
  if (!ehObj(x) || typeof x.deleted !== 'boolean') return null
  if (x.deleted) return { deleted: true }
  if (!ehDiaValido(x.day) || !ehHora(x.start) || !ehDuracao(x.duration_min) || !ehTitulo(x.title) || !ehArea(x.area_slug) || !ehNota(x.note)) return null
  return { deleted: false, day: x.day, start: x.start, duration_min: x.duration_min, title: x.title, area_slug: x.area_slug, note: x.note }
}

/** Valida um registro de `events` pelas regras da seção 6.1 da spec. Devolve o registro limpo ou nulo. */
export function lerEvento(bruto: unknown): EventoLido | null {
  if (!ehObj(bruto)) return null
  const r = bruto
  if (typeof r.id !== 'string' || r.id.length < 1 || r.id.length > MAX_AGENDA.id) return null
  if (!ehTitulo(r.title) || !ehArea(r.area_slug) || !ehDiaValido(r.day) || !ehHora(r.start) || !ehDuracao(r.duration_min) || !ehNota(r.note)) return null
  if (!Array.isArray(r.weekdays) || r.weekdays.length > 7) return null
  const dias = r.weekdays as unknown[]
  if (!dias.every((d, i) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6 && (i === 0 || (d as number) > (dias[i - 1] as number)))) return null
  if (r.until !== null && (!ehDiaValido(r.until) || r.until < r.day || dias.length === 0)) return null
  if (!ehObj(r.exceptions)) return null
  const chaves = Object.keys(r.exceptions)
  if (chaves.length > MAX_AGENDA.excecoes || (dias.length === 0 && chaves.length > 0)) return null
  const exceptions: Record<string, ExcecaoEvento> = {}
  for (const k of chaves) {
    const x = ehDiaValido(k) ? lerExcecao(r.exceptions[k]) : null
    if (!x) return null
    exceptions[k] = x
  }
  if (r.ics_uid !== null && (typeof r.ics_uid !== 'string' || r.ics_uid.length < 1 || r.ics_uid.length > MAX_AGENDA.uid)) return null
  if (typeof r.ics_edited !== 'boolean' || (r.ics_edited && r.ics_uid === null)) return null
  if (r.updated_at !== undefined && typeof r.updated_at !== 'string') return null
  // registro gravado antes da marca de principal não tem o campo e vale falso; presente, precisa ser lógico (RN239)
  if (r.featured !== undefined && typeof r.featured !== 'boolean') return null
  const criado = ehData(r.created_at) ? r.created_at : ehData(r.updated_at) ? r.updated_at : ''
  return {
    id: r.id, title: r.title, area_slug: r.area_slug, day: r.day, start: r.start, duration_min: r.duration_min, note: r.note,
    weekdays: dias as number[], until: r.until, exceptions, featured: r.featured === true, ics_uid: r.ics_uid, ics_edited: r.ics_edited, created_at: criado,
    ...(typeof r.updated_at === 'string' ? { updated_at: r.updated_at } : {}),
  }
}

// ---------- expansão de recorrência e exceções (seção 6.3) ----------

export interface Ocorrencia {
  evento_id: string
  /** Dia original da ocorrência (em evento sem repetição, o próprio `day`). */
  chave: string
  day: string
  start: string
  duration_min: number
  title: string
  area_slug: AreaId
  note: string | null
  repete: boolean
  alterada: boolean
  /** A marca é da série: toda ocorrência dela, alterada ou não, é principal se e só se o registro for (RN238). */
  principal: boolean
}

type EventoBase = Pick<AgendaEvent, 'id' | 'title' | 'area_slug' | 'day' | 'start' | 'duration_min' | 'note' | 'weekdays' | 'until' | 'exceptions'> & { featured?: boolean }

/** O dia `d` é um dia da série: dentro do período e num dia da semana marcado (RN189). */
export const ehDiaDaSerie = (e: Pick<AgendaEvent, 'day' | 'weekdays' | 'until'>, d: string): boolean =>
  d >= e.day && (e.until === null || d <= e.until) && e.weekdays.includes(diaDaSemana(d))

/** A ocorrência que a série daria no dia `d`, sem olhar as exceções. */
export const ocorrenciaBase = (e: EventoBase, d: string): Ocorrencia => ({
  evento_id: e.id, chave: d, day: d, start: e.start, duration_min: e.duration_min, title: e.title, area_slug: e.area_slug, note: e.note,
  repete: e.weekdays.length > 0, alterada: false, principal: e.featured === true,
})

/** Início e fim em minutos contados da meia-noite do dia `base`. */
export function posicao(o: Pick<Ocorrencia, 'day' | 'start' | 'duration_min'>, base: string): { ini: number; fim: number } {
  const ini = diasEntre(base, o.day) * MIN_DIA + minutosDe(o.start)
  return { ini, fim: ini + o.duration_min }
}
const cruza = (o: Pick<Ocorrencia, 'day' | 'start' | 'duration_min'>, de: string, limite: number): boolean => {
  const { ini, fim } = posicao(o, de)
  return o.duration_min > 0 ? ini < limite && fim > 0 : ini >= 0 && ini < limite
}

/**
 * Ocorrências que cruzam o intervalo de dias civis `de` a `ate` (inclusive), em ordem. Apagada não aparece; alterada aparece com os
 * dados da exceção, no dia da exceção; exceção órfã é ignorada (RN192). Não usa relógio.
 */
export function ocorrencias(eventos: readonly EventoBase[], de: string, ate: string): Ocorrencia[] {
  const limite = (diasEntre(de, ate) + 1) * MIN_DIA
  // quem começa na véspera pode cruzar a meia-noite: a lista de dias candidatos começa um dia antes
  const candidatos: { dia: string; semana: number }[] = []
  for (let d = somarDias(de, -1); d <= ate; d = somarDias(d, 1)) candidatos.push({ dia: d, semana: diaDaSemana(d) })
  const saida: Ocorrencia[] = []
  for (const e of eventos) {
    if (e.weekdays.length === 0) {
      const o = ocorrenciaBase(e, e.day)
      if (cruza(o, de, limite)) saida.push(o)
      continue
    }
    for (const c of candidatos) {
      if (c.dia < e.day || (e.until !== null && c.dia > e.until) || !e.weekdays.includes(c.semana) || c.dia in e.exceptions) continue
      const o = ocorrenciaBase(e, c.dia)
      if (cruza(o, de, limite)) saida.push(o)
    }
    for (const chave in e.exceptions) {
      const x = e.exceptions[chave]
      if (x.deleted || !ehDiaDaSerie(e, chave)) continue
      const o: Ocorrencia = {
        evento_id: e.id, chave, day: x.day, start: x.start, duration_min: x.duration_min, title: x.title, area_slug: x.area_slug, note: x.note, repete: true, alterada: true, principal: e.featured === true,
      }
      if (cruza(o, de, limite)) saida.push(o)
    }
  }
  const txt = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return saida.sort((a, b) => txt(a.day, b.day) || txt(a.start, b.start) || a.title.localeCompare(b.title) || txt(a.evento_id, b.evento_id) || txt(a.chave, b.chave))
}

/**
 * Ocorrências que se sobrepõem ao horário `alvo` (dia, início e duração), com as exceções aplicadas. Evento pontual conta 30 minutos,
 * como no "Agora" (B3). `ignorar` tira a própria ocorrência que está sendo movida ou editada. Só serve de aviso: nunca bloqueia.
 */
export function conflitosCom(
  eventos: readonly EventoBase[], alvo: Pick<Ocorrencia, 'day' | 'start' | 'duration_min'>, ignorar: Pick<Ocorrencia, 'evento_id' | 'chave'> | null = null,
): Ocorrencia[] {
  const faixa = (o: Pick<Ocorrencia, 'day' | 'start' | 'duration_min'>) => {
    const { ini } = posicao(o, alvo.day)
    return { ini, fim: ini + (o.duration_min || 30) }
  }
  const a = faixa(alvo)
  return ocorrencias(eventos, somarDias(alvo.day, -1), somarDias(alvo.day, 1)).filter((o) => {
    if (ignorar && o.evento_id === ignorar.evento_id && o.chave === ignorar.chave) return false
    const b = faixa(o)
    return b.ini < a.fim && a.ini < b.fim
  })
}

// ---------- criar e editar (RN184, RN185, RN190, RN194 a RN197) ----------

/** O que a folha de evento edita. */
export interface CamposEvento {
  title: string
  area_slug: AreaId
  day: string
  start: string
  duration_min: number
  note: string | null
  weekdays: number[]
  until: string | null
  /** Interruptor "Principal" da folha. Ausente: evento novo nasce sem a marca e a edição mantém a que o registro tinha (RN237, RN241). */
  featured?: boolean
}

/** Primeiro dia igual ou posterior a `day` que cai num dia da semana da série (RN190). */
export function primeiroDiaDaSerie(day: string, weekdays: readonly number[]): string {
  if (weekdays.length === 0) return day
  let d = day
  while (!weekdays.includes(diaDaSemana(d))) d = somarDias(d, 1)
  return d
}

export const normalizarNota = (nota: string | null): string | null => {
  const n = (nota ?? '').trim().slice(0, MAX_AGENDA.nota)
  return n === '' ? null : n
}

function camposLimpos(c: CamposEvento): CamposEvento {
  const weekdays = [...new Set(c.weekdays)].sort((a, b) => a - b)
  return {
    title: c.title.trim().slice(0, MAX_AGENDA.titulo).trim(), area_slug: c.area_slug, day: primeiroDiaDaSerie(c.day, weekdays), start: c.start,
    duration_min: c.duration_min, note: normalizarNota(c.note), weekdays, until: weekdays.length ? c.until : null,
  }
}

/** Por que a folha não pode salvar, ou nulo se pode. Texto vazio quer dizer "falta preencher" (o botão fica desabilitado, sem mensagem). */
export function erroDosCampos(c: CamposEvento): string | null {
  const l = camposLimpos(c)
  if (!ehTitulo(l.title) || !ehDiaValido(l.day) || !ehHora(l.start) || !ehDuracao(l.duration_min)) return ''
  if (l.until !== null && (!ehDiaValido(l.until) || l.until < l.day)) return 'A data final precisa ser igual ou depois do início.'
  return null
}

type SemCarimbo = Omit<AgendaEvent, 'updated_at'>

/** Registro de um evento criado no app (RN184). */
export const novoEvento = (id: string, campos: CamposEvento, agoraIso: string): SemCarimbo =>
  ({ id, ...camposLimpos(campos), exceptions: {}, featured: campos.featured === true, ics_uid: null, ics_edited: false, created_at: agoraIso })

/**
 * "Editar" e "Editar todos" (RN185, RN195): vale o que está na folha, com o mesmo `id` e `created_at`. As exceções do registro atual
 * continuam valendo, menos as que ficaram órfãs com a mudança; sem repetição, `until` e `exceptions` são zerados.
 */
export function editarEvento(atual: SemCarimbo, campos: CamposEvento): SemCarimbo {
  const c = camposLimpos(campos)
  const exceptions: Record<string, ExcecaoEvento> = {}
  if (c.weekdays.length) for (const k in atual.exceptions) if (ehDiaDaSerie(c, k)) exceptions[k] = atual.exceptions[k]
  return { id: atual.id, ...c, exceptions, featured: campos.featured ?? atual.featured === true, ics_uid: atual.ics_uid, ics_edited: atual.ics_uid !== null, created_at: atual.created_at }
}

export type ResultadoExcecao = { ok: true; evento: SemCarimbo | null } | { ok: false; erro: 'teto' }
const comExcecao = (e: SemCarimbo, exceptions: Record<string, ExcecaoEvento>): SemCarimbo => ({ ...e, exceptions, featured: e.featured === true, ics_edited: e.ics_uid !== null })

/** "Editar só este" (RN194): grava a exceção alterada na chave do dia original, ou a remove se ficou igual ao que a série daria. */
export function comOcorrenciaAlterada(e: SemCarimbo, chave: string, x: Omit<ExcecaoAlterada, 'deleted'>): ResultadoExcecao {
  const exceptions = { ...e.exceptions }
  const title = x.title.trim()
  const note = normalizarNota(x.note)
  const igual = x.day === chave && x.start === e.start && x.duration_min === e.duration_min && title === e.title && x.area_slug === e.area_slug && note === e.note
  if (igual) delete exceptions[chave]
  else {
    if (!(chave in exceptions) && Object.keys(exceptions).length >= MAX_AGENDA.excecoes) return { ok: false, erro: 'teto' }
    exceptions[chave] = { deleted: false, day: x.day, start: x.start, duration_min: x.duration_min, title, area_slug: x.area_slug, note }
  }
  return { ok: true, evento: comExcecao(e, exceptions) }
}

/** Existe ao menos uma ocorrência (normal ou alterada) na série. Série sem data final sempre tem. */
function sobraOcorrencia(e: SemCarimbo): boolean {
  if (e.until === null) return true
  // no máximo 400 dias podem estar apagados: o laço para no primeiro dia da série que não está
  for (let d = e.day; d <= e.until; d = somarDias(d, 1)) {
    if (e.weekdays.includes(diaDaSemana(d)) && e.exceptions[d]?.deleted !== true) return true
  }
  return false
}

/** "Apagar só este" (RN196): exceção apagada na chave. `evento` nulo quer dizer que não sobrou ocorrência e o registro inteiro sai. */
export function comOcorrenciaApagada(e: SemCarimbo, chave: string): ResultadoExcecao {
  if (!(chave in e.exceptions) && Object.keys(e.exceptions).length >= MAX_AGENDA.excecoes) return { ok: false, erro: 'teto' }
  const novo = comExcecao(e, { ...e.exceptions, [chave]: { deleted: true } })
  return { ok: true, evento: sobraOcorrencia(novo) ? novo : null }
}

/** Mesmo conteúdo para a reimportação (RN219): título, área, dia, início, duração, nota, repetição e exceções. A marca de principal fica de fora (RN240). */
export function mesmoEvento(a: CamposEvento & { exceptions: Record<string, ExcecaoEvento> }, b: CamposEvento & { exceptions: Record<string, ExcecaoEvento> }): boolean {
  const forma = (e: typeof a) => JSON.stringify([
    e.title, e.area_slug, e.day, e.start, e.duration_min, e.note, e.weekdays, e.until,
    Object.keys(e.exceptions).sort().map((k) => {
      const x = e.exceptions[k]
      return x.deleted ? [k] : [k, x.day, x.start, x.duration_min, x.title, x.area_slug, x.note]
    }),
  ])
  return forma(a) === forma(b)
}

// ---------- padrões da folha (RN183) ----------

/** Início sugerido: próxima hora cheia se o dia é hoje (no máximo 23:00), senão 09:00. */
export const inicioPadrao = (dia: string, hojeCivil: string, minutosAgora: number): string =>
  (dia === hojeCivil ? horaDe(Math.min(Math.floor(minutosAgora / 60) + 1, 23) * 60) : '09:00')

// ---------- textos ----------

export type TipoRepeticao = 'nao' | 'todo_dia' | 'uteis' | 'dias'
export const tipoRepeticao = (weekdays: readonly number[]): TipoRepeticao =>
  (weekdays.length === 0 ? 'nao' : weekdays.length === 7 ? 'todo_dia' : weekdays.join() === DIAS_UTEIS.join() ? 'uteis' : 'dias')
export const DIAS_DA_REPETICAO: Record<Exclude<TipoRepeticao, 'dias'>, number[]> = { nao: [], todo_dia: TODOS_OS_DIAS, uteis: DIAS_UTEIS }

/** Dias da semana na ordem da tela, segunda primeiro (RN178). */
export const ORDEM_SEMANA = [1, 2, 3, 4, 5, 6, 0]
export const NOME_DIA_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
const CURTO_DIA_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const lista = (itens: string[]) => (itens.length <= 1 ? itens.join('') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`)

/** "Repete seg, qua e sex até 02/03/2027"; texto vazio quando não repete (seção 7.5). */
export function textoRepeticao(weekdays: readonly number[], until: string | null): string {
  const tipo = tipoRepeticao(weekdays)
  if (tipo === 'nao') return ''
  const base = tipo === 'todo_dia' ? 'Repete todo dia' : tipo === 'uteis' ? 'Repete de segunda a sexta'
    : `Repete ${lista(ORDEM_SEMANA.filter((d) => weekdays.includes(d)).map((d) => CURTO_DIA_SEMANA[d]))}`
  return until ? `${base} até ${dataCompleta(until)}` : base
}

/** "20:00 a 21:45", "20:00" (pontual) ou "22:30 a 06:40 de terça" (cruza a meia-noite). */
export function textoHorario(o: Pick<Ocorrencia, 'day' | 'start' | 'duration_min'>): string {
  if (o.duration_min === 0) return o.start
  const fim = fimDe(o.start, o.duration_min)
  return `${o.start} a ${fim.hora}${fim.diaSeguinte ? ` de ${NOME_DIA_SEMANA[diaDaSemana(somarDias(o.day, 1))]}` : ''}`
}

/** Nome completo de um bloco para leitores de tela: título, dia, horário, área, "repete" e "principal" (RN234, RN243). */
export const nomeAcessivel = (o: Ocorrencia, nomeArea: string): string =>
  `${o.title}, ${dataLonga(o.day).toLowerCase()}, ${textoHorario(o)}, área ${nomeArea}${o.repete ? ', repete' : ''}${o.principal ? ', principal' : ''}`

/** "7 a 13 de dezembro de 2026"; com mês diferente, "28 de dezembro a 3 de janeiro de 2027" (RN202). */
export function textoDaSemana(segunda: string): string {
  const domingo = somarDias(segunda, 6)
  const fim = `${+domingo.slice(8, 10)} de ${nomeMes(domingo)} de ${domingo.slice(0, 4)}`
  return segunda.slice(0, 7) === domingo.slice(0, 7) ? `${+segunda.slice(8, 10)} a ${fim}` : `${+segunda.slice(8, 10)} de ${nomeMes(segunda)} a ${fim}`
}

// ---------- "Agora" e "Passou" (RN200, RN208) ----------

export interface OcorrenciaMarcada extends Ocorrencia {
  passou: boolean
  agora: boolean
  /** Minutos do início contados da meia-noite do dia base (negativo: começou na véspera). */
  ini: number
  fim: number
}

/**
 * Marca as ocorrências contra o relógio. `agoraMin` são os minutos de agora contados da meia-noite de `base`, ou nulo quando o dia
 * mostrado não é hoje. Evento pontual conta 30 minutos para "Agora" (B3).
 */
export function marcar(lista: readonly Ocorrencia[], base: string, agoraMin: number | null): OcorrenciaMarcada[] {
  return lista.map((o) => {
    const { ini, fim } = posicao(o, base)
    const passou = agoraMin !== null && (o.duration_min === 0 ? ini + 30 : fim) <= agoraMin
    return { ...o, ini, fim, passou, agora: agoraMin !== null && !passou && ini <= agoraMin }
  }).sort((a, b) => a.ini - b.ini)
}

/**
 * "Agenda de hoje" lendo dos eventos (RN208): ocorrências que cruzam a janela do dia lógico, de `hoje` na hora da virada até a mesma
 * hora do dia seguinte. `agoraMin` são os minutos de agora contados da meia-noite de `hoje` (de 4h a 28h).
 */
export function blocosDeHoje(eventos: readonly EventoBase[], hoje: string, agoraMin: number, virada: number): OcorrenciaMarcada[] {
  const de = virada * 60
  const ate = de + MIN_DIA
  return marcar(ocorrencias(eventos, hoje, somarDias(hoje, 1)), hoje, agoraMin)
    .filter((o) => (o.duration_min > 0 ? o.ini < ate && o.fim > de : o.ini >= de && o.ini < ate))
}

/**
 * Destaque "Principal de hoje" (RN253): as ocorrências principais da janela do dia lógico, até 3 linhas em ordem de início.
 * Com mais de 3, entram primeiro as que ainda não passaram, completando com as que passaram; `mais` é quantas ficaram de fora.
 */
export function principaisDeHoje(blocos: readonly OcorrenciaMarcada[], teto = 3): { linhas: OcorrenciaMarcada[]; mais: number } {
  const todas = blocos.filter((o) => o.principal)
  if (todas.length <= teto) return { linhas: todas, mais: 0 }
  const escolhidas = new Set([...todas.filter((o) => !o.passou), ...todas.filter((o) => o.passou)].slice(0, teto))
  return { linhas: todas.filter((o) => escolhidas.has(o)), mais: todas.length - teto }
}

// ---------- modo Mês: dias da grade e ocorrências principais (RN246 a RN248, RN252) ----------

/** "dezembro de 2026". */
export const textoDoMes = (dia: string): string => `${nomeMes(dia)} de ${+dia.slice(0, 4)}`

/** Dias mostrados na grade do mês de `dia`: da segunda da primeira semana ao domingo da última, de 4 a 6 semanas, sem linha de sobra. */
export function diasDaGradeDoMes(dia: string): string[] {
  const primeiro = `${dia.slice(0, 8)}01`
  const ultimo = somarDias(mudarMes(primeiro, 1), -1)
  const fim = somarDias(segundaDaSemana(ultimo), 6)
  const dias: string[] = []
  for (let d = segundaDaSemana(primeiro); d <= fim; d = somarDias(d, 1)) dias.push(d)
  return dias
}

/**
 * Ocorrências principais que **começam** em cada dia do intervalo, com as exceções aplicadas, em ordem de início e de título.
 * Quem cruza a meia-noite aparece só no dia em que começou; dia sem principal não entra no mapa.
 */
export function principaisPorDia(eventos: readonly EventoBase[], de: string, ate: string): Map<string, Ocorrencia[]> {
  const mapa = new Map<string, Ocorrencia[]>()
  for (const o of ocorrencias(eventos.filter((e) => e.featured === true), de, ate)) {
    if (o.day < de || o.day > ate) continue
    const lista = mapa.get(o.day)
    if (lista) lista.push(o)
    else mapa.set(o.day, [o])
  }
  return mapa
}

/** Nome acessível da célula do mês: "quarta, 9 de dezembro, 1 principal: Reunião às 19:00" ou "..., sem evento principal" (RN252). */
export function nomeDaCelula(dia: string, principais: readonly Ocorrencia[]): string {
  const data = dataLonga(dia).toLowerCase()
  if (principais.length === 0) return `${data}, sem evento principal`
  return `${data}, ${principais.length} ${principais.length === 1 ? 'principal' : 'principais'}: ${principais.map((o) => `${o.title} às ${o.start}`).join(', ')}`
}

// ---------- grade semanal: segmentos por dia e faixas de sobreposição (RN203, RN204, seção 6.5) ----------

export interface Segmento {
  oc: Ocorrencia
  /** Minutos dentro do dia da coluna (0 a 1440), já cortados na meia-noite. */
  ini: number
  fim: number
  faixa: number
  faixas: number
}
/** Altura mínima de desenho de um segmento: 25 minutos, que são 20 px na grade. */
export const MIN_DESENHO = 25

/** Pedaços das ocorrências que caem na coluna de `dia`, com a faixa de cada um para ficarem lado a lado sem se esconder. */
export function segmentosDoDia(lista: readonly Ocorrencia[], dia: string): Segmento[] {
  const segs: Segmento[] = []
  for (const oc of lista) {
    const p = posicao(oc, dia)
    const ini = Math.max(p.ini, 0)
    const fim = Math.min(p.fim, MIN_DIA)
    if (oc.duration_min > 0 ? fim > ini : p.ini >= 0 && p.ini < MIN_DIA) segs.push({ oc, ini, fim, faixa: 0, faixas: 1 })
  }
  // para o desenho, todo segmento ocupa pelo menos 25 minutos, sem passar do fim do dia
  const desenho = (s: Segmento) => {
    const ini = Math.min(s.ini, MIN_DIA - MIN_DESENHO)
    return { ini, fim: Math.max(s.fim, ini + MIN_DESENHO) }
  }
  segs.sort((a, b) => desenho(a).ini - desenho(b).ini || desenho(b).fim - desenho(a).fim)
  let grupo: Segmento[] = []
  let fimDoGrupo = -1
  let fimDasFaixas: number[] = []
  const fechar = () => {
    for (const s of grupo) s.faixas = fimDasFaixas.length
    grupo = []
    fimDasFaixas = []
  }
  for (const s of segs) {
    const d = desenho(s)
    if (grupo.length && d.ini >= fimDoGrupo) fechar()
    let faixa = fimDasFaixas.findIndex((f) => f <= d.ini)
    if (faixa < 0) faixa = fimDasFaixas.length
    fimDasFaixas[faixa] = d.fim
    s.faixa = faixa
    grupo.push(s)
    fimDoGrupo = Math.max(grupo.length === 1 ? d.fim : fimDoGrupo, d.fim)
  }
  fechar()
  return segs
}
