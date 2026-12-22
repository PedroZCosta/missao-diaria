// Motor da sincronização: o ciclo (receber, enviar, receber de novo) e a primeira sincronização.
// Nunca bloqueia uma gravação: lê e escreve o IndexedDB em transações próprias, depois que a tela já confirmou.
import type { Banco } from './banco'
import {
  aplicarRemotos, aplicarRestauracao, confirmarEnviados, desconectarConta, descartarAnterioresA, gravarEpoca, lerEstadoSync, lerPendentes, lerTudoLocal,
  montarRestauracao, reenfileirarRecusados, registrarHoraDoServidor, registrarResultado, vincular, type ModoPrimeira,
} from './banco-sync'
import { lerSessao, loginRecente, sair, tokenValido } from './sessao'
import { ErroHttp, type ClienteSync } from './sync-http'
import type { Personalizacao } from '../dominio/personalizacao'
import {
  FORMATO, ID_CONFIG, lerRespostaEnviar, lerRespostaReceber, lerRespostaSubstituir, mesmoConteudo, TABELA_CONFIG, TABELAS_REMOTAS, TABELAS_SYNC,
  type Conteudo, type Mudanca, type RegistroRemoto, type RespostaEnviar, type RespostaReceber, type RespostaSubstituir, type TabelaSync, type TipoErroSync,
} from '../dominio/sync'
import type { TabelasApp } from '../dominio/tipos'

const LOTE = 500
/** Limite de `sync_substituir_tudo` por chamada. */
const MAXIMO_SUBSTITUIR = 20_000

export interface Progresso { fase: 'recebendo' | 'enviando'; feitos: number; total: number | null }
export interface Deps {
  cliente: ClienteSync
  hoje: () => string
  agora?: () => number
  /** O aparelho diz que tem rede. Falha de rede com isto verdadeiro vira "o servidor não respondeu". */
  online?: () => boolean
  aoProgresso?: (p: Progresso | null) => void
}

export type EstadoCiclo = 'ok' | 'offline' | 'sem_conta' | 'sessao_expirada' | 'erro' | 'app_antigo' | 'aguardando_primeira' | 'conta_apagada'
export interface ResultadoSync {
  estado: EstadoCiclo; erro: TipoErroSync | null; recebidos: number; enviados: number; conflitos: number; mudouLocal: boolean; dias: string[]
  /** Registros que vieram do servidor fora das regras e foram descartados, sem parar o ciclo. */
  invalidos: number
  /** A conta foi restaurada de um backup em outro aparelho e alterações daqui não entraram (RN166). */
  restauracao: { em: string; perdidas: number } | null
}

/** Resposta fora do contrato: nada dela é usado. */
const foraDoContrato = () => new ErroHttp('invalido', 200, 'resposta_invalida')

class AppAntigo extends Error {}
class ContaApagada extends Error {}

/** Chama uma função SQL com o token da sessão. Token recusado: renova e repete uma vez. */
async function rpc<T>(db: Banco, deps: Deps, nome: string, corpo: Record<string, unknown>): Promise<T> {
  const agora = deps.agora ?? Date.now
  const token = await tokenValido(db, deps.cliente, agora())
  try {
    return await deps.cliente.rpc<T>(nome, corpo, token)
  } catch (e) {
    if (!(e instanceof ErroHttp) || e.tipo !== 'sessao') throw e
    const novo = await tokenValido(db, deps.cliente, agora(), token)
    try {
      return await deps.cliente.rpc<T>(nome, corpo, novo)
    } catch (e2) {
      // a renovação deu certo e a função ainda recusa: não é a sessão do aparelho, é o servidor
      throw e2 instanceof ErroHttp && e2.tipo === 'sessao' ? new ErroHttp('servidor', e2.status, e2.codigo) : e2
    }
  }
}

const emCurso = new WeakMap<Banco, Promise<ResultadoSync>>()

/**
 * Um ciclo completo. Chamadas repetidas enquanto um ciclo corre recebem o mesmo resultado (clique duplo, vários gatilhos),
 * e outra aba com o ciclo em andamento faz esta desistir, sem erro: reenviar nunca duplica nada (RN140).
 */
export function sincronizar(db: Banco, deps: Deps): Promise<ResultadoSync> {
  const atual = emCurso.get(db)
  if (atual) return atual
  const travas = typeof navigator !== 'undefined' ? navigator.locks : undefined
  const rodar = travas
    ? (travas.request('missao-diaria-sync', { ifAvailable: true }, (trava) => (trava ? ciclo(db, deps) : Promise.resolve(vazio('ok')))) as Promise<ResultadoSync>)
    : ciclo(db, deps)
  const p = rodar.finally(() => emCurso.delete(db))
  emCurso.set(db, p)
  return p
}

const vazio = (estado: EstadoCiclo, erro: TipoErroSync | null = null): ResultadoSync =>
  ({ estado, erro, recebidos: 0, enviados: 0, conflitos: 0, mudouLocal: false, dias: [], invalidos: 0, restauracao: null })

/**
 * Roda uma operação que troca a conta inteira (restaurar, apagar) sem nenhum ciclo no meio: espera o ciclo em curso,
 * segura a mesma trava entre abas e, enquanto roda, quem pedir um ciclo recebe o fim desta operação.
 */
async function semCiclo<T>(db: Banco, fn: () => Promise<T>): Promise<T> {
  for (let p = emCurso.get(db); p; p = emCurso.get(db)) await p.catch(() => undefined)
  let saida!: T
  const rodar = async () => {
    saida = await fn()
    return vazio('ok')
  }
  const travas = typeof navigator !== 'undefined' ? navigator.locks : undefined
  const p = (travas ? (travas.request('missao-diaria-sync', rodar) as Promise<ResultadoSync>) : rodar()).finally(() => emCurso.delete(db))
  emCurso.set(db, p)
  await p
  return saida
}

async function ciclo(db: Banco, deps: Deps): Promise<ResultadoSync> {
  const agora = deps.agora ?? Date.now
  const res = vazio('ok')
  // sem conta conectada, nenhuma chamada sai do aparelho (RN110)
  const sessao = await lerSessao(db)
  if (!sessao) return vazio('sem_conta')
  if (sessao.expirada) return vazio('sessao_expirada')
  const est = await lerEstadoSync(db)
  if (est.usuario !== sessao.user_id) return vazio('aguardando_primeira')
  const dias = new Set<string>()

  const receber = async () => {
    let feitos = 0
    let perdidos = 0
    for (;;) {
      const lida = lerRespostaReceber(await rpc<unknown>(db, deps, 'sync_receber', { p_cursor: est.cursor, p_limite: LOTE }), est.cursor)
      if (!lida) throw foraDoContrato()
      const r: RespostaReceber = lida.resposta
      const servidorMs = Date.parse(r.agora)
      await registrarHoraDoServidor(db, servidorMs, agora())
      if (r.epoca === null && est.epoca !== null) throw new ContaApagada()
      if (r.registros.some((x) => x.formato > FORMATO || !TABELAS_REMOTAS.includes(x.tabela))) throw new AppAntigo()
      const a = await aplicarRemotos(db, r.registros, { cursor: r.cursor, agoraServidorMs: servidorMs, hoje: deps.hoje(), fim: !r.tem_mais, descartados: lida.descartados })
      est.cursor = r.cursor
      res.recebidos += r.registros.length
      res.conflitos += a.conflitos
      res.invalidos += a.invalidos
      perdidos += a.perdidos
      if (a.aplicados || a.conflitos) res.mudouLocal = true
      a.dias.forEach((d) => dias.add(d))
      feitos += r.registros.length
      if (r.tem_mais) deps.aoProgresso?.({ fase: 'recebendo', feitos, total: null })
      else {
        if (r.epoca !== null && r.epoca !== est.epoca) {
          // época nova num aparelho que já tinha uma: a conta foi substituída inteira em outro aparelho (RN166)
          if (est.epoca !== null && r.epoca_em) {
            const descartadas = await descartarAnterioresA(db, r.epoca_em, new Date(servidorMs).toISOString(), perdidos)
            if (descartadas > 0) res.mudouLocal = true
            if (descartadas + perdidos > 0) res.restauracao = { em: r.epoca_em, perdidas: descartadas + perdidos }
          }
          await gravarEpoca(db, r.epoca)
          est.epoca = r.epoca
        }
        return
      }
    }
  }

  try {
    await receber()
    // recusado por tabela que o servidor não conhecia tenta de novo a cada ciclo: a migração pode ter sido aplicada
    await reenfileirarRecusados(db)
    let total: number | null = null
    let semAvanco = 0
    let divergencias = 0
    for (let lote = 0; lote < 400; lote++) {
      const fila = await lerPendentes(db, LOTE)
      if (!fila.mudancas.length) break
      total ??= fila.total
      const r: RespostaEnviar | null = lerRespostaEnviar(await rpc<unknown>(db, deps, 'sync_enviar', {
        p_device_id: est.aparelho, p_mudancas: fila.mudancas, ...(est.epoca !== null ? { p_epoca: est.epoca } : {}),
      }), fila.mudancas.length)
      if (!r) throw foraDoContrato()
      if (r.epoca_divergente) {
        // a conta foi apagada ou substituída em outro aparelho depois da última vez: nada foi gravado
        if (r.epoca === null) throw new ContaApagada()
        if (++divergencias > 2) throw new ErroHttp('servidor')
        await receber()
        continue
      }
      if (r.epoca !== null && est.epoca === null) {
        await gravarEpoca(db, r.epoca)
        est.epoca = r.epoca
      }
      const c = await confirmarEnviados(db, fila.mudancas, r.resultados, r.agora)
      res.enviados += c.confirmados
      if (total > LOTE) deps.aoProgresso?.({ fase: 'enviando', feitos: Math.min(res.enviados, total), total })
      // o registro pode ter sido editado durante a chamada: a pendência fica e vai no próximo lote, mas sem girar para sempre
      if (c.confirmados + c.recusados === 0 && ++semAvanco > 2) break
    }
    if (res.enviados) await receber()
    await registrarResultado(db, null, new Date(agora()).toISOString())
  } catch (e) {
    const online = deps.online ? deps.online() : true
    if (e instanceof ContaApagada || (e instanceof ErroHttp && e.tipo === 'conta_apagada')) {
      await desconectarConta(db, 'conta_apagada')
      res.estado = 'conta_apagada'
      res.mudouLocal = true
    } else if (e instanceof ErroHttp && e.tipo === 'sessao') res.estado = 'sessao_expirada'
    else {
      res.erro = e instanceof AppAntigo ? 'app_antigo'
        : !(e instanceof ErroHttp) ? 'invalido'
          : e.tipo === 'rede' ? (online ? 'servidor' : 'rede')
            : e.tipo === 'sem_espaco' || e.tipo === 'nao_liberada' || e.tipo === 'cota' || e.tipo === 'invalido' ? e.tipo : 'servidor'
      res.estado = res.erro === 'rede' ? 'offline' : res.erro === 'app_antigo' ? 'app_antigo' : 'erro'
      await registrarResultado(db, res.erro, new Date(agora()).toISOString()).catch(() => undefined)
    }
  } finally {
    deps.aoProgresso?.(null)
  }
  res.dias = [...dias]
  return res
}

// ---------- primeira sincronização (RN126 a RN133) ----------

export type Contagens = Partial<Record<TabelaSync, number>>
export type CasoPrimeira = 'vazios' | 'identicos' | 'A' | 'B' | 'C'
export interface Sondagem {
  caso: CasoPrimeira
  conta: { id: string; email: string }
  /** E-mail da conta a que este aparelho estava ligado antes, quando é outra (RN158). */
  contaAnterior: string | null
  local: Contagens
  remoto: Contagens
  totalLocal: number
  totalConta: number
  soAparelho: number
  soConta: number
  iguais: number
  diferentes: number
  /** Primeiro dia com dados no aparelho. */
  desde: string | null
  /** Última alteração guardada na conta. */
  ultimaAlteracao: string | null
  configNaConta: boolean
  configLocal: boolean
  configDiferente: boolean
}

/**
 * Compara o aparelho com a conta, sem gravar nada em nenhum dos dois lados. Só lê: a decisão é do usuário,
 * menos quando os dois estão vazios ou idênticos (RN126).
 */
export async function sondarPrimeira(db: Banco, deps: Deps): Promise<Sondagem> {
  const sessao = await lerSessao(db)
  if (!sessao || sessao.expirada) throw new ErroHttp('sessao')
  const est = await lerEstadoSync(db)
  const remotos = new Map<string, RegistroRemoto>()
  let cursor = 0
  for (;;) {
    const lida = lerRespostaReceber(await rpc<unknown>(db, deps, 'sync_receber', { p_cursor: cursor, p_limite: LOTE }), cursor)
    if (!lida) throw foraDoContrato()
    const r = lida.resposta
    if (r.registros.some((x) => x.formato > FORMATO || !TABELAS_REMOTAS.includes(x.tabela))) throw new AppAntigo()
    for (const x of r.registros) remotos.set(`${x.tabela}|${x.id}`, x)
    cursor = r.cursor
    if (!r.tem_mais) break
  }
  const { registros, config } = await lerTudoLocal(db)
  const s: Sondagem = {
    caso: 'C', conta: { id: sessao.user_id, email: sessao.email }, contaAnterior: est.usuario && est.usuario !== sessao.user_id ? est.email : null,
    local: {}, remoto: {}, totalLocal: registros.length, totalConta: 0, soAparelho: 0, soConta: 0, iguais: 0, diferentes: 0,
    desde: null, ultimaAlteracao: null, configNaConta: false, configLocal: config !== null, configDiferente: false,
  }
  const vistos = new Set<string>()
  for (const l of registros) {
    const tabela = l.tabela as TabelaSync
    s.local[tabela] = (s.local[tabela] ?? 0) + 1
    const dia = typeof l.dados?.day === 'string' ? l.dados.day : null
    if (dia && (!s.desde || dia < s.desde)) s.desde = dia
    const r = remotos.get(`${l.tabela}|${l.id}`)
    vistos.add(`${l.tabela}|${l.id}`)
    if (!r) s.soAparelho++
    else if (!r.excluido && r.dados && mesmoConteudo(l.dados as Conteudo, r.dados)) s.iguais++
    else s.diferentes++
  }
  for (const [chave, r] of remotos) {
    if (!s.ultimaAlteracao || r.alterado_em > s.ultimaAlteracao) s.ultimaAlteracao = r.alterado_em
    if (r.excluido) continue
    if (r.tabela === TABELA_CONFIG) {
      s.configNaConta = true
      s.configDiferente = config !== null && r.dados !== null && !mesmoConteudo(config, r.dados)
      continue
    }
    s.totalConta++
    s.remoto[r.tabela] = (s.remoto[r.tabela] ?? 0) + 1
    if (!vistos.has(chave)) s.soConta++
  }
  s.caso = s.totalLocal === 0 && s.totalConta === 0 ? 'vazios'
    : s.soAparelho === 0 && s.soConta === 0 && s.diferentes === 0 && !s.configDiferente ? 'identicos'
      : s.totalConta === 0 ? 'A' : s.totalLocal === 0 ? 'B' : 'C'
  return s
}

export interface EscolhaPrimeira { modo: ModoPrimeira; config?: 'conta' | 'aparelho' }

/**
 * Executa a escolha da folha. O passo que não tem volta acontece primeiro e de uma vez (no servidor, para "usar só os deste aparelho";
 * numa transação local, para os outros). O resto é o ciclo normal, que retoma de onde parou se for interrompido.
 */
export async function confirmarPrimeira(db: Banco, deps: Deps, sondagem: Sondagem, escolha: EscolhaPrimeira): Promise<ResultadoSync> {
  let substituida: { epoca: number; carimbo: string } | undefined
  if (escolha.modo === 'so_aparelho') {
    const est = await lerEstadoSync(db)
    const { registros, config } = await lerTudoLocal(db)
    const tudo: Mudanca[] = config
      ? [...registros, { tabela: TABELA_CONFIG, id: ID_CONFIG, dados: config, excluido: false, alterado_em: new Date((deps.agora ?? Date.now)()).toISOString(), formato: FORMATO }]
      : registros
    if (tudo.length > MAXIMO_SUBSTITUIR) throw new ErroHttp('invalido', 0, 'acima_do_limite')
    const r: RespostaSubstituir | null = lerRespostaSubstituir(await rpc<unknown>(db, deps, 'sync_substituir_tudo', { p_device_id: est.aparelho, p_mudancas: tudo, p_confirmacao: 'SUBSTITUIR' }))
    if (!r) throw foraDoContrato()
    substituida = { epoca: r.epoca, carimbo: r.carimbo }
  }
  await vincular(db, sondagem.conta, { modo: escolha.modo, configNaConta: sondagem.configNaConta, escolhaConfig: escolha.config, substituida })
  return sincronizar(db, deps)
}

/** "Agora não" em qualquer folha: sai da conta sem ter enviado nem baixado nada (RN132). */
export const desistirDaPrimeira = async (db: Banco, deps: Deps): Promise<void> => {
  await sair(db, deps.cliente, { online: deps.online?.(), agoraMs: deps.agora?.() })
}

// ---------- restaurar backup com conta e apagar do servidor (RN161 a RN166) ----------

/**
 * Restaura um backup já validado neste aparelho e na conta, portanto em todos os aparelhos (RN165). O passo sem volta é uma
 * chamada só ao servidor, atômica: se ela falhar, nada mudou em lugar nenhum e o erro sobe. Só depois o aparelho é gravado.
 * `local_incompleto`: a conta já foi trocada e a gravação daqui falhou; o próximo ciclo traz o conteúdo da conta.
 */
export async function restaurarComConta(
  db: Banco, deps: Deps, backup: { tabelas: Partial<TabelasApp>; configuracao: Personalizacao | null }, hoje: string,
): Promise<'ok' | 'local_incompleto'> {
  const estado = await semCiclo(db, async () => {
    const sessao = await lerSessao(db)
    const est = await lerEstadoSync(db)
    if (!sessao || sessao.expirada || est.usuario !== sessao.user_id) throw new ErroHttp('sessao')
    const conteudo = await montarRestauracao(db, backup.tabelas, backup.configuracao, new Date((deps.agora ?? Date.now)()).toISOString())
    if (conteudo.mudancas.length > MAXIMO_SUBSTITUIR) throw new ErroHttp('invalido', 0, 'acima_do_limite')
    const r = lerRespostaSubstituir(await rpc<unknown>(db, deps, 'sync_substituir_tudo', {
      p_device_id: est.aparelho, p_mudancas: conteudo.mudancas, p_confirmacao: 'SUBSTITUIR', ...(conteudo.escopo ? { p_tabelas: conteudo.escopo } : {}),
    }))
    if (!r) throw foraDoContrato()
    try {
      await aplicarRestauracao(db, backup.tabelas, backup.configuracao, hoje, conteudo, r)
      return 'ok' as const
    } catch {
      return 'local_incompleto' as const
    }
  })
  await sincronizar(db, deps)
  return estado
}

/**
 * Apaga do servidor todos os registros, a configuração e a conta (RN161). Pede login recente: sessão antiga não basta,
 * e a tela pede a senha de novo antes. Só desconecta o aparelho depois da confirmação do servidor (RN163); os dados locais ficam todos.
 * `contaApagada` falso: os registros saíram, mas o servidor não conseguiu remover o e-mail da conta.
 */
export async function apagarDoServidor(db: Banco, deps: Deps): Promise<{ contaApagada: boolean }> {
  return semCiclo(db, async () => {
    const agora = (deps.agora ?? Date.now)()
    if (!(await loginRecente(db, agora))) throw new ErroHttp('login_recente')
    const r = await rpc<unknown>(db, deps, 'sync_apagar_tudo', { p_confirmacao: 'APAGAR' })
    if (typeof r !== 'object' || r === null) throw foraDoContrato()
    const contaApagada = (r as { conta_apagada?: unknown }).conta_apagada === true
    // a conta ficou no servidor: pelo menos a sessão deste aparelho é encerrada lá
    if (!contaApagada) await sair(db, deps.cliente, { agoraMs: agora }).catch(() => undefined)
    await desconectarConta(db, null)
    return { contaApagada }
  })
}

/** Nomes das tabelas na ordem em que as folhas mostram as contagens. */
export const ORDEM_CONTAGENS: readonly TabelaSync[] = TABELAS_SYNC
