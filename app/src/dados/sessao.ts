// Guarda e renova a sessão do login. Ela mora em `meta` (chave `sync_sessao`), fora de `Dados`, do backup e de qualquer log.
import type { Banco } from './banco'
import { ErroHttp, SUPABASE, type ClienteSync, type SessaoRemota } from './sync-http'
import { lerJson, META_SYNC, type Sessao } from './sync-estado'

/** Renova quando faltar menos que isto para o token vencer. */
const FOLGA_MS = 60_000

const filas = new Map<string, Promise<unknown>>()
/**
 * Uma execução por vez com o mesmo nome: entre abas pelo `navigator.locks` (quando o navegador tem) e, dentro da aba, por fila.
 * É o que impede o refresh token de ser usado duas vezes, o que derrubaria a sessão.
 */
export function comTrava<T>(nome: string, fn: () => Promise<T>): Promise<T> {
  const travas = typeof navigator !== 'undefined' ? navigator.locks : undefined
  const rodar = () => (travas ? (travas.request(nome, fn) as Promise<T>) : fn())
  const anterior = filas.get(nome) ?? Promise.resolve()
  const proxima = anterior.then(rodar, rodar)
  filas.set(nome, proxima.catch(() => undefined))
  return proxima
}

export async function lerSessao(db: Banco): Promise<Sessao | null> {
  return lerJson<Sessao | null>((await db.get('meta', META_SYNC.sessao))?.value, null)
}

const gravar = (db: Banco, s: Sessao) => db.put('meta', { key: META_SYNC.sessao, value: JSON.stringify(s) })
const daRemota = (r: SessaoRemota, emailPadrao: string, agoraMs: number): Sessao => ({
  user_id: r.user_id, email: r.email || emailPadrao, access_token: r.access_token, refresh_token: r.refresh_token,
  expira_em: agoraMs + r.expira_em_seg * 1000,
})

/** Troca o código pela sessão e apaga o estado "esperando o código". */
export async function entrar(db: Banco, cliente: ClienteSync, email: string, codigo: string, agoraMs: number): Promise<Sessao> {
  const sessao: Sessao = { ...daRemota(await cliente.verificarCodigo(email, codigo), email, agoraMs), entrou_em: agoraMs }
  const tx = db.transaction('meta', 'readwrite')
  await tx.store.put({ key: META_SYNC.sessao, value: JSON.stringify(sessao) })
  await tx.store.delete(META_SYNC.login)
  await tx.store.delete(META_SYNC.nota)
  await tx.done
  return sessao
}

/** A sessão deixou de valer no servidor: ficam o e-mail e o usuário (para "Entrar de novo"), saem os tokens. */
export async function marcarExpirada(db: Banco): Promise<void> {
  const s = await lerSessao(db)
  if (s) await gravar(db, { user_id: s.user_id, email: s.email, access_token: '', refresh_token: '', expira_em: 0, expirada: true })
}

/**
 * Token para a próxima chamada, renovando antes se estiver perto de vencer (ou se `recusado` for o token que o servidor não aceitou).
 * Lança `ErroHttp('sessao')` sem sessão válida. Falha de rede na renovação não apaga nada: tenta de novo no próximo ciclo.
 */
export async function tokenValido(db: Banco, cliente: ClienteSync, agoraMs: number, recusado?: string): Promise<string> {
  const atual = await lerSessao(db)
  if (!atual || atual.expirada || !atual.refresh_token) throw new ErroHttp('sessao')
  if (atual.access_token !== recusado && atual.expira_em - agoraMs > FOLGA_MS) return atual.access_token
  return comTrava('missao-diaria-sessao', async () => {
    // outra aba ou outra chamada pode ter renovado enquanto esta esperava a trava
    const s = await lerSessao(db)
    if (!s || s.expirada || !s.refresh_token) throw new ErroHttp('sessao')
    if (s.access_token !== recusado && s.expira_em - agoraMs > FOLGA_MS) return s.access_token
    try {
      const nova = daRemota(await cliente.renovar(s.refresh_token), s.email, agoraMs)
      await gravar(db, { ...nova, user_id: s.user_id, entrou_em: s.entrou_em })
      return nova.access_token
    } catch (e) {
      if (e instanceof ErroHttp && e.tipo === 'sessao') await marcarExpirada(db)
      throw e
    }
  })
}

/** O código do e-mail foi digitado há pouco neste aparelho. Sessão antiga (ou de antes desta regra) não conta. */
export async function loginRecente(db: Banco, agoraMs: number): Promise<boolean> {
  const s = await lerSessao(db)
  return Boolean(s && !s.expirada && typeof s.entrou_em === 'number' && Math.abs(agoraMs - s.entrou_em) < SUPABASE.loginRecenteMs)
}

/**
 * Confirma que é o dono com um código novo, antes de uma ação sem volta no servidor: troca a sessão por uma recém-criada
 * (da mesma conta) e encerra a anterior. Código de outra conta é recusado como código incorreto.
 */
export async function reautenticar(db: Banco, cliente: ClienteSync, email: string, codigo: string, agoraMs: number): Promise<void> {
  const remota = await cliente.verificarCodigo(email, codigo)
  const antiga = await comTrava('missao-diaria-sessao', async () => {
    const atual = await lerSessao(db)
    if (!atual || atual.user_id !== remota.user_id) return null
    const tx = db.transaction('meta', 'readwrite')
    await tx.store.put({ key: META_SYNC.sessao, value: JSON.stringify({ ...daRemota(remota, atual.email, agoraMs), entrou_em: agoraMs } satisfies Sessao) })
    await tx.store.delete(META_SYNC.login)
    await tx.done
    return atual
  })
  if (!antiga) {
    await cliente.sair(remota.access_token).catch(() => undefined)
    throw new ErroHttp('codigo')
  }
  if (antiga.access_token) await cliente.sair(antiga.access_token).catch(() => undefined)
}

/**
 * Sair da conta: encerra a sessão no servidor se der e apaga a sessão local de qualquer jeito. Dados, vínculo e cursor ficam (RN160).
 * `revogada` falso quer dizer que o servidor não foi avisado (sem rede ou sem resposta): a sessão de lá vale até expirar ou ser encerrada pelo painel.
 */
export async function sair(db: Banco, cliente: ClienteSync, op: { online?: boolean; agoraMs?: number } = {}): Promise<{ revogada: boolean }> {
  const s = await lerSessao(db)
  let revogada = true
  if (s && !s.expirada && s.refresh_token) {
    revogada = false
    if (op.online ?? true) {
      try {
        await cliente.sair(await tokenValido(db, cliente, op.agoraMs ?? Date.now()))
        revogada = true
      } catch (e) {
        // sessão que o servidor já não aceita não tem o que revogar
        revogada = e instanceof ErroHttp && (e.tipo === 'sessao' || e.tipo === 'conta_apagada')
      }
    }
  }
  const tx = db.transaction('meta', 'readwrite')
  await tx.store.delete(META_SYNC.sessao)
  await tx.store.delete(META_SYNC.login)
  await tx.store.delete(META_SYNC.ultima)
  if (s && !revogada) await tx.store.put({ key: META_SYNC.nota, value: JSON.stringify('revogacao_pendente') })
  await tx.done
  return { revogada }
}
