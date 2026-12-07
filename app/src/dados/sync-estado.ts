// Estado da sincronização guardado no aparelho (store `meta`, chaves `sync_*`) e o resumo que as telas enxergam.
// Nada daqui entra em backup, e `importarTabelas` não toca nessas chaves. Os tokens da sessão nunca saem deste módulo para as telas.
import type { Banco } from './banco'
import type { Conteudo, TabelaRemota, TipoErroSync } from '../dominio/sync'

export const META_SYNC = {
  aparelho: 'sync_device_id',
  usuario: 'sync_user_id', // conta a que o aparelho está vinculado
  email: 'sync_email', // e-mail dessa conta, para os avisos
  cursor: 'sync_cursor',
  epoca: 'sync_epoca',
  relogio: 'sync_relogio',
  desvio: 'sync_desvio',
  ultima: 'sync_ultima',
  sessao: 'sync_sessao',
  aviso: 'sync_aviso_aceito',
  login: 'sync_login',
  substituidas: 'sync_substituidas',
  recusados: 'sync_recusados',
  novos: 'sync_conflitos_novos',
  faixa: 'sync_faixa_oculta',
  nota: 'sync_nota',
  invalidos: 'sync_invalidos',
} as const

/**
 * Sessão do login. `access_token` e `refresh_token` somem quando ela expira; o e-mail fica para "Entrar de novo".
 * `entrou_em` é quando o código foi digitado neste aparelho: ações sem volta no servidor pedem que seja recente.
 */
export interface Sessao { user_id: string; email: string; access_token: string; refresh_token: string; expira_em: number; expirada?: boolean; entrou_em?: number }

export interface LadoVersao { dados: Conteudo | null; alterado_em: string; aparelho: string }
/** Versão que perdeu um conflito, guardada só neste aparelho por 30 dias (RN143). `dados` nulo quer dizer "excluído". */
export interface VersaoSubstituida {
  chave: string
  tabela: TabelaRemota
  id: string
  dia: string | null
  em: string
  motivo: 'conflito' | 'restauracao'
  perdeu: LadoVersao
  ficou: LadoVersao
}
export interface Recusado { tabela: TabelaRemota; id: string; dia: string | null; motivo: string; em: string }
export interface UltimaSync { ok_em: string | null; erro: { tipo: TipoErroSync; em: string; desde: string } | null }
/** Recado que a seção mostra até a próxima entrada: conta apagada em outro aparelho, saída sem avisar o servidor, ou restauração feita em outro aparelho. */
export type NotaSync = 'conta_apagada' | 'revogacao_pendente' | { restaurada_em: string; perdidas: number }

export const DIAS_VERSOES = 30
/** Teto de "Versões substituídas": cada item guarda um registro inteiro, e a lista mora num valor só de `meta`. */
export const MAXIMO_VERSOES = 500
/** Ficam as versões dos últimos 30 dias, até o teto, as mais novas primeiro a sobreviver. */
export function podarVersoes(versoes: VersaoSubstituida[], agoraMs: number): VersaoSubstituida[] {
  const limite = new Date(agoraMs - DIAS_VERSOES * 86_400_000).toISOString()
  const validas = versoes.filter((v) => v.em >= limite)
  return validas.length > MAXIMO_VERSOES ? validas.slice(validas.length - MAXIMO_VERSOES) : validas
}

/** O que as telas sabem da sincronização. Nunca os tokens. */
export interface ResumoSync {
  conta: string | null // e-mail da sessão, inclusive expirada; nulo sem conta conectada
  expirada: boolean
  /** Quando o código foi digitado neste aparelho (ms), ou nulo em sessão antiga ou expirada. */
  entrouEm: number | null
  vinculada: boolean // a conta da sessão é a mesma a que o aparelho está vinculado
  contaAnterior: string | null // e-mail do vínculo, quando é de outra conta
  pendentes: number
  ultima: UltimaSync
  desvioMs: number
  avisoAceito: string | null
  login: { email: string; enviado_em: string } | null
  substituidas: VersaoSubstituida[]
  novosConflitos: number
  recusados: Recusado[]
  /** Registros que vieram do servidor fora das regras e foram descartados. */
  invalidos: number
  faixaOculta: string | null
  nota: NotaSync | null
}

export function lerJson<T>(texto: string | undefined, padrao: T): T {
  if (!texto) return padrao
  try {
    return JSON.parse(texto) as T
  } catch {
    return padrao
  }
}

export const RESUMO_VAZIO: ResumoSync = {
  conta: null, expirada: false, entrouEm: null, vinculada: false, contaAnterior: null, pendentes: 0, ultima: { ok_em: null, erro: null }, desvioMs: 0,
  avisoAceito: null, login: null, substituidas: [], novosConflitos: 0, recusados: [], invalidos: 0, faixaOculta: null, nota: null,
}

export async function lerResumoSync(db: Banco): Promise<ResumoSync> {
  const ler = async (chave: string) => (await db.get('meta', chave))?.value
  const [sessaoTxt, usuario, email, ultima, desvio, aviso, login, subs, recusados, novos, faixa, nota, invalidos] = await Promise.all([
    ler(META_SYNC.sessao), ler(META_SYNC.usuario), ler(META_SYNC.email), ler(META_SYNC.ultima), ler(META_SYNC.desvio), ler(META_SYNC.aviso),
    ler(META_SYNC.login), ler(META_SYNC.substituidas), ler(META_SYNC.recusados), ler(META_SYNC.novos), ler(META_SYNC.faixa), ler(META_SYNC.nota), ler(META_SYNC.invalidos),
  ])
  const sessao = lerJson<Sessao | null>(sessaoTxt, null)
  const vinculada = Boolean(sessao && usuario && sessao.user_id === usuario)
  return {
    conta: sessao?.email ?? null,
    expirada: Boolean(sessao?.expirada),
    entrouEm: sessao && !sessao.expirada && typeof sessao.entrou_em === 'number' ? sessao.entrou_em : null,
    vinculada,
    contaAnterior: usuario && !vinculada ? email ?? null : null,
    // sem conta, a fila guarda tudo o que existe no aparelho (formato local); só interessa às telas com conta
    pendentes: sessao ? await db.count('sync_pendentes') : 0,
    ultima: lerJson<UltimaSync>(ultima, { ok_em: null, erro: null }),
    desvioMs: Number(desvio ?? 0) || 0,
    avisoAceito: aviso ?? null,
    login: lerJson<ResumoSync['login']>(login, null),
    substituidas: lerJson<VersaoSubstituida[]>(subs, []),
    novosConflitos: Number(novos ?? 0) || 0,
    recusados: lerJson<Recusado[]>(recusados, []),
    invalidos: Number(invalidos ?? 0) || 0,
    faixaOculta: faixa ?? null,
    nota: lerJson<NotaSync | null>(nota, null),
  }
}
