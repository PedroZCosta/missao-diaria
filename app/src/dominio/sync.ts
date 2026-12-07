// Regras puras da sincronização, sem rede nem banco: tabelas, pendência, relógio, conflito e conversão do conteúdo.
import { totalAgua, type EstadoAgua } from './agua'
import { registroValido } from './backup'
import { validarPersonalizacao } from './personalizacao'

/** Stores que sincronizam, registro inteiro. `xp_events` fica de fora: é derivado e cada aparelho recalcula o seu. */
export const TABELAS_SYNC = ['checkins', 'goals', 'weights', 'expenses', 'water_logs', 'rest_days', 'savings_deposits', 'fixed_removals'] as const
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
export const FORMATO = 4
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

/** O que sai do aparelho: o registro inteiro, menos o que é derivado (`xp_granted` é regravado por quem recebe). */
export function paraRemoto(tabela: TabelaRemota, registro: object): Conteudo {
  const copia = { ...(registro as Conteudo) }
  if (tabela === 'water_logs') delete copia.xp_granted
  return copia
}

/** Valida o que chegou com as regras do backup. Devolve o registro pronto para gravar, ou nulo se não serve. */
export function deRemoto(tabela: TabelaRemota, id: string, dados: unknown, alteradoEm: string): Conteudo | null {
  if (typeof dados !== 'object' || dados === null || Array.isArray(dados)) return null
  if (tabela === TABELA_CONFIG) {
    const r = validarPersonalizacao(dados)
    return r.ok && id === ID_CONFIG ? (r.config as unknown as Conteudo) : null
  }
  if (!registroValido(tabela, dados)) return null
  const r = { ...(dados as Conteudo) }
  if (idSync(tabela, r) !== id) return null
  if (typeof r.updated_at !== 'string' || Number.isNaN(Date.parse(r.updated_at))) r.updated_at = alteradoEm
  if (tabela === 'water_logs') {
    r.total_ml = totalAgua(r as unknown as EstadoAgua)
    r.xp_granted = false
  }
  return r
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

export type TipoErroSync = 'rede' | 'servidor' | 'app_antigo' | 'sem_espaco' | 'invalido'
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
/** Código colado com espaço, hífen ou quebra de linha: ficam só os dígitos (RN118). */
export const TAMANHO_CODIGO = 6
export const soDigitos = (bruto: string): string => bruto.replace(/\D/g, '').slice(0, TAMANHO_CODIGO)
