// Regras puras da sincronização, sem rede nem banco. Por enquanto só o formato local: tabelas, pendência e relógio.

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
