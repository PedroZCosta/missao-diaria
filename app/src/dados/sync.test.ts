import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  abrirBanco, ajustarFixo, alternarFolga, carregarTudo, desfazerAporte, gerarFixos, importarConfiguracao, importarTabelas, registrarAporte,
  registrarGastos, removerFixo, removerGastoAvulso, salvarAgua, salvarChaveIa, salvarManha, salvarNoite, tabelasDe, type Banco,
} from './banco'
import { usarVersao } from './banco-sync'
import { entrar, lerSessao, sair, tokenValido } from './sessao'
import { confirmarPrimeira, desistirDaPrimeira, sincronizar, sondarPrimeira, type Deps, type EscolhaPrimeira } from './sync'
import { configDoBuild, criarCliente, ErroHttp, type ClienteSync } from './sync-http'
import { criarServidorFalso, type ServidorFalso } from './teste/servidor-falso'
import { montarBackup, validarArquivoConfiguracao } from '../dominio/backup'
import { estadoDoIndicador, FORMATO, normalizarEmail, soDigitos } from '../dominio/sync'

// Tudo fictício: e-mails, endereço do servidor, chaves e valores.
const URL_FALSA = 'https://sincronizacao.exemplo.invalid'
const EMAIL = 'ana@exemplo.com'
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
  await a.cliente.pedirCodigo(email)
  return entrar(a.db, a.cliente, email, '123456', Date.now())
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
  servidor = criarServidorFalso({ agora: () => agoraServidor, liberados: [EMAIL, 'bia@exemplo.com'] })
})
afterEach(() => vi.useRealTimers())

describe('sem conta e sem configuração do servidor', () => {
  it('sem as variáveis de build não existe servidor configurado', () => {
    expect(configDoBuild({})).toBeNull()
    expect(configDoBuild({ VITE_SUPABASE_URL: URL_FALSA })).toBeNull()
    expect(configDoBuild({ VITE_SUPABASE_URL: `${URL_FALSA}/`, VITE_SUPABASE_KEY: 'chave-publica-ficticia' })).toEqual({ url: URL_FALSA, chave: 'chave-publica-ficticia' })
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
  it('e-mail é normalizado ou recusado sem chamada, e o código colado fica só com os dígitos', () => {
    expect(normalizarEmail(' Fulano@Exemplo.com ')).toBe('fulano@exemplo.com')
    expect(normalizarEmail('fulano')).toBeNull()
    expect(normalizarEmail('a b@c.com')).toBeNull()
    expect(normalizarEmail(`${'a'.repeat(250)}@b.com`)).toBeNull()
    expect(soDigitos('123 456')).toBe('123456')
    expect(soDigitos('12-34\n56 78')).toBe('123456')
  })
  it('código errado é recusado, o certo cria a sessão, e e-mail não liberado se comporta igual ao liberado', async () => {
    const a = await aparelho('iPhone')
    await a.cliente.pedirCodigo(EMAIL)
    await expect(entrar(a.db, a.cliente, EMAIL, '000000', Date.now())).rejects.toMatchObject({ tipo: 'codigo' })
    expect(await lerSessao(a.db)).toBeNull()
    const s = await entrar(a.db, a.cliente, EMAIL, '123456', Date.now())
    expect(s).toMatchObject({ email: EMAIL, user_id: servidor.idDe(EMAIL) })
    await expect(a.cliente.pedirCodigo('estranho@exemplo.com')).resolves.toBeUndefined()
    await expect(a.cliente.verificarCodigo('estranho@exemplo.com', '123456')).rejects.toMatchObject({ tipo: 'codigo' })
  })
  it('limite de envio, servidor fora e falta de rede viram erros distintos, sem texto do servidor', async () => {
    const a = await aparelho('iPhone')
    servidor.controle.limiteDeEnvio = true
    await expect(a.cliente.pedirCodigo(EMAIL)).rejects.toMatchObject({ tipo: 'limite', status: 429, esperaSeg: 180 })
    servidor.controle.limiteDeEnvio = false
    servidor.controle.falha = 503
    await expect(a.cliente.pedirCodigo(EMAIL)).rejects.toMatchObject({ tipo: 'servidor' })
    servidor.controle.falha = null
    servidor.controle.offline = true
    const erro = await a.cliente.pedirCodigo(EMAIL).catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ErroHttp)
    expect((erro as ErroHttp).tipo).toBe('rede')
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
    expect((await carregarTudo(a.db)).sync.nota).toMatchObject({ perdidas: 1 })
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
  })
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
