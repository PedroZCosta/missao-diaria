// Regras puras da sincronização, sem rede nem banco: tabelas, pendência, relógio, conflito e conversão do conteúdo.
import { lerEvento } from './agenda'
import { totalAgua, type EstadoAgua } from './agua'
import { registroValido } from './backup'
import { validarPersonalizacao } from './personalizacao'

/** Stores que sincronizam, registro inteiro. `xp_events` fica de fora: é derivado e cada aparelho recalcula o seu. */
export const TABELAS_SYNC = ['checkins', 'goals', 'weights', 'expenses', 'water_logs', 'rest_days', 'savings_deposits', 'fixed_removals', 'events'] as const
export type TabelaSync = (typeof TABELAS_SYNC)[number]

/** Tabela lógica da configuração pessoal (um documento só, guardado em `meta`). */
export const TABELA_CONFIG = 'config'
export const ID_CONFIG = 'configuracao'

/** Linha da store `sync_pendentes`: o que ainda não foi enviado. `excluido` marca a lápide de um registro apagado. */
export interface Pendente {
  tabela: TabelaSync | typeof TABELA_CONFIG
  id: string
  alterado_em: string // ISO em UTC com milissegundos, igual ao `updated_at` do registro
  excluido: boolean
}

/** Id de sincronização do registro: a chave local, menos em `fixed_removals`, que tem chave composta. */
export function idSync(tabela: TabelaSync, r: { id?: unknown; day?: unknown; mes?: unknown; item_id?: unknown }): string {
  if (tabela === 'fixed_removals') return `${r.mes}:${r.item_id}`
  return String(tabela === 'water_logs' || tabela === 'rest_days' ? r.day : r.id)
}

/**
 * Relógio híbrido do aparelho: o maior entre a hora do aparelho corrigida pelo desvio medido contra o servidor
 * e o último carimbo emitido ou visto mais 1 ms. Assim o carimbo nunca anda para trás, mesmo com o relógio atrasado.
 */
export function proximoCarimbo(agoraMs: number, desvioMs: number, ultimo: string | null): string {
  const anterior = ultimo ? Date.parse(ultimo) : NaN
  const base = agoraMs + (Number.isFinite(desvioMs) ? desvioMs : 0)
  return new Date(Number.isNaN(anterior) ? base : Math.max(base, anterior + 1)).toISOString()
}

/** Carimbo fixo de um dia: meia-noite para fixo gerado sozinho, meio-dia para registro antigo que não tinha data de alteração. */
export const carimboDoDia = (day: string, hora: '00' | '12'): string => `${day}T${hora}:00:00.000Z`

// ---------- conteúdo que viaja e regra de conflito ----------

/** Versão do conteúdo enviado, igual à do backup. Aparelho que recebe um formato maior para e pede atualização (RN159). */
// 6: até 6 metas por dia e áreas próprias na configuração (Adendo 1, RN350); o app antigo para em vez de descartar registro um a um
// 7: entradas extras, me devem e dados de extrato no bolso (Adendo 3); o app antigo apagaria esses campos ao regravar a configuração
export const FORMATO = 7
export type TabelaRemota = TabelaSync | typeof TABELA_CONFIG
export const TABELAS_REMOTAS: readonly string[] = [...TABELAS_SYNC, TABELA_CONFIG]
export type Conteudo = Record<string, unknown>

/** Item do lote de `sync_enviar`. Lápide vai com `dados` nulo. */
export interface Mudanca { tabela: TabelaRemota; id: string; dados: Conteudo | null; excluido: boolean; alterado_em: string; formato: number }
/** Linha devolvida por `sync_receber`. */
export interface RegistroRemoto extends Mudanca { device_id: string; seq: number }

/** Teto de futuro do servidor: carimbo além de agora mais 5 minutos vale como agora (RN148). */
export const TETO_FUTURO_MS = 5 * 60_000
export function carimboEfetivo(iso: string, agoraServidorMs: number): string {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) || ms > agoraServidorMs + TETO_FUTURO_MS ? new Date(agoraServidorMs).toISOString() : iso
}

/** Última alteração vence, com o aparelho como desempate. A mesma comparação que o servidor faz. */
export const vence = (a: { alterado_em: string; device_id: string }, b: { alterado_em: string; device_id: string }): boolean =>
  a.alterado_em > b.alterado_em || (a.alterado_em === b.alterado_em && a.device_id > b.device_id)

type Campo = (v: unknown) => boolean
const txt: Campo = (v) => typeof v === 'string'
const txtOuNulo: Campo = (v) => v === null || typeof v === 'string'
const numero: Campo = (v) => typeof v === 'number' && Number.isFinite(v)
const numOuNulo: Campo = (v) => v === null || numero(v)
const logico: Campo = (v) => typeof v === 'boolean'
const lista: Campo = (v) => Array.isArray(v)
const objeto: Campo = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
/**
 * Campos que cada tabela conhece, com o tipo de cada um. Só eles viajam e só eles são gravados ao receber:
 * campo desconhecido é ignorado, e campo conhecido com tipo errado invalida o registro (as regras do backup conferem os obrigatórios).
 */
const CAMPOS: Record<TabelaSync, Record<string, Campo>> = {
  checkins: { id: txt, day: txt, kind: txt, sleep_hours: numOuNulo, sleep_quality: numOuNulo, energy: numOuNulo, workout_status: txtOuNulo, diet_score: numOuNulo, created_at: txt, updated_at: txt },
  goals: { id: txt, day: txt, position: numero, title: txt, area_slug: txt, done: logico, updated_at: txt },
  weights: { id: txt, day: txt, weight_kg: numero, source: txt, measured_at: txt, updated_at: txt },
  expenses: { id: txt, day: txt, category: txt, amount_cents: numero, note: txtOuNulo, checkin_id: txtOuNulo, updated_at: txt },
  water_logs: { day: txt, bottle1: logico, bottle2: logico, half_cups: numero, total_ml: numero, xp_granted: logico, updated_at: txt },
  rest_days: { day: txt, updated_at: txt },
  savings_deposits: { id: txt, meta_id: txt, amount_cents: numero, day: txt, registered_day: txt, created_at: txt, updated_at: txt, from_savings: logico },
  fixed_removals: { mes: txt, item_id: txt, removed_at: txt, updated_at: txt },
  events: {
    id: txt, title: txt, area_slug: txt, day: txt, start: txt, duration_min: numero, note: txtOuNulo, weekdays: lista, until: txtOuNulo, exceptions: objeto,
    featured: logico, ics_uid: txtOuNulo, ics_edited: logico, created_at: txt, updated_at: txt,
  },
}

/** Tira o caractere nulo dos textos: o servidor (jsonb) recusaria o lote inteiro por causa dele, e o item nunca sairia da fila. */
function semNulo(x: unknown): unknown {
  if (typeof x === 'string') return x.includes('\u0000') ? x.replaceAll('\u0000', '') : x
  if (Array.isArray(x)) return x.map(semNulo)
  if (typeof x !== 'object' || x === null) return x
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, semNulo(v)]))
}

/** O que sai do aparelho: os campos conhecidos do registro, menos o que é derivado (`xp_granted` é regravado por quem recebe). */
export function paraRemoto(tabela: TabelaRemota, registro: object): Conteudo {
  const r = registro as Conteudo
  if (tabela === TABELA_CONFIG) return semNulo(r) as Conteudo
  const copia: Conteudo = {}
  for (const campo of Object.keys(CAMPOS[tabela])) if (r[campo] !== undefined) copia[campo] = semNulo(r[campo])
  if (tabela === 'water_logs') delete copia.xp_granted
  return copia
}

/**
 * Valida o que chegou com as regras do backup e o tipo de cada campo conhecido. Devolve o registro pronto para gravar,
 * só com os campos conhecidos, ou nulo se não serve (quem chama descarta e conta, sem derrubar o lote).
 */
export function deRemoto(tabela: TabelaRemota, id: string, dados: unknown, alteradoEm: string): Conteudo | null {
  if (typeof dados !== 'object' || dados === null || Array.isArray(dados)) return null
  if (tabela === TABELA_CONFIG) {
    const r = validarPersonalizacao(dados)
    return r.ok && id === ID_CONFIG ? (r.config as unknown as Conteudo) : null
  }
  if (tabela === 'events') {
    // evento: a validação e a limpeza (inclusive dentro das exceções) são as de `lerEvento`
    const e = lerEvento(dados)
    if (!e || e.id !== id) return null
    const updated_at = typeof e.updated_at === 'string' && !Number.isNaN(Date.parse(e.updated_at)) ? e.updated_at : alteradoEm
    return { ...e, updated_at, created_at: e.created_at || updated_at }
  }
  if (!registroValido(tabela, dados)) return null
  const r: Conteudo = {}
  for (const [campo, serve] of Object.entries(CAMPOS[tabela])) {
    const v = (dados as Conteudo)[campo]
    if (v === undefined) continue
    if (!serve(v)) return null
    r[campo] = v
  }
  if (idSync(tabela, r) !== id) return null
  if (typeof r.updated_at !== 'string' || Number.isNaN(Date.parse(r.updated_at))) r.updated_at = alteradoEm
  if (tabela === 'water_logs') {
    r.total_ml = totalAgua(r as unknown as EstadoAgua)
    r.xp_granted = false
  }
  return r
}

// ---------- respostas do servidor: nada é usado sem conferir a forma ----------

const ehObj = (x: unknown): x is Conteudo => typeof x === 'object' && x !== null && !Array.isArray(x)
/** Carimbo como o servidor devolve: UTC, com milissegundos e `Z`. As comparações de texto dependem deste formato. */
const CARIMBO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const carimbo = (x: unknown): x is string => typeof x === 'string' && CARIMBO.test(x) && !Number.isNaN(Date.parse(x))
const hora = (x: unknown): x is string => typeof x === 'string' && !Number.isNaN(Date.parse(x))
const inteiro = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0
const epocaValida = (x: unknown): x is number | null => x === null || inteiro(x)

export interface RespostaReceber { agora: string; epoca: number | null; epoca_em: string | null; cursor: number; tem_mais: boolean; registros: RegistroRemoto[] }
export interface ResultadoItem { tabela: string | null; id: string | null; estado: 'aplicado' | 'ignorado' | 'recusado'; motivo?: string }
export interface RespostaEnviar { agora: string; epoca: number | null; epoca_em: string | null; epoca_divergente: boolean; resultados: ResultadoItem[] }
export interface RespostaSubstituir { agora: string; epoca: number; epoca_em: string | null; carimbo: string }

/**
 * Confere a resposta de `sync_receber`. Envelope fora do contrato devolve nulo (o ciclo para sem gravar nada).
 * Item sem a forma mínima é descartado e contado. Tabela e formato desconhecidos passam: é o ciclo que decide se o app está antigo.
 */
export function lerRespostaReceber(bruto: unknown, cursorPedido: number): { resposta: RespostaReceber; descartados: number } | null {
  if (!ehObj(bruto) || !hora(bruto.agora) || !epocaValida(bruto.epoca) || !(bruto.epoca_em == null || carimbo(bruto.epoca_em))) return null
  if (!inteiro(bruto.cursor) || bruto.cursor < cursorPedido || typeof bruto.tem_mais !== 'boolean' || !Array.isArray(bruto.registros) || bruto.registros.length > 500) return null
  // "tem mais" sem avançar o cursor faria o aparelho pedir a mesma página para sempre
  if (bruto.tem_mais && bruto.cursor === cursorPedido) return null
  const registros: RegistroRemoto[] = []
  for (const x of bruto.registros as unknown[]) {
    if (!ehObj(x) || typeof x.tabela !== 'string' || typeof x.id !== 'string' || x.id.length < 1 || x.id.length > 100 || typeof x.excluido !== 'boolean'
      || !carimbo(x.alterado_em) || typeof x.device_id !== 'string' || x.device_id.length > 64 || !inteiro(x.formato) || x.formato < 1) continue
    registros.push({
      tabela: x.tabela as TabelaRemota, id: x.id, dados: ehObj(x.dados) ? x.dados : null, excluido: x.excluido, alterado_em: x.alterado_em,
      device_id: x.device_id, formato: x.formato, seq: inteiro(x.seq) ? x.seq : 0,
    })
  }
  return {
    resposta: { agora: bruto.agora, epoca: bruto.epoca, epoca_em: bruto.epoca_em ?? null, cursor: bruto.cursor, tem_mais: bruto.tem_mais, registros },
    descartados: bruto.registros.length - registros.length,
  }
}

/** Confere a resposta de `sync_enviar`: um resultado por item enviado, na mesma ordem (ou nenhum, se a época divergiu). */
export function lerRespostaEnviar(bruto: unknown, enviados: number): RespostaEnviar | null {
  if (!ehObj(bruto) || !hora(bruto.agora) || !epocaValida(bruto.epoca) || typeof bruto.epoca_divergente !== 'boolean' || !Array.isArray(bruto.resultados)) return null
  if (!bruto.epoca_divergente && bruto.resultados.length !== enviados) return null
  const resultados: ResultadoItem[] = []
  for (const x of bruto.resultados as unknown[]) {
    if (!ehObj(x) || (x.estado !== 'aplicado' && x.estado !== 'ignorado' && x.estado !== 'recusado')) return null
    resultados.push({
      tabela: typeof x.tabela === 'string' ? x.tabela : null, id: typeof x.id === 'string' ? x.id : null, estado: x.estado,
      ...(typeof x.motivo === 'string' ? { motivo: x.motivo.slice(0, 40) } : {}),
    })
  }
  return { agora: bruto.agora, epoca: bruto.epoca, epoca_em: carimbo(bruto.epoca_em) ? bruto.epoca_em : null, epoca_divergente: bruto.epoca_divergente, resultados }
}

export function lerRespostaSubstituir(bruto: unknown): RespostaSubstituir | null {
  if (!ehObj(bruto) || !hora(bruto.agora) || !inteiro(bruto.epoca) || !carimbo(bruto.carimbo)) return null
  return { agora: bruto.agora, epoca: bruto.epoca, epoca_em: carimbo(bruto.epoca_em) ? bruto.epoca_em : null, carimbo: bruto.carimbo }
}

function canonico(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonico)
  if (typeof x !== 'object' || x === null) return x
  const o = x as Conteudo
  return Object.fromEntries(Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => [k, canonico(o[k])]))
}
/** Mesmo conteúdo, sem olhar a data de alteração nem o que é derivado. A ordem das chaves não importa (o servidor guarda em jsonb). */
export function mesmoConteudo(a: object, b: object): boolean {
  const limpo = (o: object) => {
    const c = { ...(o as Conteudo) }
    delete c.updated_at
    delete c.xp_granted
    delete c.total_ml
    return JSON.stringify(canonico(c))
  }
  return limpo(a) === limpo(b)
}

/** Água mudada nos dois aparelhos sem se verem: garrafa marcada em qualquer um fica marcada e vale o maior número de copos (RN145). */
export const juntarAgua = (a: EstadoAgua, b: EstadoAgua): EstadoAgua =>
  ({ bottle1: a.bottle1 || b.bottle1, bottle2: a.bottle2 || b.bottle2, half_cups: Math.max(a.half_cups, b.half_cups) })

/** Chave local de um id de sincronização (só `fixed_removals` tem chave composta: mês com 7 letras, dois pontos, item). */
export const chaveLocal = (tabela: TabelaSync, id: string): string | [string, string] =>
  (tabela === 'fixed_removals' ? [id.slice(0, 7), id.slice(8)] : id)

// ---------- nome do aparelho e indicador ----------

/** Nome curto do aparelho, definido sozinho pela plataforma (decisão D11). */
export function plataformaDe(userAgent: string): string {
  if (/iPhone|iPod/.test(userAgent)) return 'iPhone'
  if (/iPad/.test(userAgent)) return 'iPad'
  if (/Android/.test(userAgent)) return 'Android'
  if (/Macintosh|Mac OS X/.test(userAgent)) return 'Mac'
  if (/Windows/.test(userAgent)) return 'Windows'
  if (/Linux/.test(userAgent)) return 'Linux'
  return 'Aparelho'
}
/** O identificador do aparelho começa pelo nome dele (`Mac-<uuid>`), para os avisos dizerem de onde veio cada versão. */
export const nomeDoAparelho = (deviceId: string): string => /^[A-Za-z]+(?=-)/.exec(deviceId)?.[0] ?? 'outro aparelho'

export type TipoErroSync = 'rede' | 'servidor' | 'app_antigo' | 'sem_espaco' | 'invalido' | 'nao_liberada' | 'cota'
export type EstadoIndicador = 'sessao' | 'erro' | 'sem_rede' | 'enviando' | 'ok'
/** Estado mostrado, na ordem de precedência da RN153: sessão expirada, erro, sem rede, enviando, sincronizado. */
export function estadoDoIndicador(s: { expirada: boolean; erro: TipoErroSync | null; online: boolean; ocupado: boolean }): EstadoIndicador {
  if (s.expirada) return 'sessao'
  if (s.erro && s.erro !== 'rede') return 'erro'
  if (!s.online || s.erro === 'rede') return 'sem_rede'
  return s.ocupado ? 'enviando' : 'ok'
}

/** E-mail do login: sem espaços nas pontas e em minúsculas. Devolve nulo se não serve (RN116). */
export function normalizarEmail(bruto: string): string | null {
  const e = bruto.trim().toLowerCase()
  return e.length > 0 && e.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(e) ? e : null
}
