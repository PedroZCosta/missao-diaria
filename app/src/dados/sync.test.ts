import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  abrirBanco, ajustarFixo, alternarFolga, carregarTudo, desfazerAporte, gerarFixos, importarConfiguracao, importarTabelas, registrarAporte,
  apagarEntrada, apagarEvento, apagarOcorrencia, registrarGastos, salvarEntrada, salvarMeDevem, removerFixo, removerGastoAvulso, salvarAgua, salvarChaveIa, salvarEvento, salvarManha, salvarNoite, tabelasDe, type Banco,
} from './banco'
import { usarVersao } from './banco-sync'
import { entrar, lerSessao, reautenticar, sair, tokenValido } from './sessao'
import { apagarDoServidor, confirmarPrimeira, desistirDaPrimeira, restaurarComConta, sincronizar, sondarPrimeira, type Deps, type EscolhaPrimeira } from './sync'
import { MAXIMO_VERSOES, podarVersoes } from './sync-estado'
import { configDoBuild, criarCliente, ErroHttp, SUPABASE, type ClienteSync } from './sync-http'
import { criarServidorFalso, type ServidorFalso } from './teste/servidor-falso'
import { montarBackup, validarArquivoConfiguracao, validarBackup } from '../dominio/backup'
import { estadoDoIndicador, FORMATO, normalizarEmail, paraRemoto } from '../dominio/sync'
import { resumoDoConteudo, rotuloDaVersao } from '../telas/sync-textos'

// Tudo fictício: e-mails, senha, endereço do servidor, chaves e valores.
const URL_FALSA = 'https://sincronizacao.exemplo.invalid'
const EMAIL = 'ana@exemplo.com'
const SENHA = 'senha-ficticia-de-teste'
const CHAVE_IA = 'chave-ficticia-de-teste-7Qx1'
const DIA = '2026-12-07'
const T0 = Date.parse('2026-12-07T12:00:00.000Z')
const MIN = 60_000
const DIA_MS = 86_400_000
const agua0 = { bottle1: false, bottle2: false, half_cups: 0 }

function config(nome: string, valorFixo = 2990) {
  const r = validarArquivoConfiguracao({
    app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome,
    bolso: {
      renda_mensal_cents: 300000,
      itens: [{ id: 'streaming', nome: 'Streaming', categoria: 'assinaturas', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 5, calculo: { tipo: 'fixo', valor_cents: valorFixo } }],
      metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 0, aporte_mensal_cents: 15000, ativa: true }],
    },
  })
  if (!r.ok) throw new Error(r.erro)
  return r.config
}

interface Aparelho { db: Banco; cliente: ClienteSync; deps: Deps }
let servidor: ServidorFalso
let agoraServidor = T0
let n = 0

/** Um aparelho: banco próprio, identificador próprio e o cliente de verdade falando com o servidor falso. */
async function aparelho(nome: string): Promise<Aparelho> {
  const db = await abrirBanco(`sync-${++n}-${nome}`)
  await db.put('meta', { key: 'sync_device_id', value: `${nome}-0000-${String(n).padStart(4, '0')}` })
  const cliente = criarCliente({ url: URL_FALSA, chave: 'chave-publica-ficticia', fetch: servidor.fetch })
  return { db, cliente, deps: { cliente, hoje: () => DIA, agora: () => Date.now(), online: () => !servidor.controle.offline } }
}
async function logar(a: Aparelho, email = EMAIL) {
  return entrar(a.db, a.cliente, email, SENHA, Date.now())
}
/** Entra e conclui a primeira sincronização com a escolha dada (ou a automática, quando não há pergunta). */
async function ligar(a: Aparelho, escolha: EscolhaPrimeira = { modo: 'juntar' }, email = EMAIL) {
  await logar(a, email)
  const s = await sondarPrimeira(a.db, a.deps)
  const r = await confirmarPrimeira(a.db, a.deps, s, escolha)
  expect(r.estado).toBe('ok')
  return s
}
const sync = async (a: Aparelho) => sincronizar(a.db, a.deps)
/** Avança o relógio de todos (aparelhos e servidor). */
function passar(ms: number) {
  agoraServidor += ms
  vi.setSystemTime(agoraServidor)
}
const ordenado = (lista: object[]) => [...lista].map((x) => JSON.stringify(x, Object.keys(x).sort())).sort()
async function retrato(a: Aparelho) {
  const d = await carregarTudo(a.db)
  return { ...Object.fromEntries(Object.entries(tabelasDe(d)).map(([k, v]) => [k, ordenado(v as object[])])), config: d.config }
}
const pendentes = (a: Aparelho) => a.db.count('sync_pendentes')
const manha = (a: Aparelho, sono: number, metas: string[] = ['Caminhar']) =>
  salvarManha(a.db, { day: DIA, pesoKg: 72.4, sleepHours: sono, energy: 3, goals: metas.map((title) => ({ title, area_slug: 'treino' as const })) })
const noite = (a: Aparelho, gastos: number[]) =>
  salvarNoite(a.db, { day: DIA, workout: 'done', diet: 3, water: agua0, goalsDone: {}, expenses: gastos.map((amount_cents) => ({ category: 'Mercado', amount_cents })) })
const substituidas = async (a: Aparelho) => (await carregarTudo(a.db)).sync.substituidas

beforeEach(() => {
  agoraServidor = T0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  servidor = criarServidorFalso({ agora: () => agoraServidor, senha: SENHA, liberados: [EMAIL, 'bia@exemplo.com'] })
})
afterEach(() => vi.useRealTimers())

describe('sem conta e sem configuração do servidor', () => {
  it('sem as variáveis de build não existe servidor configurado', () => {
    expect(configDoBuild({})).toBeNull()
    expect(configDoBuild({ VITE_SUPABASE_URL: URL_FALSA })).toBeNull()
    expect(configDoBuild({ VITE_SUPABASE_URL: `${URL_FALSA}/`, VITE_SUPABASE_KEY: 'chave-publica-ficticia' })).toEqual({ url: URL_FALSA, chave: 'chave-publica-ficticia' })
  })
  it('endereço do servidor sem https é recusado; http só vale para localhost no servidor de desenvolvimento', () => {
    const chave = { VITE_SUPABASE_KEY: 'chave-publica-ficticia' }
    expect(configDoBuild({ ...chave, VITE_SUPABASE_URL: 'http://sincronizacao.exemplo.invalid' })).toBeNull()
    expect(configDoBuild({ ...chave, VITE_SUPABASE_URL: 'http://sincronizacao.exemplo.invalid', DEV: true })).toBeNull()
    expect(configDoBuild({ ...chave, VITE_SUPABASE_URL: 'ftp://sincronizacao.exemplo.invalid' })).toBeNull()
    expect(configDoBuild({ ...chave, VITE_SUPABASE_URL: 'http://localhost:54321' })).toBeNull()
    expect(configDoBuild({ ...chave, VITE_SUPABASE_URL: 'http://localhost:54321', DEV: true })).toEqual({ url: 'http://localhost:54321', chave: chave.VITE_SUPABASE_KEY })
    expect(configDoBuild({ ...chave, VITE_SUPABASE_URL: 'http://localhost.exemplo.invalid', DEV: true })).toBeNull()
  })
  it('um dia inteiro de uso sem conta não faz nenhuma chamada (RN110)', async () => {
    const a = await aparelho('iPhone')
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await manha(a, 7)
    await noite(a, [3000])
    await salvarAgua(a.db, DIA, { ...agua0, bottle1: true })
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: null }])
    const r = await sync(a)
    expect(r.estado).toBe('sem_conta')
    expect(servidor.controle.pedidos).toHaveLength(0)
    const d = await carregarTudo(a.db)
    expect(d.sync).toMatchObject({ conta: null, vinculada: false, pendentes: 0 })
  })
})

describe('login e sessão', () => {
  it('e-mail é normalizado ou recusado sem chamada', () => {
    expect(normalizarEmail(' Fulano@Exemplo.com ')).toBe('fulano@exemplo.com')
    expect(normalizarEmail('fulano')).toBeNull()
    expect(normalizarEmail('a b@c.com')).toBeNull()
    expect(normalizarEmail(`${'a'.repeat(250)}@b.com`)).toBeNull()
  })
  it('senha errada é recusada, a certa cria a sessão numa chamada só, e e-mail sem conta recebe a mesma recusa', async () => {
    const a = await aparelho('iPhone')
    await expect(entrar(a.db, a.cliente, EMAIL, 'senha-errada', Date.now())).rejects.toMatchObject({ tipo: 'credencial', status: 400, codigo: 'invalid_credentials' })
    expect(await lerSessao(a.db)).toBeNull()
    servidor.controle.pedidos.length = 0
    const s = await entrar(a.db, a.cliente, EMAIL, SENHA, Date.now())
    expect(s).toMatchObject({ email: EMAIL, user_id: servidor.idDe(EMAIL), entrou_em: Date.now() })
    expect(servidor.controle.pedidos).toEqual([{ caminho: '/auth/v1/token', autorizado: false }])
    // sem revelar quais e-mails existem: a recusa é igual à da senha errada
    await expect(a.cliente.entrarComSenha('estranho@exemplo.com', SENHA)).rejects.toMatchObject({ tipo: 'credencial', status: 400, codigo: 'invalid_credentials' })
  })
  it('a senha nunca é guardada: depois de entrar, de reautenticar e de falhar, ela não aparece em nada do banco nem na mensagem de erro', async () => {
    const a = await aparelho('iPhone')
    const erro = await entrar(a.db, a.cliente, EMAIL, 'senha-errada', Date.now()).catch((e: unknown) => e)
    expect(String((erro as Error).message)).not.toContain('senha-errada')
    await ligar(a)
    await reautenticar(a.db, a.cliente, EMAIL, SENHA, Date.now())
    for (const loja of a.db.objectStoreNames) {
      const tudo = JSON.stringify(await a.db.getAll(loja))
      expect(tudo).not.toContain(SENHA)
      expect(tudo).not.toContain('senha-errada')
    }
  })
  it('limite de tentativas, servidor fora e falta de rede viram erros distintos, sem texto do servidor', async () => {
    const a = await aparelho('iPhone')
    servidor.controle.limiteDeLogin = true
    await expect(a.cliente.entrarComSenha(EMAIL, SENHA)).rejects.toMatchObject({ tipo: 'limite', status: 429, esperaSeg: 180 })
    servidor.controle.limiteDeLogin = false
    servidor.controle.falha = 503
    await expect(a.cliente.entrarComSenha(EMAIL, SENHA)).rejects.toMatchObject({ tipo: 'servidor' })
    servidor.controle.falha = null
    servidor.controle.offline = true
    const erro = await entrar(a.db, a.cliente, EMAIL, SENHA, Date.now()).catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ErroHttp)
    expect((erro as ErroHttp).tipo).toBe('rede')
    expect(await lerSessao(a.db)).toBeNull()
  })
  it('token vencido é renovado sozinho e o ciclo continua (uma renovação só, mesmo com chamadas ao mesmo tempo)', async () => {
    const a = await aparelho('iPhone')
    await ligar(a)
    await manha(a, 7)
    servidor.vencerAcessos()
    servidor.controle.pedidos.length = 0
    expect((await sync(a)).estado).toBe('ok')
    expect(servidor.controle.pedidos.filter((p) => p.caminho === '/auth/v1/token')).toHaveLength(1)
    expect(servidor.vivos(EMAIL).some((l) => l.id === `${DIA}:morning`)).toBe(true)
    // perto de vencer pelo relógio do aparelho: duas chamadas juntas renovam uma vez só
    passar(59.5 * MIN)
    servidor.controle.pedidos.length = 0
    const [t1, t2] = await Promise.all([tokenValido(a.db, a.cliente, Date.now()), tokenValido(a.db, a.cliente, Date.now())])
    expect(t1).toBe(t2)
    expect(servidor.controle.pedidos.filter((p) => p.caminho === '/auth/v1/token')).toHaveLength(1)
  })
  it('sessão revogada vira "sessão expirada": nada se perde, e entrar de novo continua de onde parou, sem primeira sincronização', async () => {
    const a = await aparelho('iPhone')
    await ligar(a)
    servidor.revogarSessoes()
    await manha(a, 7)
    const r = await sync(a)
    expect(r.estado).toBe('sessao_expirada')
    let d = await carregarTudo(a.db)
    expect(d.sync).toMatchObject({ conta: EMAIL, expirada: true })
    expect(d.checkins).toHaveLength(1)
    const esperando = d.sync.pendentes
    expect(esperando).toBeGreaterThan(0)
    expect((await lerSessao(a.db))?.refresh_token).toBe('')
    // offline não muda nada, e não sai chamada com a sessão expirada
    servidor.controle.pedidos.length = 0
    expect((await sync(a)).estado).toBe('sessao_expirada')
    expect(servidor.controle.pedidos).toHaveLength(0)
    await logar(a)
    d = await carregarTudo(a.db)
    expect(d.sync).toMatchObject({ expirada: false, vinculada: true, pendentes: esperando })
    expect((await sync(a)).estado).toBe('ok')
    expect(await pendentes(a)).toBe(0)
    expect(servidor.vivos(EMAIL).some((l) => l.id === `${DIA}:morning`)).toBe(true)
  })
  it('sair mantém os dados e o aparelho para de enviar', async () => {
    const a = await aparelho('iPhone')
    await ligar(a)
    await sair(a.db, a.cliente)
    await manha(a, 7)
    servidor.controle.pedidos.length = 0
    expect((await sync(a)).estado).toBe('sem_conta')
    expect(servidor.controle.pedidos).toHaveLength(0)
    expect((await carregarTudo(a.db)).checkins).toHaveLength(1)
    expect(servidor.vivos(EMAIL)).toHaveLength(0)
  })
})

describe('primeira sincronização', () => {
  it('os dois vazios: liga sem pergunta', async () => {
    const a = await aparelho('iPhone')
    await logar(a)
    const s = await sondarPrimeira(a.db, a.deps)
    expect(s.caso).toBe('vazios')
    expect((await sync(a)).estado).toBe('aguardando_primeira')
    expect((await confirmarPrimeira(a.db, a.deps, s, { modo: 'juntar' })).estado).toBe('ok')
    expect((await carregarTudo(a.db)).sync.vinculada).toBe(true)
  })
  it('caso A: aparelho com dados e conta vazia. Nada sobe antes da confirmação; depois, a conta tem tudo e a configuração', async () => {
    const a = await aparelho('iPhone')
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await manha(a, 7)
    await noite(a, [3000, 1500])
    await logar(a)
    const s = await sondarPrimeira(a.db, a.deps)
    expect(s).toMatchObject({ caso: 'A', totalConta: 0, desde: '2026-12-05', configLocal: true, configNaConta: false })
    expect(s.local).toMatchObject({ checkins: 2, goals: 1, weights: 1, expenses: 3, water_logs: 1 })
    expect(servidor.linhas(EMAIL)).toHaveLength(0)
    const r = await confirmarPrimeira(a.db, a.deps, s, { modo: 'enviar' })
    expect(r).toMatchObject({ estado: 'ok', enviados: s.totalLocal + 1 })
    expect(servidor.vivos(EMAIL)).toHaveLength(s.totalLocal + 1)
    expect(servidor.vivos(EMAIL).find((l) => l.tabela === 'config')?.dados).toMatchObject({ nome: 'Ana' })
    expect(await pendentes(a)).toBe(0)
  })
  it('caso B: conta com dados e aparelho vazio. Depois de baixar, os dois ficam iguais, com o mesmo XP', async () => {
    const a = await aparelho('iPhone')
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await manha(a, 7)
    await salvarAgua(a.db, DIA, { bottle1: true, bottle2: true, half_cups: 0 })
    await registrarAporte(a.db, { meta_id: 'viagem', amount_cents: 5000, day: DIA, registered_day: DIA })
    await ligar(a, { modo: 'enviar' })
    const b = await aparelho('Mac')
    await importarConfiguracao(b.db, config('Outro nome'), DIA)
    await b.db.clear('expenses')
    await b.db.clear('sync_pendentes')
    await logar(b)
    const s = await sondarPrimeira(b.db, b.deps)
    expect(s).toMatchObject({ caso: 'B', totalLocal: 0, configLocal: true, configNaConta: true })
    expect(s.ultimaAlteracao).toBeTruthy()
    expect((await carregarTudo(b.db)).checkins).toHaveLength(0)
    const r = await confirmarPrimeira(b.db, b.deps, s, { modo: 'baixar' })
    expect(r).toMatchObject({ estado: 'ok', mudouLocal: true })
    expect(await retrato(b)).toEqual(await retrato(a))
    expect((await carregarTudo(b.db)).xp_events.length).toBeGreaterThan(0)
    expect(await substituidas(b)).toHaveLength(0)
    expect(await pendentes(b)).toBe(0)
  })
  it('caso C, juntar: nada some, o que difere fica com a mais recente e a outra versão é guardada; a configuração é escolhida', async () => {
    const a = await aparelho('iPhone')
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await manha(a, 6.5)
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: 'Cinema' }])
    await ligar(a, { modo: 'enviar' })
    passar(10 * MIN)
    const b = await aparelho('Mac')
    await importarConfiguracao(b.db, config('Ana Mac'), DIA)
    await manha(b, 7)
    await registrarGastos(b.db, DIA, [{ category: 'Mercado', amount_cents: 4590, note: null }])
    await logar(b)
    const s = await sondarPrimeira(b.db, b.deps)
    // check-in da manhã e peso (hora da medição) diferem; meta e fixo do mês são iguais; cada um tem um gasto só seu
    expect(s).toMatchObject({ caso: 'C', soAparelho: 1, soConta: 1, diferentes: 2, iguais: 2, configDiferente: true })
    const antes = servidor.linhas(EMAIL).length
    const r = await confirmarPrimeira(b.db, b.deps, s, { modo: 'juntar', config: 'conta' })
    expect(r.estado).toBe('ok')
    expect(servidor.linhas(EMAIL).length).toBe(antes + 1) // só o gasto que era só do Mac virou linha nova
    await sync(a)
    expect(await retrato(a)).toEqual(await retrato(b))
    const d = await carregarTudo(a.db)
    expect(d.expenses.filter((e) => e.checkin_id === null && !e.id.startsWith('fixo:'))).toHaveLength(2)
    expect(d.checkins[0].sleep_hours).toBe(7)
    expect(d.config.nome).toBe('Ana')
    const versoes = await substituidas(b)
    expect(versoes.map((v) => v.tabela).sort()).toEqual(['checkins', 'config', 'weights'])
    expect(versoes.find((v) => v.tabela === 'checkins')).toMatchObject({ perdeu: { aparelho: 'iPhone', dados: { sleep_hours: 6.5 } }, ficou: { aparelho: 'Mac' } })
    expect(versoes.find((v) => v.tabela === 'config')?.perdeu.dados).toMatchObject({ nome: 'Ana Mac' })
  })
  it('caso C com a configuração deste aparelho: ela vale para a conta e a outra fica guardada', async () => {
    const a = await aparelho('iPhone')
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await manha(a, 6.5)
    await ligar(a, { modo: 'enviar' })
    passar(MIN)
    const b = await aparelho('Mac')
    await importarConfiguracao(b.db, config('Ana Mac'), DIA)
    await registrarGastos(b.db, DIA, [{ category: 'Mercado', amount_cents: 4590, note: null }])
    await ligar(b, { modo: 'juntar', config: 'aparelho' })
    await sync(a)
    expect((await carregarTudo(a.db)).config.nome).toBe('Ana Mac')
    expect((await substituidas(b)).find((v) => v.tabela === 'config')?.perdeu.dados).toMatchObject({ nome: 'Ana' })
  })
  it('aparelho montado pelo backup do outro: idênticos, sem pergunta e sem duplicar', async () => {
    const a = await aparelho('iPhone')
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await manha(a, 7)
    await noite(a, [3000])
    await ligar(a, { modo: 'enviar' })
    const d = await carregarTudo(a.db)
    const b = await aparelho('Mac')
    await importarTabelas(b.db, tabelasDe(d), d.config, DIA)
    await logar(b)
    const s = await sondarPrimeira(b.db, b.deps)
    expect(s).toMatchObject({ caso: 'identicos', soAparelho: 0, soConta: 0, diferentes: 0 })
    const linhas = servidor.linhas(EMAIL).length
    await confirmarPrimeira(b.db, b.deps, s, { modo: 'juntar' })
    expect(servidor.linhas(EMAIL).length).toBe(linhas)
    expect(await pendentes(b)).toBe(0)
    expect(await substituidas(b)).toHaveLength(0)
    expect(await retrato(b)).toEqual(await retrato(a))
  })
  it('usar só os da conta apaga o que há no aparelho; usar só os deste aparelho substitui a conta em todos os aparelhos', async () => {
    const a = await aparelho('iPhone')
    await manha(a, 6.5)
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: null }])
    await ligar(a, { modo: 'enviar' })
    const b = await aparelho('Mac')
    await registrarGastos(b.db, DIA, [{ category: 'Mercado', amount_cents: 4590, note: null }])
    await ligar(b, { modo: 'so_conta' })
    expect(await retrato(b)).toEqual(await retrato(a))
    expect(servidor.vivos(EMAIL).some((l) => l.dados?.amount_cents === 4590)).toBe(false)

    passar(MIN)
    const c = await aparelho('iPad')
    await alternarFolga(c.db, DIA)
    await registrarGastos(c.db, DIA, [{ category: 'Saúde', amount_cents: 800, note: null }])
    await ligar(c, { modo: 'so_aparelho' })
    expect(servidor.vivos(EMAIL).map((l) => l.tabela).sort()).toEqual(['expenses', 'rest_days'])
    // o iPhone tinha uma alteração esperando, feita antes da troca: ela não entra por cima e fica guardada
    passar(-30_000)
    await manha(a, 8)
    await registrarGastos(a.db, DIA, [{ category: 'Transporte', amount_cents: 700, note: null }])
    passar(MIN)
    const r = await sync(a)
    expect(r.estado).toBe('ok')
    expect(await retrato(a)).toEqual(await retrato(c))
    expect((await substituidas(a)).filter((v) => v.motivo === 'restauracao').map((v) => v.perdeu.dados?.amount_cents)).toEqual([700])
    expect(servidor.vivos(EMAIL).some((l) => l.dados?.amount_cents === 700)).toBe(false)
    // a manhã editada (check-in, meta e peso) perdeu para a troca, e o gasto novo saiu: 4 alterações não entraram
    expect((await carregarTudo(a.db)).sync.nota).toMatchObject({ perdidas: 4 })
    await sync(b)
    expect(await retrato(b)).toEqual(await retrato(c))
  })
  it('"Agora não" sai da conta sem enviar nem baixar nada', async () => {
    const a = await aparelho('iPhone')
    await manha(a, 7)
    await logar(a)
    await sondarPrimeira(a.db, a.deps)
    await desistirDaPrimeira(a.db, a.deps)
    expect(await lerSessao(a.db)).toBeNull()
    expect(servidor.linhas(EMAIL)).toHaveLength(0)
    expect((await carregarTudo(a.db)).checkins).toHaveLength(1)
  })
  it('entrar com outra conta num aparelho já vinculado passa pela primeira sincronização, com o aviso da conta anterior', async () => {
    const a = await aparelho('iPhone')
    await manha(a, 7)
    await ligar(a, { modo: 'enviar' })
    await sair(a.db, a.cliente)
    await logar(a, 'bia@exemplo.com')
    expect((await sync(a)).estado).toBe('aguardando_primeira')
    const s = await sondarPrimeira(a.db, a.deps)
    expect(s).toMatchObject({ caso: 'A', contaAnterior: EMAIL })
    await confirmarPrimeira(a.db, a.deps, s, { modo: 'enviar' })
    expect(servidor.vivos('bia@exemplo.com').length).toBe(servidor.vivos(EMAIL).length)
  })
  // sozinho leva menos de 1 s, mas com a suíte inteira em paralelo chega perto dos 5 s padrão; o limite maior evita falha falsa
  it('envio inicial grande interrompido no meio retoma sem repetir pergunta e sem duplicar (RN133)', async () => {
    const a = await aparelho('iPhone')
    const lista = Array.from({ length: 1200 }, (_, i) => ({ category: 'Mercado', amount_cents: 100 + i, note: null }))
    await registrarGastos(a.db, DIA, lista)
    await logar(a)
    const s = await sondarPrimeira(a.db, a.deps)
    const fetchReal = servidor.fetch
    let chamadas = 0
    const cortado: Aparelho = { ...a, cliente: criarCliente({ url: URL_FALSA, chave: 'k', fetch: (u, i) => (u.includes('sync_enviar') && ++chamadas > 1 ? Promise.reject(new TypeError('sem rede')) : fetchReal(u, i)) }) }
    cortado.deps = { ...a.deps, cliente: cortado.cliente, online: () => false }
    const progresso: number[] = []
    const r = await confirmarPrimeira(a.db, { ...cortado.deps, aoProgresso: (p) => { if (p) progresso.push(p.feitos) } }, s, { modo: 'enviar' })
    expect(r).toMatchObject({ estado: 'offline', enviados: 500 })
    expect(progresso).toEqual([500])
    expect(await pendentes(a)).toBe(700)
    expect((await sync(a)).estado).toBe('ok')
    expect(servidor.vivos(EMAIL)).toHaveLength(1200)
    expect(new Set(servidor.vivos(EMAIL).map((l) => l.id)).size).toBe(1200)
  }, 20_000)
})

describe('sincronização contínua entre dois aparelhos', () => {
  let a: Aparelho
  let b: Aparelho
  beforeEach(async () => {
    a = await aparelho('iPhone')
    b = await aparelho('Mac')
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await ligar(a, { modo: 'enviar' })
    await ligar(b, { modo: 'baixar' })
    passar(MIN)
  })

  it('registros diferentes do mesmo dia se juntam sem conflito, e o XP fica igual nos dois (RN142, RN138)', async () => {
    await manha(a, 7, ['Caminhar', 'Ler'])
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: 'Cinema 🎬 às 20h' }])
    passar(MIN)
    await noite(b, [3000])
    await registrarGastos(b.db, DIA, [{ category: 'Mercado', amount_cents: 4590, note: null }])
    await sync(a)
    const rb = await sync(b)
    const ra = await sync(a)
    expect(rb.conflitos + ra.conflitos).toBe(0)
    expect(await retrato(a)).toEqual(await retrato(b))
    const d = await carregarTudo(b.db)
    expect(d.checkins).toHaveLength(2)
    expect(d.expenses.find((e) => e.category === 'Lazer')?.note).toBe('Cinema 🎬 às 20h')
    expect(d.xp_events.length).toBeGreaterThan(2)
    expect(await substituidas(a)).toHaveLength(0)
  })
  it('conflito: a última alteração vence, a outra fica em "Versões substituídas" e pode voltar com "Usar esta versão" (RN143, RN146)', async () => {
    await manha(a, 8)
    await sync(a)
    await sync(b)
    passar(MIN)
    await manha(a, 6.5) // iPhone, mais cedo
    passar(15 * MIN)
    await manha(b, 7) // Mac, mais tarde
    await sync(b)
    const r = await sync(a)
    expect(r).toMatchObject({ estado: 'ok', mudouLocal: true })
    expect(r.conflitos).toBeGreaterThan(0)
    await sync(b)
    expect((await carregarTudo(a.db)).checkins[0].sleep_hours).toBe(7)
    expect((await carregarTudo(b.db)).checkins[0].sleep_hours).toBe(7)
    const versoes = (await substituidas(a)).filter((v) => v.tabela === 'checkins')
    expect(versoes).toHaveLength(1)
    expect(versoes[0]).toMatchObject({ id: `${DIA}:morning`, dia: DIA, perdeu: { aparelho: 'iPhone', dados: { sleep_hours: 6.5 } }, ficou: { aparelho: 'Mac', dados: { sleep_hours: 7 } } })
    expect((await carregarTudo(a.db)).sync.novosConflitos).toBeGreaterThan(0)
    passar(MIN)
    expect(await usarVersao(a.db, versoes[0].chave)).toBe(true)
    await sync(a)
    await sync(b)
    expect((await carregarTudo(b.db)).checkins[0].sleep_hours).toBe(6.5)
    expect(await retrato(a)).toEqual(await retrato(b))
  })
  it('lápide: o que foi removido num aparelho some do outro e não volta por causa de um aparelho desatualizado (RN149, RN150)', async () => {
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: null }])
    await alternarFolga(a.db, DIA)
    await registrarAporte(a.db, { meta_id: 'viagem', amount_cents: 5000, day: DIA, registered_day: DIA })
    await sync(a)
    await sync(b)
    const antes = await carregarTudo(b.db)
    expect(antes.xp_events.some((e) => e.reason === 'savings_deposit')).toBe(true)
    passar(MIN)
    await removerGastoAvulso(b.db, antes.expenses.find((e) => e.category === 'Lazer')!.id)
    await alternarFolga(b.db, DIA)
    await desfazerAporte(b.db, antes.savings_deposits[0].id)
    await sync(b)
    expect(servidor.linhas(EMAIL).filter((l) => l.excluido)).toHaveLength(3)
    // o iPhone, que estava sem rede e ainda tinha tudo, mexe em outra coisa e volta
    passar(MIN)
    await manha(a, 7)
    await sync(a)
    const depois = await carregarTudo(a.db)
    expect(depois.expenses.some((e) => e.category === 'Lazer')).toBe(false)
    expect(depois.rest_days).toHaveLength(0)
    expect(depois.savings_deposits).toHaveLength(0)
    expect(depois.xp_events.some((e) => e.reason === 'savings_deposit')).toBe(false)
    await sync(b)
    expect(await retrato(a)).toEqual(await retrato(b))
    expect(servidor.vivos(EMAIL).some((l) => l.tabela === 'rest_days')).toBe(false)
  })
  it('exclusão contra edição sem se verem: vale a ação mais recente (RN151)', async () => {
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: null }])
    await sync(a)
    await sync(b)
    const id = (await carregarTudo(a.db)).expenses.find((e) => e.category === 'Lazer')!.id
    passar(MIN)
    await removerGastoAvulso(b.db, id) // Mac remove às 10:00
    passar(30 * MIN)
    const tx = a.db.transaction(['expenses', 'sync_pendentes'], 'readwrite') // iPhone edita o mesmo gasto às 10:30, sem rede
    const g = await tx.objectStore('expenses').get(id)
    const carimbo = new Date().toISOString()
    await tx.objectStore('expenses').put({ ...g!, amount_cents: 2000, updated_at: carimbo })
    await tx.objectStore('sync_pendentes').put({ tabela: 'expenses', id, alterado_em: carimbo, excluido: false })
    await tx.done
    await sync(b)
    await sync(a)
    await sync(b)
    expect((await carregarTudo(b.db)).expenses.find((e) => e.id === id)?.amount_cents).toBe(2000)
    expect(await retrato(a)).toEqual(await retrato(b))
  })
  it('reenvio idempotente: repetir o lote depois de uma resposta perdida não duplica nem altera nada (RN140)', async () => {
    await manha(a, 7)
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: null }])
    // o servidor grava, mas a resposta se perde no caminho
    const fetchReal = servidor.fetch
    let perdeu = false
    const cliente = criarCliente({ url: URL_FALSA, chave: 'k', fetch: async (u, i) => {
      const r = await fetchReal(u, i)
      if (u.includes('sync_enviar') && !perdeu) {
        perdeu = true
        throw new TypeError('resposta perdida')
      }
      return r
    } })
    const r1 = await sincronizar(a.db, { ...a.deps, cliente, online: () => false })
    expect(r1.estado).toBe('offline')
    const gravadas = servidor.linhas(EMAIL).map((l) => `${l.tabela}|${l.id}|${l.seq}`)
    expect(await pendentes(a)).toBeGreaterThan(0)
    const [r2, r3, r4] = await Promise.all([sync(a), sync(a), sync(a)]) // três toques em "Sincronizar agora"
    expect([r2.estado, r3.estado, r4.estado]).toEqual(['ok', 'ok', 'ok'])
    expect(servidor.linhas(EMAIL).map((l) => `${l.tabela}|${l.id}|${l.seq}`)).toEqual(gravadas)
    expect(await pendentes(a)).toBe(0)
    await sync(b)
    expect(await retrato(a)).toEqual(await retrato(b))
    expect((await carregarTudo(b.db)).expenses.filter((e) => e.category === 'Lazer')).toHaveLength(1)
  })
  it('relógio errado: aparelho um mês adiantado não vence o conflito do dia seguinte (RN148)', async () => {
    await manha(a, 8)
    await sync(a)
    await sync(b)
    // o Mac está com a data um mês adiante e edita a manhã
    vi.setSystemTime(agoraServidor + 30 * DIA_MS)
    await manha(b, 5)
    expect((await carregarTudo(b.db)).checkins[0].updated_at > new Date(agoraServidor + 29 * DIA_MS).toISOString()).toBe(true)
    await sync(b)
    expect(servidor.vivos(EMAIL).find((l) => l.id === `${DIA}:morning`)?.alterado_em).toBe(new Date(agoraServidor).toISOString())
    // no dia seguinte, o iPhone (relógio certo) edita a mesma manhã
    passar(DIA_MS)
    await sync(a)
    await manha(a, 7.5)
    await sync(a)
    vi.setSystemTime(agoraServidor + 30 * DIA_MS)
    await sync(b)
    vi.setSystemTime(agoraServidor)
    expect((await carregarTudo(b.db)).checkins[0].sleep_hours).toBe(7.5)
    expect(servidor.vivos(EMAIL).find((l) => l.id === `${DIA}:morning`)?.dados?.sleep_hours).toBe(7.5)
    // o Mac mediu o desvio e seus carimbos novos deixam de sair no futuro
    vi.setSystemTime(agoraServidor + 30 * DIA_MS)
    await salvarAgua(b.db, DIA, { ...agua0, half_cups: 1 })
    const carimbo = (await carregarTudo(b.db)).water_logs[0].updated_at
    expect(Math.abs(Date.parse(carimbo) - agoraServidor)).toBeLessThan(5 * MIN)
    expect(Math.abs((await carregarTudo(b.db)).sync.desvioMs)).toBeGreaterThan(29 * DIA_MS)
  })
  it('offline e retomada: sem rede tudo fica esperando e nada se perde; quando a rede volta, uma rodada resolve (RN141, RN157)', async () => {
    servidor.controle.offline = true
    await manha(a, 7)
    await salvarAgua(a.db, DIA, { ...agua0, bottle1: true })
    const r = await sync(a)
    expect(r).toMatchObject({ estado: 'offline', erro: 'rede', enviados: 0 })
    const esperando = await pendentes(a)
    expect(esperando).toBeGreaterThanOrEqual(3)
    let d = await carregarTudo(a.db)
    expect(d.sync).toMatchObject({ pendentes: esperando, ultima: { erro: { tipo: 'rede' } } })
    expect(estadoDoIndicador({ expirada: false, erro: d.sync.ultima.erro!.tipo, online: false, ocupado: false })).toBe('sem_rede')
    passar(21 * DIA_MS)
    servidor.controle.offline = false
    await noite(b, [3000])
    await sync(b)
    expect((await sync(a)).estado).toBe('ok')
    await sync(b)
    d = await carregarTudo(a.db)
    expect(d.sync).toMatchObject({ pendentes: 0, ultima: { erro: null } })
    expect(d.sync.ultima.ok_em).toBe(new Date(agoraServidor).toISOString())
    expect(await retrato(a)).toEqual(await retrato(b))
  })
  it('servidor fora do ar com rede: estado de erro, e a data do começo das falhas é guardada', async () => {
    servidor.controle.falha = 503
    await manha(a, 7)
    expect(await sync(a)).toMatchObject({ estado: 'erro', erro: 'servidor' })
    passar(2 * DIA_MS)
    expect(await sync(a)).toMatchObject({ estado: 'erro', erro: 'servidor' })
    const u = (await carregarTudo(a.db)).sync.ultima
    expect(Date.parse(u.erro!.em) - Date.parse(u.erro!.desde)).toBe(2 * DIA_MS)
    expect(estadoDoIndicador({ expirada: false, erro: 'servidor', online: true, ocupado: true })).toBe('erro')
    expect(estadoDoIndicador({ expirada: true, erro: 'servidor', online: false, ocupado: true })).toBe('sessao')
    servidor.controle.falha = null
    expect((await sync(a)).estado).toBe('ok')
    expect(servidor.vivos(EMAIL).some((l) => l.id === `${DIA}:morning`)).toBe(true)
  })
  it('água mudada nos dois sem se verem: junta (garrafa de um, copos do outro); sem conflito, vale a última, inclusive desmarcar (RN145)', async () => {
    await salvarAgua(a.db, DIA, { ...agua0, bottle1: true })
    passar(MIN)
    await salvarAgua(b.db, DIA, { ...agua0, half_cups: 2 })
    await sync(a)
    await sync(b)
    await sync(a)
    for (const x of [a, b]) expect((await carregarTudo(x.db)).water_logs[0]).toMatchObject({ bottle1: true, bottle2: false, half_cups: 2, total_ml: 2000 })
    expect(await substituidas(b)).toHaveLength(0)
    passar(MIN)
    await salvarAgua(b.db, DIA, { ...agua0, half_cups: 2 })
    await sync(b)
    await sync(a)
    expect((await carregarTudo(a.db)).water_logs[0]).toMatchObject({ bottle1: false, half_cups: 2 })
    // meta batida num aparelho: o XP da água aparece igual no outro, recalculado
    passar(MIN)
    await salvarAgua(a.db, DIA, { bottle1: true, bottle2: true, half_cups: 0 })
    await sync(a)
    await sync(b)
    const d = await carregarTudo(b.db)
    expect(d.water_logs[0].xp_granted).toBe(true)
    expect(d.xp_events.some((e) => e.reason === 'water')).toBe(true)
    expect(servidor.tudoComoTexto()).not.toContain('xp_granted')
  })
  it('noite feita nos dois sem rede: ficam só os gastos da noite que venceu (RN144)', async () => {
    await noite(a, [3000, 1500]) // iPhone primeiro
    passar(10 * MIN)
    await noite(b, [5000]) // Mac depois
    await sync(a)
    await sync(b)
    await sync(a)
    await sync(b)
    for (const x of [a, b]) {
      const gastos = (await carregarTudo(x.db)).expenses.filter((e) => e.checkin_id === `${DIA}:night`)
      expect(gastos.map((g) => g.amount_cents)).toEqual([5000])
    }
    expect(await retrato(a)).toEqual(await retrato(b))
    const perdidos = (await substituidas(b)).filter((v) => v.tabela === 'expenses').map((v) => v.perdeu.dados?.amount_cents).sort()
    expect(perdidos).toEqual([1500, 3000])
  })
  it('noite feita nos dois, e quem sincroniza primeiro é o que venceu: os gastos da noite que perdeu nem sobem', async () => {
    await noite(a, [3000, 1500])
    passar(10 * MIN)
    await noite(b, [5000])
    await sync(b)
    await sync(a)
    await sync(b)
    for (const x of [a, b]) {
      expect((await carregarTudo(x.db)).expenses.filter((e) => e.checkin_id === `${DIA}:night`).map((g) => g.amount_cents)).toEqual([5000])
    }
    expect(servidor.linhas(EMAIL).filter((l) => l.tabela === 'expenses' && l.dados?.checkin_id)).toHaveLength(1)
    expect((await substituidas(a)).filter((v) => v.tabela === 'expenses')).toHaveLength(2)
  })
  it('fixos: o lançamento automático nunca sobrescreve o ajuste feito no outro aparelho, e o removido não é relançado (RN152)', async () => {
    const fixo = 'fixo:2026-12:streaming'
    expect((await carregarTudo(b.db)).expenses.find((e) => e.id === fixo)?.amount_cents).toBe(2990)
    await ajustarFixo(b.db, fixo, 2000)
    await sync(b)
    // o iPhone perde o fixo localmente e o lança de novo, sozinho, com o valor original
    await a.db.delete('expenses', fixo)
    expect(await gerarFixos(a.db, DIA)).toBe(1)
    await sync(a)
    await sync(b)
    for (const x of [a, b]) expect((await carregarTudo(x.db)).expenses.filter((e) => e.id === fixo).map((e) => e.amount_cents)).toEqual([2000])
    expect(await substituidas(a)).toHaveLength(0)
    passar(MIN)
    await removerFixo(b.db, fixo)
    await sync(b)
    await sync(a)
    expect(await gerarFixos(a.db, DIA)).toBe(0)
    expect((await carregarTudo(a.db)).expenses.some((e) => e.id === fixo)).toBe(false)
    expect((await carregarTudo(a.db)).fixed_removals).toHaveLength(1)
  })
  it('configuração importada num aparelho chega ao outro com os fixos do mês lançados uma vez (RN147)', async () => {
    passar(MIN)
    await importarConfiguracao(b.db, config('Ana nova', 3500), DIA)
    await sync(b)
    const r = await sync(a)
    expect(r.mudouLocal).toBe(true)
    const d = await carregarTudo(a.db)
    expect(d.config.nome).toBe('Ana nova')
    expect(d.expenses.filter((e) => e.id.startsWith('fixo:'))).toHaveLength(1)
  })
  it('app antigo: formato mais novo na conta para o ciclo sem aplicar nem enviar nada (RN159)', async () => {
    await manha(a, 7)
    const sessao = await lerSessao(b.db)
    await b.cliente.rpc('sync_enviar', {
      p_device_id: 'Mac-futuro-0001',
      p_mudancas: [{ tabela: 'rest_days', id: DIA, dados: { day: DIA, campo_novo: 1 }, excluido: false, alterado_em: new Date().toISOString(), formato: FORMATO + 1 }],
    }, sessao!.access_token)
    const antes = servidor.linhas(EMAIL).length
    expect(await sync(a)).toMatchObject({ estado: 'app_antigo', erro: 'app_antigo', enviados: 0 })
    expect(servidor.linhas(EMAIL).length).toBe(antes)
    expect((await carregarTudo(a.db)).rest_days).toHaveLength(0)
    expect(await pendentes(a)).toBeGreaterThan(0)
  })
  it('registro recusado pelo servidor não trava os outros e fica anotado (RN171)', async () => {
    servidor.controle.recusar = (item) => ((item.dados as { category?: string } | null)?.category === 'Lazer' ? 'dados_invalidos' : null)
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: null }, { category: 'Mercado', amount_cents: 4590, note: null }])
    await manha(a, 7)
    const r = await sync(a)
    expect(r.estado).toBe('ok')
    const d = await carregarTudo(a.db)
    expect(d.sync.recusados).toHaveLength(1)
    expect(d.sync.recusados[0]).toMatchObject({ tabela: 'expenses', dia: DIA, motivo: 'dados_invalidos' })
    expect(d.sync.pendentes).toBe(0)
    expect(d.expenses.some((e) => e.category === 'Lazer')).toBe(true)
    expect(servidor.vivos(EMAIL).some((l) => l.dados?.category === 'Mercado')).toBe(true)
    expect(servidor.vivos(EMAIL).some((l) => l.dados?.category === 'Lazer')).toBe(false)
  })
  it('conta apagada em outro aparelho: este desconecta, mantém tudo e não reenvia nada sozinho (RN162)', async () => {
    await manha(a, 7)
    await sync(a)
    const sessao = await lerSessao(b.db)
    await b.cliente.rpc('sync_apagar_tudo', { p_confirmacao: 'APAGAR' }, sessao!.access_token)
    // a sessão do iPhone também caiu com a conta; se ainda valesse, a época ausente daria o mesmo resultado
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: null }])
    const r = await sync(a)
    expect(['sessao_expirada', 'conta_apagada']).toContain(r.estado)
    expect(servidor.linhas(EMAIL)).toHaveLength(0)
    expect((await carregarTudo(a.db)).checkins).toHaveLength(1)
  })
})

describe('backup com conta, apagar do servidor e o que acontece nos outros aparelhos', () => {
  let a: Aparelho
  let b: Aparelho
  beforeEach(async () => {
    a = await aparelho('iPhone')
    b = await aparelho('Mac')
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await manha(a, 7)
    await registrarGastos(a.db, DIA, [{ category: 'Lazer', amount_cents: 1200, note: null }])
    await ligar(a, { modo: 'enviar' })
    await ligar(b, { modo: 'baixar' })
    passar(MIN)
  })
  const backupDe = async (x: Aparelho) => {
    const d = await carregarTudo(x.db)
    const r = validarBackup(JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))))
    if (!r.ok) throw new Error(r.erro)
    return r
  }
  const restaurar = (x: Aparelho, r: { tabelas: object; configuracao: unknown }) => restaurarComConta(x.db, x.deps, r as never, DIA)

  it('restaurar com conta troca o aparelho, a conta e os outros aparelhos; o que esperava em outro aparelho não entra e fica guardado (RN165, RN166)', async () => {
    await salvarChaveIa(a.db, CHAVE_IA)
    const copia = await backupDe(a)
    const antes = await retrato(a)
    expect(JSON.stringify(antes)).toContain('updated_at')
    // depois do backup: o iPhone lança mais um gasto e sincroniza; o Mac, sem rede, edita a manhã e lança outro
    await registrarGastos(a.db, DIA, [{ category: 'Mercado', amount_cents: 4590, note: null }])
    await sync(a)
    await manha(b, 9)
    await registrarGastos(b.db, DIA, [{ category: 'Transporte', amount_cents: 700, note: null }])
    passar(MIN)

    expect(await restaurar(a, copia)).toBe('ok')
    // o conteúdo volta a ser o do arquivo; só a data de alteração é nova, porque restaurar é uma ação de agora
    const semData = (r: object) => JSON.stringify(r).replace(/\\"updated_at\\":\\"[^"\\]+\\"/g, '')
    expect(semData(await retrato(a))).toBe(semData(antes))
    expect(await pendentes(a)).toBe(0)
    expect((await carregarTudo(a.db)).falar.estado).not.toBe('sem_chave')
    const vivos = servidor.vivos(EMAIL)
    expect(vivos.filter((l) => l.tabela === 'expenses').map((l) => l.dados?.amount_cents).sort()).toEqual([1200, 2990])
    expect(vivos.some((l) => l.tabela === 'config')).toBe(true)

    passar(MIN)
    const r = await sync(b)
    expect(r.estado).toBe('ok')
    // a manhã editada (check-in e peso) e o gasto novo não entraram; a meta ficou igual à do backup e não conta
    expect(r.restauracao).toMatchObject({ perdidas: 3 })
    expect(await retrato(b)).toEqual(await retrato(a))
    const db = await carregarTudo(b.db)
    expect(db.sync.nota).toMatchObject({ perdidas: 3 })
    expect(db.sync.substituidas.map((v) => v.tabela).sort()).toEqual(['checkins', 'expenses', 'weights'])
    expect(db.sync.substituidas.find((v) => v.tabela === 'expenses')).toMatchObject({ motivo: 'restauracao', perdeu: { dados: { amount_cents: 700 } } })
    expect(servidor.vivos(EMAIL).some((l) => l.dados?.amount_cents === 700 || l.dados?.amount_cents === 4590)).toBe(false)
    // uma alteração feita depois da restauração sincroniza normalmente
    await registrarGastos(b.db, DIA, [{ category: 'Saúde', amount_cents: 800, note: null }])
    await sync(b)
    await sync(a)
    expect(await retrato(a)).toEqual(await retrato(b))
  })

  it('restauração que falha no servidor não muda nada, nem no aparelho nem na conta', async () => {
    const copia = await backupDe(a)
    await registrarGastos(a.db, DIA, [{ category: 'Mercado', amount_cents: 4590, note: null }])
    await sync(a)
    const [local, conta] = [await retrato(a), servidor.tudoComoTexto()]
    servidor.controle.falha = 500
    await expect(restaurar(a, copia)).rejects.toMatchObject({ tipo: 'servidor' })
    servidor.controle.falha = null
    servidor.controle.erroSql = { funcoes: ['sync_substituir_tudo'], sqlstate: SUPABASE.codigosCotaEstourada[0] }
    await expect(restaurar(a, copia)).rejects.toMatchObject({ tipo: 'cota' })
    servidor.controle.erroSql = null
    servidor.controle.offline = true
    await expect(restaurar(a, copia)).rejects.toMatchObject({ tipo: 'rede' })
    servidor.controle.offline = false
    expect(await retrato(a)).toEqual(local)
    expect(servidor.tudoComoTexto()).toBe(conta)
    expect((await sync(a)).estado).toBe('ok')
  })

  it('backup v2 com conta só troca as tabelas que traz: valores guardados e fixos removidos continuam na conta (RN165)', async () => {
    await registrarAporte(a.db, { meta_id: 'viagem', amount_cents: 5000, day: DIA, registered_day: DIA })
    await removerFixo(a.db, `fixo:${DIA.slice(0, 7)}:streaming`)
    await sync(a)
    const d = await carregarTudo(a.db)
    const { savings_deposits: _a, fixed_removals: _f, ...setes } = tabelasDe(d)
    void _a; void _f
    const v2 = validarBackup(JSON.parse(JSON.stringify({ app: 'missao-diaria', schema_version: 2, exported_at: new Date().toISOString(), tabelas: { ...setes, expenses: [] }, configuracao: d.config })))
    if (!v2.ok) throw new Error(v2.erro)
    passar(MIN)
    expect(await restaurar(a, v2)).toBe('ok')
    const vivos = servidor.vivos(EMAIL).map((l) => l.tabela)
    expect(vivos).toContain('savings_deposits')
    expect(vivos).toContain('fixed_removals')
    expect(vivos).not.toContain('expenses')
    await sync(b)
    expect(await retrato(b)).toEqual(await retrato(a))
    expect((await carregarTudo(b.db)).savings_deposits).toHaveLength(1)
  })

  it('apagar do servidor pede login recente; confirmado, a conta some, o aparelho desconecta e mantém tudo (RN161)', async () => {
    passar(11 * MIN)
    servidor.controle.pedidos.length = 0
    await expect(apagarDoServidor(a.db, a.deps)).rejects.toMatchObject({ tipo: 'login_recente' })
    expect(servidor.controle.pedidos).toHaveLength(0)
    // senha de novo: a errada não vale (e a sessão antiga continua), a certa troca a sessão por uma recente da mesma conta
    const antes = await lerSessao(a.db)
    await expect(reautenticar(a.db, a.cliente, EMAIL, 'senha-errada', Date.now())).rejects.toMatchObject({ tipo: 'credencial' })
    expect(await lerSessao(a.db)).toEqual(antes)
    // login de outra conta também não vale como confirmação
    await expect(reautenticar(a.db, a.cliente, 'bia@exemplo.com', SENHA, Date.now())).rejects.toMatchObject({ tipo: 'credencial' })
    expect(await lerSessao(a.db)).toEqual(antes)
    await reautenticar(a.db, a.cliente, EMAIL, SENHA, Date.now())
    expect((await carregarTudo(a.db)).sync.entrouEm).toBe(Date.now())
    await manha(a, 8) // alteração esperando na hora de apagar
    const local = await retrato(a)
    expect(await apagarDoServidor(a.db, a.deps)).toEqual({ contaApagada: true })
    expect(servidor.linhas(EMAIL)).toHaveLength(0)
    expect(await retrato(a)).toEqual(local)
    const d = await carregarTudo(a.db)
    expect(d.sync).toMatchObject({ conta: null, vinculada: false, nota: null })
    expect(await lerSessao(a.db)).toBeNull()
    servidor.controle.pedidos.length = 0
    expect((await sync(a)).estado).toBe('sem_conta')
    expect(servidor.controle.pedidos).toHaveLength(0)
  })

  it('o servidor também pode exigir o login recente: o erro dele pede a senha de novo, nada é apagado, e com a senha confirmada o apagamento conclui', async () => {
    servidor.controle.loginRecente = { funcoes: ['sync_apagar_tudo'], ms: 10 * MIN, sqlstate: SUPABASE.codigosLoginRecente[0] }
    // o relógio do aparelho diz "recente", mas para o servidor a sessão já é antiga
    agoraServidor += 11 * MIN
    await expect(apagarDoServidor(a.db, a.deps)).rejects.toMatchObject({ tipo: 'login_recente', codigo: SUPABASE.codigosLoginRecente[0] })
    expect(servidor.vivos(EMAIL).length).toBeGreaterThan(0)
    expect((await carregarTudo(a.db)).sync.conta).toBe(EMAIL)
    await reautenticar(a.db, a.cliente, EMAIL, SENHA, Date.now())
    expect(await apagarDoServidor(a.db, a.deps)).toEqual({ contaApagada: true })
    expect(servidor.linhas(EMAIL)).toHaveLength(0)
  })

  it('falha no meio do apagamento: a conta continua conectada e repetir conclui (RN163)', async () => {
    servidor.controle.falha = 503
    await expect(apagarDoServidor(a.db, a.deps)).rejects.toMatchObject({ tipo: 'servidor' })
    expect((await carregarTudo(a.db)).sync).toMatchObject({ conta: EMAIL, vinculada: true })
    servidor.controle.falha = null
    expect(await apagarDoServidor(a.db, a.deps)).toEqual({ contaApagada: true })
    expect(servidor.linhas(EMAIL)).toHaveLength(0)
  })

  it('o servidor apaga os registros mas não consegue remover o e-mail: o aparelho desconecta e avisa a diferença', async () => {
    servidor.controle.semPermissaoNoAuth = true
    expect(await apagarDoServidor(a.db, a.deps)).toEqual({ contaApagada: false })
    expect(servidor.linhas(EMAIL)).toHaveLength(0)
    expect((await carregarTudo(a.db)).sync.conta).toBeNull()
  })

  it('outro aparelho com alterações esperando, depois do apagamento: desconecta, mantém tudo e o servidor continua vazio (RN162)', async () => {
    servidor.controle.jwtSobreviveAoApagar = true
    await manha(b, 9)
    await registrarGastos(b.db, DIA, [{ category: 'Transporte', amount_cents: 700, note: null }])
    const local = await retrato(b)
    await apagarDoServidor(a.db, a.deps)
    const r = await sync(b)
    expect(r.estado).toBe('conta_apagada')
    expect(await retrato(b)).toEqual(local)
    expect(servidor.linhas(EMAIL)).toHaveLength(0)
    expect((await carregarTudo(b.db)).sync).toMatchObject({ conta: null, vinculada: false, nota: 'conta_apagada' })
    servidor.controle.pedidos.length = 0
    await registrarGastos(b.db, DIA, [{ category: 'Saúde', amount_cents: 800, note: null }])
    expect((await sync(b)).estado).toBe('sem_conta')
    expect(servidor.controle.pedidos).toHaveLength(0)
  })

  it('se a sessão do outro aparelho caiu junto com a conta, ele fica em "sessão expirada" sem perder nada, e entrar de novo é recusado como credencial', async () => {
    await manha(b, 9)
    await apagarDoServidor(a.db, a.deps)
    expect((await sync(b)).estado).toBe('sessao_expirada')
    expect(servidor.linhas(EMAIL)).toHaveLength(0)
    expect((await carregarTudo(b.db)).checkins[0].sleep_hours).toBe(9)
    // com senha, o servidor não distingue conta apagada de senha errada
    await expect(entrar(b.db, b.cliente, EMAIL, SENHA, Date.now())).rejects.toMatchObject({ tipo: 'credencial' })
    expect((await carregarTudo(b.db)).checkins[0].sleep_hours).toBe(9)
  })

  it('conta não liberada e cota estourada: erro próprio, registros salvos no aparelho e a fila esperando', async () => {
    await registrarGastos(a.db, DIA, [{ category: 'Mercado', amount_cents: 4590, note: null }])
    for (const [sqlstate, erro] of [[SUPABASE.codigosContaNaoLiberada[0], 'nao_liberada'], [SUPABASE.codigosCotaEstourada[0], 'cota']] as const) {
      servidor.controle.erroSql = { funcoes: ['sync_enviar'], sqlstate }
      expect(await sync(a)).toMatchObject({ estado: 'erro', erro, enviados: 0 })
      expect((await carregarTudo(a.db)).sync.ultima.erro?.tipo).toBe(erro)
      expect(await pendentes(a)).toBe(1)
    }
    servidor.controle.erroSql = null
    expect(await sync(a)).toMatchObject({ estado: 'ok', enviados: 1 })
  })

  it('sair sem rede limpa a sessão local e avisa que a revogação no servidor ficou pendente', async () => {
    servidor.controle.offline = true
    expect(await sair(a.db, a.cliente, { online: false })).toEqual({ revogada: false })
    expect(await lerSessao(a.db)).toBeNull()
    expect((await carregarTudo(a.db)).sync).toMatchObject({ conta: null, nota: 'revogacao_pendente' })
    expect((await carregarTudo(a.db)).checkins).toHaveLength(1)
    // com rede aparente e servidor mudo, o resultado é o mesmo; com rede, a sessão é encerrada lá
    expect(await sair(b.db, b.cliente)).toEqual({ revogada: false })
    servidor.controle.offline = false
    const c = await aparelho('iPad')
    await ligar(c, { modo: 'baixar' })
    const token = (await lerSessao(c.db))!.access_token
    expect(await sair(c.db, c.cliente)).toEqual({ revogada: true })
    await expect(c.cliente.rpc('sync_receber', { p_cursor: 0 }, token)).rejects.toMatchObject({ tipo: 'sessao' })
  })
})

describe('validação do que chega do servidor', () => {
  let a: Aparelho
  let b: Aparelho
  beforeEach(async () => {
    a = await aparelho('iPhone')
    b = await aparelho('Mac')
    await ligar(a)
    await ligar(b)
    passar(MIN)
  })
  const injetar = async (itens: { tabela: string; id: string; dados: unknown }[]) => {
    const sessao = await lerSessao(b.db)
    await b.cliente.rpc('sync_enviar', {
      p_device_id: 'Mac-estranho-0001', p_mudancas: itens.map((i) => ({ ...i, excluido: false, alterado_em: new Date().toISOString(), formato: FORMATO })),
    }, sessao!.access_token)
  }

  it('metas 4 a 6 e área desconhecida chegam e são guardadas; área fora do formato e posição 7 são recusadas sem derrubar o lote (CA358, CA371, EM13, EM14)', async () => {
    const meta = (pos: number, area: unknown) => ({ id: `${DIA}:${pos}`, day: DIA, position: pos, title: `Meta ${pos}`, area_slug: area, done: false })
    await injetar([
      { tabela: 'goals', id: `${DIA}:4`, dados: meta(4, 'reuniao') },
      { tabela: 'goals', id: `${DIA}:6`, dados: meta(6, 'minha-zz99zz99') },
      { tabela: 'goals', id: `${DIA}:5`, dados: meta(5, 'Reunião!') },
      { tabela: 'goals', id: `${DIA}:7`, dados: meta(7, 'trabalho') },
    ])
    expect(await sync(a)).toMatchObject({ estado: 'ok', invalidos: 2 })
    const d = await carregarTudo(a.db)
    expect(d.goals.map((g) => [g.position, g.area_slug]).sort()).toEqual([[4, 'reuniao'], [6, 'minha-zz99zz99']])
    // editar só o título mantém a área que o aparelho ainda não conhece
    await salvarManha(a.db, { day: DIA, pesoKg: null, sleepHours: null, energy: null, goals: [
      { title: '', area_slug: 'trabalho' }, { title: '', area_slug: 'trabalho' }, { title: '', area_slug: 'trabalho' },
      { title: 'Meta 4', area_slug: 'reuniao' }, { title: '', area_slug: 'trabalho' }, { title: 'Meta 6 editada', area_slug: 'minha-zz99zz99' },
    ] })
    expect((await carregarTudo(a.db)).goals.find((g) => g.position === 6)).toMatchObject({ title: 'Meta 6 editada', area_slug: 'minha-zz99zz99' })
  })
  it('tudo o que o app novo envia sai no formato 6, que o app antigo (formato 5) recusa antes de aplicar (CA374, RN350)', async () => {
    expect(FORMATO).toBe(7)
    await manha(a, 7)
    await sync(a)
    const enviadas = servidor.linhas(EMAIL)
    expect(enviadas.length).toBeGreaterThan(0)
    expect(enviadas.every((l) => l.formato === 7)).toBe(true)
    // a mesma regra do ciclo (`formato > FORMATO`) vista por um aparelho de formato 5
    expect(enviadas.some((l) => l.formato > 5)).toBe(true)
  })
  it('registro fora das regras é descartado e contado, sem derrubar o lote; campo desconhecido não é gravado', async () => {
    const gasto = { day: DIA, category: 'Lazer', amount_cents: 1200, note: null, checkin_id: null }
    await injetar([
      { tabela: 'expenses', id: 'g-bom', dados: { ...gasto, id: 'g-bom', campo_estranho: '<img src=x onerror=alert(1)>' } },
      { tabela: 'expenses', id: 'g-negativo', dados: { ...gasto, id: 'g-negativo', amount_cents: -5 } },
      { tabela: 'expenses', id: 'g-nota', dados: { ...gasto, id: 'g-nota', note: { texto: 'objeto no lugar de texto' } } },
      { tabela: 'expenses', id: 'g-outro-id', dados: { ...gasto, id: 'g-diferente' } },
      { tabela: 'checkins', id: `${DIA}:morning`, dados: { id: `${DIA}:morning`, day: DIA, kind: 'morning', sleep_hours: 7, sleep_quality: 'boa', energy: 3, diet_score: null } },
      { tabela: 'water_logs', id: DIA, dados: { day: DIA, bottle1: true, bottle2: false, half_cups: 2, total_ml: 999999, xp_granted: true } },
      { tabela: 'rest_days', id: DIA, dados: { day: '2026-13-45' } },
    ])
    const r = await sync(a)
    expect(r).toMatchObject({ estado: 'ok', invalidos: 5 })
    const d = await carregarTudo(a.db)
    expect(d.expenses.map((e) => e.id)).toEqual(['g-bom'])
    expect(JSON.stringify(d.expenses)).not.toContain('campo_estranho')
    expect(d.checkins).toHaveLength(0)
    expect(d.rest_days).toHaveLength(0)
    // o derivado é recalculado aqui, nunca aceito como veio
    expect(d.water_logs[0].total_ml).toBe(2000)
    expect(d.sync.invalidos).toBe(5)
    // o cursor andou: a próxima rodada não tropeça nos mesmos registros
    expect(await sync(a)).toMatchObject({ estado: 'ok', recebidos: 0, invalidos: 0 })
  })

  it('resposta fora do contrato para o ciclo sem gravar nada, e item sem a forma mínima é só descartado', async () => {
    await injetar([{ tabela: 'rest_days', id: DIA, dados: { day: DIA } }])
    let trocar: ((corpo: Record<string, unknown>) => unknown) | null = null
    const cliente = criarCliente({
      url: URL_FALSA, chave: 'chave-publica-ficticia',
      fetch: async (entrada, init) => {
        const resposta = await servidor.fetch(entrada, init)
        if (!trocar || !entrada.endsWith('/sync_receber')) return resposta
        return new Response(JSON.stringify(trocar(await resposta.json() as Record<string, unknown>)), { status: 200 })
      },
    })
    const deps = { ...a.deps, cliente }
    for (const estrago of [
      (c: Record<string, unknown>) => ({ ...c, cursor: '12' }),
      (c: Record<string, unknown>) => ({ ...c, cursor: -1 }),
      (c: Record<string, unknown>) => ({ ...c, registros: 'nenhum' }),
      (c: Record<string, unknown>) => ({ ...c, tem_mais: true, cursor: 0, registros: [] }),
      (c: Record<string, unknown>) => ({ ...c, epoca: 'nova' }),
      () => [],
    ]) {
      trocar = estrago
      expect(await sincronizar(a.db, deps)).toMatchObject({ estado: 'erro', erro: 'invalido', recebidos: 0 })
      expect((await carregarTudo(a.db)).rest_days).toHaveLength(0)
    }
    trocar = (c) => ({ ...c, registros: [null, 'texto', { tabela: 'rest_days' }, { tabela: 'rest_days', id: DIA, excluido: false, alterado_em: 'ontem', device_id: 'x', formato: 4, dados: {} }, ...(c.registros as unknown[])] })
    expect(await sincronizar(a.db, deps)).toMatchObject({ estado: 'ok', invalidos: 4 })
    expect((await carregarTudo(a.db)).rest_days).toHaveLength(1)
  })

  it('o caractere nulo não viaja: sem ele o servidor não recusa o lote inteiro', () => {
    const ida = paraRemoto('expenses', { id: 'g1', day: DIA, category: 'Lazer', amount_cents: 100, note: 'Cine\u0000ma', checkin_id: null, updated_at: 'x', sobra: 1 })
    expect(ida).toEqual({ id: 'g1', day: DIA, category: 'Lazer', amount_cents: 100, note: 'Cinema', checkin_id: null, updated_at: 'x' })
    expect(JSON.stringify(paraRemoto('config', { nome: 'A\u0000na', areas: [{ nome: 'Tre\u0000ino' }] }))).toBe('{"nome":"Ana","areas":[{"nome":"Treino"}]}')
  })

  it('"Versões substituídas" tem teto de tamanho e de idade', () => {
    const versao = (i: number, em: string) => ({ chave: `c${i}`, em }) as never
    const muitas = Array.from({ length: MAXIMO_VERSOES + 20 }, (_, i) => versao(i, new Date(T0).toISOString()))
    const podadas = podarVersoes([versao(-1, new Date(T0 - 31 * DIA_MS).toISOString()), ...muitas], T0)
    expect(podadas).toHaveLength(MAXIMO_VERSOES)
    expect((podadas[podadas.length - 1] as { chave: string }).chave).toBe(`c${MAXIMO_VERSOES + 19}`)
  })
})

describe('o que nunca sai do aparelho', () => {
  it('a chave da IA e a sessão ficam fora do backup e fora da sincronização (RN114, RN164, RN174)', async () => {
    const a = await aparelho('iPhone')
    await salvarChaveIa(a.db, CHAVE_IA)
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await manha(a, 7)
    await ligar(a, { modo: 'enviar' })
    const b = await aparelho('Mac')
    await ligar(b, { modo: 'baixar' })
    passar(MIN)
    await manha(b, 8)
    await sync(b)
    await sync(a)
    const sessao = await lerSessao(a.db)
    expect(sessao?.access_token).toBeTruthy()
    const d = await carregarTudo(a.db)
    const backup = JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))
    const telas = JSON.stringify(d)
    const noServidor = servidor.tudoComoTexto()
    for (const segredo of [CHAVE_IA, sessao!.access_token, sessao!.refresh_token]) {
      expect(backup).not.toContain(segredo)
      expect(noServidor).not.toContain(segredo)
    }
    expect(telas).not.toContain(sessao!.access_token)
    expect(telas).not.toContain(sessao!.refresh_token)
    expect(telas).not.toContain(CHAVE_IA)
    for (const proibido of [EMAIL, 'sync_', 'substituidas', 'ia_chave']) expect(backup).not.toContain(proibido)
    expect(noServidor).not.toContain('ia_')
    expect(noServidor).not.toContain('ultimo_export')
    // o outro aparelho continua sem chave e o "último backup" de cada um é o dele
    expect((await carregarTudo(b.db)).falar.estado).toBe('sem_chave')
    expect((await carregarTudo(a.db)).falar.estado).not.toBe('sem_chave')
    expect(new Set(servidor.linhas(EMAIL).map((l) => l.tabela)).has('xp_events')).toBe(false)
  })
  it('o erro de uma chamada não carrega token nem conteúdo', async () => {
    const a = await aparelho('iPhone')
    await ligar(a)
    const sessao = await lerSessao(a.db)
    servidor.controle.falha = 500
    const e = await a.cliente.rpc('sync_receber', { p_cursor: 0, p_limite: 1 }, sessao!.access_token).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(ErroHttp)
    expect(JSON.stringify(e) + String(e)).not.toContain(sessao!.access_token)
  })
})

describe('eventos da agenda na sincronização', () => {
  const SERIE = { title: 'Treino', area_slug: 'treino' as const, day: DIA, start: '20:00', duration_min: 105, note: null, weekdays: [1, 3, 5], until: '2027-03-02' }
  let a: Aparelho
  let b: Aparelho
  /** Liga os dois aparelhos; `com002` diz se o servidor já conhece a tabela `events` (migração 002). */
  async function ligarOsDois(com002: boolean) {
    servidor = criarServidorFalso({ agora: () => agoraServidor, senha: SENHA, liberados: [EMAIL], tabelasExtras: com002 ? ['events'] : [] })
    a = await aparelho('iPhone')
    b = await aparelho('Mac')
    await ligar(a)
    await ligar(b)
    passar(MIN)
  }
  const eventos = async (x: Aparelho) => (await carregarTudo(x.db)).events

  it('evento criado num aparelho chega no outro; apagar também viaja; nenhum XP muda (CA242, RN231)', async () => {
    await ligarOsDois(true)
    await manha(b, 8)
    await sync(b)
    const xpAntes = (await carregarTudo(b.db)).xp_events
    await salvarEvento(a.db, 'e1', { ...SERIE, weekdays: [], until: null, title: 'Reunião', area_slug: 'trabalho' })
    await salvarEvento(a.db, 's1', SERIE)
    await apagarOcorrencia(a.db, 's1', '2026-12-11')
    expect(await sync(a)).toMatchObject({ estado: 'ok' })
    expect(servidor.linhas(EMAIL).filter((l) => l.tabela === 'events').map((l) => [l.id, l.formato])).toEqual([['e1', FORMATO], ['s1', FORMATO]])
    expect(await sync(b)).toMatchObject({ estado: 'ok', mudouLocal: true })
    expect(await eventos(b)).toEqual(await eventos(a))
    expect((await eventos(b)).find((e) => e.id === 's1')?.exceptions).toEqual({ '2026-12-11': { deleted: true } })
    expect((await carregarTudo(b.db)).xp_events).toEqual(xpAntes)
    expect(await pendentes(b)).toBe(0)
    passar(MIN)
    await apagarEvento(b.db, 'e1')
    await sync(b)
    await sync(a)
    expect((await eventos(a)).map((e) => e.id)).toEqual(['s1'])
  })
  it('a mesma série alterada nos dois sem rede: vence a última, inteira, e a outra fica em "Versões substituídas" (CA242, RN229)', async () => {
    await ligarOsDois(true)
    await salvarEvento(a.db, 's1', SERIE)
    await sync(a)
    await sync(b)
    passar(MIN)
    await apagarOcorrencia(a.db, 's1', '2026-12-11')
    passar(15 * MIN)
    await salvarEvento(b.db, 's1', { ...SERIE, title: 'Academia' })
    await sync(b)
    const r = await sync(a)
    expect(r.conflitos).toBeGreaterThan(0)
    await sync(b)
    for (const x of [a, b]) expect(await eventos(x)).toMatchObject([{ id: 's1', title: 'Academia', exceptions: {} }])
    const [v] = (await substituidas(a)).filter((s) => s.tabela === 'events')
    expect(v).toMatchObject({ id: 's1', perdeu: { aparelho: 'iPhone', dados: { title: 'Treino' } }, ficou: { aparelho: 'Mac', dados: { title: 'Academia' } } })
    expect(rotuloDaVersao(v)).toBe('Evento')
    expect(resumoDoConteudo('events', v.perdeu.dados)).toBe('Treino, 07/12, 20:00, repete')
    expect((await carregarTudo(a.db)).sync.novosConflitos).toBeGreaterThan(0)
  })
  it('evento recebido fora das regras é descartado e contado, e campo desconhecido não é gravado (CA242)', async () => {
    await ligarOsDois(true)
    const bom = { id: 'bom', ...SERIE, exceptions: {}, ics_uid: null, ics_edited: false, created_at: '2026-12-07T12:00:00.000Z' }
    const sessao = await lerSessao(b.db)
    const itens = [
      { tabela: 'events', id: 'bom', dados: { ...bom, campo_estranho: '<img src=x>', exceptions: { '2026-12-09': { deleted: true, lixo: 1 } } } },
      { tabela: 'events', id: 'dias', dados: { ...bom, id: 'dias', weekdays: [5, 1] } },
      { tabela: 'events', id: 'longo', dados: { ...bom, id: 'longo', duration_min: 2000 } },
      { tabela: 'events', id: 'outro', dados: { ...bom, id: 'diferente' } },
    ]
    await b.cliente.rpc('sync_enviar', {
      p_device_id: 'Mac-estranho-0001', p_mudancas: itens.map((i) => ({ ...i, excluido: false, alterado_em: new Date().toISOString(), formato: FORMATO })),
    }, sessao!.access_token)
    expect(await sync(a)).toMatchObject({ estado: 'ok', invalidos: 3 })
    const lista = await eventos(a)
    expect(lista.map((e) => e.id)).toEqual(['bom'])
    expect(JSON.stringify(lista)).not.toMatch(/campo_estranho|lixo/)
    expect((await carregarTudo(a.db)).xp_events).toEqual([])
  })
  it('servidor sem a migração 002: o evento é recusado, fica no aparelho e no backup, e o resto sincroniza (CA245)', async () => {
    await ligarOsDois(false)
    await salvarEvento(a.db, 'e1', { ...SERIE, weekdays: [], until: null })
    await manha(a, 7)
    expect(await sync(a)).toMatchObject({ estado: 'ok' })
    const d = await carregarTudo(a.db)
    expect(d.sync.recusados).toMatchObject([{ tabela: 'events', motivo: 'tabela_desconhecida' }])
    expect(d.events.map((e) => e.id)).toEqual(['e1'])
    expect(montarBackup(tabelasDe(d), new Date(), d.config).tabelas.events).toHaveLength(1)
    expect(servidor.linhas(EMAIL).some((l) => l.tabela === 'events')).toBe(false)
    expect(servidor.linhas(EMAIL).some((l) => l.tabela === 'checkins')).toBe(true)
    await sync(b)
    expect((await carregarTudo(b.db)).checkins).toHaveLength(1)
    expect(await eventos(b)).toEqual([])
  })
  it('recusado por tabela desconhecida sobe sozinho depois que a migração 002 é aplicada, sem editar nada', async () => {
    await ligarOsDois(false)
    await salvarEvento(a.db, 'e1', { ...SERIE, weekdays: [], until: null })
    await sync(a)
    const enviosAntes = servidor.controle.pedidos.filter((p) => p.caminho.endsWith('sync_enviar')).length
    // sem a migração, cada ciclo tenta uma vez, é recusado de novo e continua listado
    expect(await sync(a)).toMatchObject({ estado: 'ok', enviados: 0 })
    expect(servidor.controle.pedidos.filter((p) => p.caminho.endsWith('sync_enviar')).length - enviosAntes).toBe(1)
    expect((await carregarTudo(a.db)).sync).toMatchObject({ recusados: [{ tabela: 'events', id: 'e1', motivo: 'tabela_desconhecida' }], pendentes: 0 })
    const carimbo = (await eventos(a))[0].updated_at
    servidor.controle.tabelas.push('events')
    passar(MIN)
    expect(await sync(a)).toMatchObject({ estado: 'ok', enviados: 1 })
    const d = await carregarTudo(a.db)
    expect(d.sync.recusados).toEqual([])
    expect(d.sync.pendentes).toBe(0)
    expect(d.events[0].updated_at).toBe(carimbo)
    expect(servidor.vivos(EMAIL).filter((l) => l.tabela === 'events').map((l) => [l.id, l.alterado_em])).toEqual([['e1', carimbo]])
    await sync(b)
    expect((await eventos(b)).map((e) => e.id)).toEqual(['e1'])
  })
  it('recusado por tabela desconhecida e apagado aqui não é reenviado e sai do aviso', async () => {
    await ligarOsDois(false)
    await salvarEvento(a.db, 'e1', { ...SERIE, weekdays: [], until: null })
    await sync(a)
    passar(MIN)
    await apagarEvento(a.db, 'e1')
    servidor.controle.tabelas.push('events')
    expect(await sync(a)).toMatchObject({ estado: 'ok' })
    expect((await carregarTudo(a.db)).sync).toMatchObject({ recusados: [], pendentes: 0 })
    expect(servidor.vivos(EMAIL).some((l) => l.tabela === 'events')).toBe(false)
    await sync(b)
    expect(await eventos(b)).toEqual([])
  })
  it('recusado por outro motivo não volta para a fila sozinho', async () => {
    await ligarOsDois(true)
    servidor.controle.recusar = (item) => (item.tabela === 'events' ? 'dados_invalidos' : null)
    await salvarEvento(a.db, 'e1', { ...SERIE, weekdays: [], until: null })
    await sync(a)
    servidor.controle.recusar = null
    expect(await sync(a)).toMatchObject({ estado: 'ok', enviados: 0 })
    expect((await carregarTudo(a.db)).sync).toMatchObject({ recusados: [{ tabela: 'events', motivo: 'dados_invalidos' }], pendentes: 0 })
    expect(servidor.linhas(EMAIL).some((l) => l.tabela === 'events')).toBe(false)
  })
})

describe('entradas extras e me devem entre dois aparelhos (Adendo 3, revisão de segurança)', () => {
  let a: Aparelho
  let b: Aparelho
  const bolsoDe = async (x: Aparelho) => (await carregarTudo(x.db)).config.bolso!
  const entrada = (x: Aparelho, descricao: string) => salvarEntrada(x.db, { valor: '100,00', descricao, tipo: 'venda', dia: DIA }, null, DIA)
  beforeEach(async () => {
    a = await aparelho('iPhone')
    b = await aparelho('Mac')
    await importarConfiguracao(a.db, config('Ana'), DIA)
    await ligar(a, { modo: 'enviar' })
    await ligar(b, { modo: 'baixar' })
    passar(MIN)
  })

  it('cada aparelho cria a sua sem ver o outro: as duas ficam nos dois, sem conflito, nos dois sentidos', async () => {
    await entrada(a, 'Venda da bicicleta')
    passar(MIN)
    await entrada(b, 'Venda do sofá')
    await salvarMeDevem(b.db, { quem: 'Irmão', valor: '50,00', desde: DIA, nota: '' }, null, DIA)
    await sync(a)
    // o Mac gravou depois e vence o documento, mas traz a entrada do iPhone junto
    const rb = await sync(b)
    await sync(a)
    for (const x of [a, b]) {
      const bolso = await bolsoDe(x)
      expect(bolso.entradas_extras?.map((e) => e.descricao).sort()).toEqual(['Venda da bicicleta', 'Venda do sofá'])
      expect(bolso.me_devem?.map((m) => m.quem)).toEqual(['Irmão'])
    }
    expect(rb.conflitos).toBe(0)
    expect((await substituidas(b)).filter((v) => v.tabela === 'config')).toHaveLength(0)
    expect(await retrato(a)).toEqual(await retrato(b))
    expect(await pendentes(a)).toBe(0)
    expect(await pendentes(b)).toBe(0)
  })
  it('o aparelho que perde o documento também não perde a sua entrada', async () => {
    await entrada(b, 'Venda do sofá')
    passar(MIN)
    await entrada(a, 'Venda da bicicleta')
    await sync(b)
    // o iPhone gravou depois e vence; o Mac, sem pendência, recebe a junção
    await sync(a)
    await sync(b)
    expect((await bolsoDe(b)).entradas_extras?.map((e) => e.descricao).sort()).toEqual(['Venda da bicicleta', 'Venda do sofá'])
    expect(await retrato(a)).toEqual(await retrato(b))
  })
  it('apagado num aparelho não volta pelo outro, desatualizado, que gravou a configuração depois', async () => {
    const r = await entrada(a, 'Venda da bicicleta')
    if (r.estado !== 'ok' || !r.depois) throw new Error(r.estado)
    await sync(a)
    await sync(b)
    passar(MIN)
    const noMac = (await bolsoDe(b)).entradas_extras![0]
    expect((await apagarEntrada(b.db, noMac)).estado).toBe('ok')
    await sync(b)
    // o iPhone ainda tinha a entrada e grava outra coisa na configuração antes de receber
    passar(MIN)
    await entrada(a, 'Venda do sofá')
    await sync(a)
    await sync(b)
    for (const x of [a, b]) expect((await bolsoDe(x)).entradas_extras?.map((e) => e.descricao)).toEqual(['Venda do sofá'])
    expect((await bolsoDe(a)).apagados).toEqual([{ lista: 'entradas', id: r.depois.id, em: expect.any(String) }])
    expect(await retrato(a)).toEqual(await retrato(b))
  })
})
