// Leitor de arquivos de calendário (.ics) para a importação da agenda (RN211 a RN223). Código próprio, sem biblioteca:
// entende só o que a agenda guarda (evento com hora, repetição semanal ou diária, datas excluídas) e deixa o resto de fora com o motivo.
// O conteúdo do arquivo é sempre tratado como texto.
import { MAX_AGENDA, MIN_DIA, ehDiaDaSerie, horaDe, mesmoEvento, primeiroDiaDaSerie, type CamposEvento } from './agenda'
import { CONFIG } from './config'
import { diaDaSemana, diasEntre, ehDiaValido, localDe, somarDias } from './datas'
import { areasDisponiveis, type ConfigAreas } from './areas'
import type { AgendaEvent, AreaId, ExcecaoEvento } from './tipos'

export const LIMITES_ICS = { arquivos: 20, bytes: 1_048_576, eventos: 500 }

export type MotivoFora =
  | 'sem identificador (UID)' | 'sem data de início' | 'dia inteiro' | 'repetição não suportada' | 'dura 24 horas ou mais' | 'fim antes do início'
  | 'cancelado' | 'ocorrência alterada' | 'repetido no arquivo'

/** Um `VEVENT` aceito: o que vira registro, menos a área (escolhida por arquivo) e o `id` (derivado do UID com `idDoUid`). */
export interface EventoIcs {
  uid: string
  campos: Omit<CamposEvento, 'area_slug'>
  exceptions: Record<string, ExcecaoEvento>
  /** O `DTSTART` veio com um `TZID` diferente do fuso do app: vale a hora escrita, e a prévia avisa (RN215). */
  outroFuso: boolean
}
export interface ForaIcs { titulo: string; motivo: MotivoFora }
export type ErroIcs = 'nao_calendario' | 'sem_eventos' | 'eventos_demais'
export type ResultadoIcs =
  | { ok: true; calendario: string | null; eventos: EventoIcs[]; fora: ForaIcs[] }
  | { ok: false; erro: ErroIcs }

// ---------- linhas ----------

/** Desfaz as linhas dobradas ainda em bytes (quebra seguida de espaço ou tabulação), para não partir um caractere acentuado no meio (RN212). */
function desdobrar(bytes: Uint8Array): Uint8Array {
  const saida = new Uint8Array(bytes.length)
  let n = 0
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    const depoisDoCr = b === 13 && bytes[i + 1] === 10 ? i + 2 : b === 10 ? i + 1 : -1
    if (depoisDoCr > 0 && (bytes[depoisDoCr] === 32 || bytes[depoisDoCr] === 9)) {
      i = depoisDoCr
      continue
    }
    saida[n++] = b
  }
  return saida.subarray(0, n)
}

interface Linha { nome: string; params: Record<string, string>; valor: string }

/** `NOME;PARAM=valor:conteúdo`. O valor começa depois do primeiro `:` fora de aspas; nomes não diferenciam maiúsculas (RN213). */
function lerLinha(linha: string): Linha | null {
  let aspas = false
  let corte = -1
  const partes: string[] = []
  let ini = 0
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i]
    if (c === '"') aspas = !aspas
    else if (!aspas && c === ';') {
      partes.push(linha.slice(ini, i))
      ini = i + 1
    } else if (!aspas && c === ':') {
      partes.push(linha.slice(ini, i))
      corte = i
      break
    }
  }
  if (corte < 0 || !partes[0]) return null
  const params: Record<string, string> = {}
  for (const p of partes.slice(1)) {
    const igual = p.indexOf('=')
    if (igual > 0) params[p.slice(0, igual).trim().toUpperCase()] = p.slice(igual + 1).trim().replace(/^"(.*)"$/, '$1')
  }
  return { nome: partes[0].trim().toUpperCase(), params, valor: linha.slice(corte + 1) }
}

const desescapar = (t: string): string => t.replace(/\\([\\;,nN])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
/** Corta sem deixar meio emoji no fim do texto. */
const cortar = (t: string, max: number): string => {
  if (t.length <= max) return t
  const c = t.charCodeAt(max - 1)
  return t.slice(0, c >= 0xd800 && c <= 0xdbff ? max - 1 : max)
}
const titulo = (bruto: string | undefined): string =>
  cortar(desescapar(bruto ?? '').replace(/\s+/g, ' ').trim(), MAX_AGENDA.titulo).trim() || 'Sem título'

// ---------- data e hora ----------

interface Momento { dia: string; minutos: number; soData: boolean }

/** Data e hora de relógio de parede (RN215): com `Z` converte para o fuso do app; com `TZID` ou sem nada, vale a hora escrita. Segundos são descartados. */
function lerMomento(valor: string, params: Record<string, string>): Momento | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/i.exec(valor.trim())
  if (!m) return null
  const dia = `${m[1]}-${m[2]}-${m[3]}`
  if (!ehDiaValido(dia)) return null
  if (m[4] === undefined || params.VALUE?.toUpperCase() === 'DATE') return { dia, minutos: 0, soData: true }
  const h = +m[4]
  const mi = +m[5]
  if (h > 23 || mi > 59) return null
  if (m[7]) {
    const local = localDe(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], h, mi)))
    return { dia: local.dia, minutos: local.minutos, soData: false }
  }
  return { dia, minutos: h * 60 + mi, soData: false }
}

/** `P[nW][nD][T[nH][nM][nS]]` em minutos; nulo se não está nesse formato. Negativa devolve um número negativo. */
function lerDuracao(valor: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(valor.trim())
  if (!m) return null
  const min = (+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * MIN_DIA + +(m[4] ?? 0) * 60 + +(m[5] ?? 0) + Math.floor(+(m[6] ?? 0) / 60)
  return m[1] === '-' ? -min : min
}

// ---------- repetição ----------

const DIA_ICS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }
const CHAVES_RRULE = ['FREQ', 'BYDAY', 'INTERVAL', 'UNTIL', 'COUNT', 'WKST']

/** `RRULE` nos limites da RN216. Devolve os dias da semana, o primeiro dia e o último, ou nulo quando a repetição não é suportada. */
function lerRegra(regra: string, inicio: Momento): { weekdays: number[]; day: string; until: string | null } | null {
  const r: Record<string, string> = {}
  for (const parte of regra.trim().split(';')) {
    if (!parte) continue
    const igual = parte.indexOf('=')
    if (igual < 1) return null
    const k = parte.slice(0, igual).trim().toUpperCase()
    if (!CHAVES_RRULE.includes(k) || k in r) return null
    r[k] = parte.slice(igual + 1).trim().toUpperCase()
  }
  if (r.FREQ !== 'WEEKLY' && r.FREQ !== 'DAILY') return null
  if (r.INTERVAL !== undefined && r.INTERVAL !== '1') return null
  let dias: number[]
  if (r.BYDAY !== undefined) {
    const lidos = r.BYDAY.split(',').map((d) => DIA_ICS[d.trim()])
    if (!lidos.length || lidos.some((d) => d === undefined)) return null
    dias = [...new Set(lidos)].sort((a, b) => a - b)
  } else dias = r.FREQ === 'DAILY' ? [0, 1, 2, 3, 4, 5, 6] : [diaDaSemana(inicio.dia)]
  const day = primeiroDiaDaSerie(inicio.dia, dias)
  let until: string | null = null
  if (r.UNTIL !== undefined) {
    const u = lerMomento(r.UNTIL, {})
    if (!u) return null
    // com hora, `UNTIL` é um instante: a ocorrência do dia só existe se começa até ele (RN217)
    until = u.soData || u.minutos >= inicio.minutos ? u.dia : somarDias(u.dia, -1)
  } else if (r.COUNT !== undefined) {
    if (!/^[1-9]\d{0,5}$/.test(r.COUNT)) return null
    // enésima ocorrência, contada antes das exclusões: semanas cheias de uma vez, e o resto dia a dia
    const resto = (+r.COUNT - 1) % dias.length
    until = somarDias(day, Math.floor((+r.COUNT - 1) / dias.length) * 7)
    for (let n = 0; n < resto;) {
      until = somarDias(until, 1)
      if (dias.includes(diaDaSemana(until))) n++
    }
  }
  if (until !== null && (!ehDiaValido(until) || until < day)) return null
  return { weekdays: dias, day, until }
}

// ---------- arquivo ----------

type Props = Map<string, Linha[]>

function lerVevento(props: Props, vistos: Set<string>): { evento: EventoIcs } | { fora: ForaIcs } {
  const um = (nome: string) => props.get(nome)?.[0]
  const nomeDoEvento = titulo(um('SUMMARY')?.valor)
  const fora = (motivo: MotivoFora) => ({ fora: { titulo: nomeDoEvento, motivo } })
  if (um('STATUS')?.valor.trim().toUpperCase() === 'CANCELLED') return fora('cancelado')
  if (props.has('RECURRENCE-ID')) return fora('ocorrência alterada')
  const uid = (um('UID')?.valor ?? '').trim()
  if (!uid) return fora('sem identificador (UID)')
  const dtstart = um('DTSTART')
  const inicio = dtstart ? lerMomento(dtstart.valor, dtstart.params) : null
  if (!dtstart || !inicio) return fora('sem data de início')
  if (inicio.soData) return fora('dia inteiro')

  let duracao = 0
  const dtend = um('DTEND')
  const duration = um('DURATION')
  if (dtend) {
    const fim = lerMomento(dtend.valor, dtend.params)
    if (!fim) return fora('fim antes do início')
    duracao = diasEntre(inicio.dia, fim.dia) * MIN_DIA + fim.minutos - inicio.minutos
  } else if (duration) duracao = lerDuracao(duration.valor) ?? 0
  if (duracao < 0) return fora('fim antes do início')
  if (duracao >= MIN_DIA) return fora('dura 24 horas ou mais')

  let weekdays: number[] = []
  let day = inicio.dia
  let until: string | null = null
  const exceptions: Record<string, ExcecaoEvento> = {}
  const rrule = um('RRULE')
  if (rrule) {
    // mais de uma regra, ou datas avulsas somadas à série, não cabem no modelo: nunca importa uma série pela metade
    if ((props.get('RRULE')?.length ?? 0) > 1 || props.has('RDATE')) return fora('repetição não suportada')
    const regra = lerRegra(rrule.valor, inicio)
    if (!regra) return fora('repetição não suportada')
    ;({ weekdays, day, until } = regra)
    for (const linha of props.get('EXDATE') ?? []) {
      for (const valor of linha.valor.split(',')) {
        const m = lerMomento(valor, linha.params)
        // data excluída que não é dia da série é descartada em silêncio (RN218)
        if (m && ehDiaDaSerie({ day, weekdays, until }, m.dia)) exceptions[m.dia] = { deleted: true }
      }
    }
    if (Object.keys(exceptions).length > MAX_AGENDA.excecoes) return fora('repetição não suportada')
  } else if (props.has('RDATE')) return fora('repetição não suportada')

  if (vistos.has(uid)) return fora('repetido no arquivo')
  vistos.add(uid)
  const nota = cortar(desescapar(um('DESCRIPTION')?.valor ?? '').trim(), MAX_AGENDA.nota).trim()
  const tz = dtstart.params.TZID
  return {
    evento: {
      uid,
      campos: { title: nomeDoEvento, day, start: horaDe(inicio.minutos), duration_min: duracao, note: nota || null, weekdays, until },
      exceptions,
      outroFuso: Boolean(tz) && tz !== CONFIG.timezone,
    },
  }
}

/**
 * Lê um arquivo `.ics` em bytes. Só contam as propriedades diretamente dentro de um `VEVENT` que esteja dentro de `VCALENDAR`:
 * o que há em `VTIMEZONE`, `VALARM` e nos outros componentes é ignorado (RN213). `vistos` junta os UID já aceitos em outros
 * arquivos da mesma importação. Nada é gravado aqui.
 */
export function lerIcs(bytes: Uint8Array, vistos: Set<string> = new Set()): ResultadoIcs {
  let limpo = desdobrar(bytes)
  if (limpo[0] === 0xef && limpo[1] === 0xbb && limpo[2] === 0xbf) limpo = limpo.subarray(3)
  const texto = new TextDecoder('utf-8').decode(limpo)
  const pilha: string[] = []
  let ehCalendario = false
  let calendario: string | null = null
  let atual: Props | null = null
  let total = 0
  const eventos: EventoIcs[] = []
  const fora: ForaIcs[] = []
  for (const bruta of texto.split(/\r?\n/)) {
    if (!bruta.trim()) continue
    const l = lerLinha(bruta)
    if (!l) continue
    if (l.nome === 'BEGIN') {
      const comp = l.valor.trim().toUpperCase()
      pilha.push(comp)
      if (comp === 'VCALENDAR' && pilha.length === 1) ehCalendario = true
      if (comp === 'VEVENT' && pilha.length === 2 && pilha[0] === 'VCALENDAR') {
        if (++total > LIMITES_ICS.eventos) return { ok: false, erro: 'eventos_demais' }
        atual = new Map()
      }
      continue
    }
    if (l.nome === 'END') {
      const comp = l.valor.trim().toUpperCase()
      if (comp === 'VEVENT' && atual && pilha.length === 2) {
        const r = lerVevento(atual, vistos)
        if ('evento' in r) eventos.push(r.evento)
        else fora.push(r.fora)
        atual = null
      }
      const i = pilha.lastIndexOf(comp)
      if (i >= 0) pilha.length = i
      continue
    }
    if (pilha.length === 1 && pilha[0] === 'VCALENDAR' && l.nome === 'X-WR-CALNAME' && calendario === null) {
      calendario = cortar(desescapar(l.valor).replace(/\s+/g, ' ').trim(), 60) || null
    }
    if (atual && pilha.length === 2 && pilha[1] === 'VEVENT') {
      const lista = atual.get(l.nome)
      if (lista) lista.push(l)
      else atual.set(l.nome, [l])
    }
  }
  if (!ehCalendario) return { ok: false, erro: 'nao_calendario' }
  if (total === 0) return { ok: false, erro: 'sem_eventos' }
  return { ok: true, calendario, eventos, fora }
}

/** `id` do evento importado: `ics:` e os 32 primeiros hexadecimais do SHA-256 do UID, igual em qualquer aparelho (RN219). */
export async function idDoUid(uid: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uid.trim()))
  return `ics:${[...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)}`
}

const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Raízes de um nome de área: o nome inteiro e, das palavras de 7 letras ou mais, a palavra sem as 2 últimas ("reuniao" vira "reuni"). */
const raizes = (nome: string) => [semAcento(nome), ...semAcento(nome).split(/\s+/).filter((p) => p.length >= 7).map((p) => p.slice(0, -2))]

/**
 * Área sugerida pelo nome do calendário ou do arquivo (RN220, RN336): procura, sem acentos, o nome atual e o `slug` de todas as áreas
 * disponíveis, prontas na ordem da tabela e depois as próprias; sem acerto, `projeto`.
 */
export function sugerirArea(nome: string, c: ConfigAreas): AreaId {
  const n = semAcento(nome)
  if (n.includes('comunit')) return 'comunidade'
  return areasDisponiveis(c).find((a) => n.includes(a.slug) || raizes(a.nome).some((r) => r && n.includes(r)))?.slug ?? 'projeto'
}

// ---------- reimportação (RN219) ----------

export type SituacaoIcs = 'novo' | 'igual' | 'atualizado' | 'mantido'

/** O que acontece com um evento do arquivo diante do registro que já existe com o mesmo `id`. */
export function situacaoDe(e: EventoIcs, area: AreaId, existente: AgendaEvent | undefined, substituirEditados: boolean): SituacaoIcs {
  if (!existente) return 'novo'
  if (mesmoEvento({ ...e.campos, area_slug: area, exceptions: e.exceptions }, existente)) return 'igual'
  return existente.ics_edited && !substituirEditados ? 'mantido' : 'atualizado'
}

/** Registro pronto para gravar a partir de um evento do arquivo (o `created_at` e a marca de principal de quem já existia ficam, RN240). */
export const registroDoIcs = (id: string, e: EventoIcs, area: AreaId, criadoEm: string): Omit<AgendaEvent, 'updated_at'> => ({
  id, ...e.campos, area_slug: area, exceptions: e.exceptions, featured: false, ics_uid: cortar(e.uid, MAX_AGENDA.uid), ics_edited: false, created_at: criadoEm,
})
