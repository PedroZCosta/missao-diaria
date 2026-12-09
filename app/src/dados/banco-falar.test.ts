import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirBanco, aceitarPerguntar, aceitarPerguntarBolso, apagarChaveIa, carregarTudo, importarConfiguracao, importarTabelas, lerChaveIa, marcarChaveIa, registrarGastos, removerGastoAvulso,
  salvarChaveIa, salvarManha, salvarNoite, tabelasDe, VERSAO_BANCO, type Banco,
} from './banco'
import { montarBackup, validarBackup } from '../dominio/backup'
import { resumoDoMes } from '../dominio/bolso'
import { CONFIG } from '../dominio/config'
import { personalizacaoPadrao } from '../dominio/personalizacao'
import { somaXp } from '../dominio/xp'

let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`teste-falar-${n++}`)
})
const DIA = '2026-12-07'
const CHAVE = 'chave-ficticia-de-teste-9f2K' // fictícia: nenhuma chave real entra no repositório
const aguaVazia = { bottle1: false, bottle2: false, half_cups: 0 }
/** Restaurar carimba tudo de novo: a comparação de conteúdo ignora `updated_at`. */
const semCarimbo = (t: object) => JSON.parse(JSON.stringify(t, (k, v) => (k === 'updated_at' ? undefined : v)))

describe('chave do Falar (RN64 a RN68, RN72)', () => {
  it('sem chave, o Falar está desligado', async () => {
    expect((await carregarTudo(db)).falar).toEqual({ estado: 'sem_chave', final: '', testadaEm: null, avisoAceito: null, perguntarAceito: null, perguntarBolsoAceito: null, vozAceita: null })
    expect(await lerChaveIa(db)).toBeNull()
  })
  it('guardar deixa a chave como não testada e registra o aceite do aviso uma vez só (CA104, CA105)', async () => {
    await salvarChaveIa(db, CHAVE)
    const a = (await carregarTudo(db)).falar
    expect(a).toMatchObject({ estado: 'nao_testada', final: '9f2K', testadaEm: null })
    expect(a.avisoAceito).toBeTruthy()
    await salvarChaveIa(db, 'outra-chave-ficticia-de-teste-0002')
    const b = (await carregarTudo(db)).falar
    expect(b.avisoAceito).toBe(a.avisoAceito)
    expect(b.final).toBe('0002')
  })
  it('as telas nunca recebem a chave inteira: só os 4 últimos caracteres (CA97)', async () => {
    await salvarChaveIa(db, CHAVE)
    expect(JSON.stringify(await carregarTudo(db))).not.toContain(CHAVE)
    expect(await lerChaveIa(db)).toBe(CHAVE)
  })
  it('o teste marca ativa com data, e a recusa durante o uso marca recusada (CA94, CA95, CA128)', async () => {
    await salvarChaveIa(db, CHAVE)
    await marcarChaveIa(db, 'ativa')
    const a = (await carregarTudo(db)).falar
    expect(a.estado).toBe('ativa')
    expect(Number.isNaN(Date.parse(a.testadaEm!))).toBe(false)
    await marcarChaveIa(db, 'recusada')
    expect((await carregarTudo(db)).falar.estado).toBe('recusada')
  })
  it('chave do provedor anterior guardada no aparelho aparece como recusada, sem quebrar a leitura e sem apagar nada', async () => {
    const antiga = 'sk-ant-ficticia-0000000000000000'
    await salvarChaveIa(db, antiga)
    await marcarChaveIa(db, 'ativa')
    expect((await carregarTudo(db)).falar).toMatchObject({ estado: 'recusada', final: '0000', testadaEm: null })
    expect(await lerChaveIa(db)).toBe(antiga)
  })
  it('marcar estado sem chave guardada não cria nada', async () => {
    await marcarChaveIa(db, 'ativa')
    expect((await carregarTudo(db)).falar.estado).toBe('sem_chave')
  })
  it('remover apaga a chave e o estado; registros e aceite do aviso ficam (CA98)', async () => {
    await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [] })
    await salvarChaveIa(db, CHAVE)
    await marcarChaveIa(db, 'ativa')
    const antes = await carregarTudo(db)
    await apagarChaveIa(db)
    const depois = await carregarTudo(db)
    expect(depois.falar).toEqual({ estado: 'sem_chave', final: '', testadaEm: null, avisoAceito: antes.falar.avisoAceito, perguntarAceito: null, perguntarBolsoAceito: null, vozAceita: null })
    expect(await lerChaveIa(db)).toBeNull()
    expect(tabelasDe(depois)).toEqual(tabelasDe(antes))
  })

  it('aceite do aviso do Perguntar: guardado com a data, só no aparelho, e apagado junto com a chave (CA281, RN271)', async () => {
    await salvarChaveIa(db, CHAVE)
    expect((await carregarTudo(db)).falar.perguntarAceito).toBeNull()
    await aceitarPerguntar(db)
    const d = await carregarTudo(db)
    expect(Number.isNaN(Date.parse(d.falar.perguntarAceito ?? ''))).toBe(false)
    // fora do backup e da fila de sincronização
    expect(JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))).not.toMatch(/perguntar/i)
    expect(await db.count('sync_pendentes')).toBe(0)
    // chave removida: com uma chave nova, o aviso volta
    await apagarChaveIa(db)
    await salvarChaveIa(db, CHAVE)
    expect((await carregarTudo(db)).falar.perguntarAceito).toBeNull()
  })
  it('aceite novo do Bolso: quem tinha o aceite antigo fica sem ele até o "Entendi"; o aviso completo novo vale pelos dois (CA346, RN325)', async () => {
    await salvarChaveIa(db, CHAVE)
    // aparelho que aceitou o aviso antigo: só o registro antigo existe
    await db.put('meta', { key: 'ia_perguntar_aceito', value: '2026-12-01T12:00:00.000Z' })
    let f = (await carregarTudo(db)).falar
    expect([f.perguntarAceito, f.perguntarBolsoAceito]).toEqual(['2026-12-01T12:00:00.000Z', null])
    await aceitarPerguntarBolso(db)
    const d = await carregarTudo(db)
    expect(d.falar.perguntarAceito).toBe('2026-12-01T12:00:00.000Z')
    expect(Number.isNaN(Date.parse(d.falar.perguntarBolsoAceito ?? ''))).toBe(false)
    // fora do backup e da fila de sincronização
    expect(JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))).not.toMatch(/perguntar|aceito/i)
    expect(await db.count('sync_pendentes')).toBe(0)
    // chave removida e outra colada: os dois aceites somem e o aviso completo novo volta
    await apagarChaveIa(db)
    await salvarChaveIa(db, CHAVE)
    f = (await carregarTudo(db)).falar
    expect([f.perguntarAceito, f.perguntarBolsoAceito]).toEqual([null, null])
    // aparelho que nunca aceitou: o aviso completo novo já cobre o Bolso
    await aceitarPerguntar(db)
    f = (await carregarTudo(db)).falar
    expect(f.perguntarAceito).not.toBeNull()
    expect(f.perguntarBolsoAceito).not.toBeNull()
  })
  it('TRAVA: a chave não aparece em lugar nenhum do backup exportado (CA99, RN68)', async () => {
    await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [] })
    await salvarChaveIa(db, CHAVE)
    await marcarChaveIa(db, 'ativa')
    const d = await carregarTudo(db)
    // mesmo caminho de exportarBackup: tabelas e configuração, nada mais
    const json = JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))
    expect(json).not.toContain(CHAVE)
    expect(json).not.toContain('9f2K')
    expect(json).not.toMatch(/ia_chave|ia_estado|ia_aviso|falar/)
    expect(Object.keys(JSON.parse(json)).sort()).toEqual(['app', 'configuracao', 'exported_at', 'schema_version', 'tabelas'])
  })
  it('TRAVA: restaurar backup e importar configuração não apagam nem alteram a chave e o aceite (CA100, RN68)', async () => {
    await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [] })
    await salvarChaveIa(db, CHAVE)
    await marcarChaveIa(db, 'ativa')
    const antes = await carregarTudo(db)
    const backup = validarBackup(JSON.parse(JSON.stringify(montarBackup(tabelasDe(antes), new Date(), antes.config))))
    if (!backup.ok) throw new Error(backup.erro)
    await importarTabelas(db, backup.tabelas, backup.configuracao, DIA)
    await importarConfiguracao(db, { ...personalizacaoPadrao(), nome: 'Fulano' }, DIA)
    const depois = await carregarTudo(db)
    expect(depois.falar).toEqual(antes.falar)
    expect(await lerChaveIa(db)).toBe(CHAVE)
    expect(depois.config.nome).toBe('Fulano')
  })
  it('versões atuais do banco e do arquivo de backup (a 4 veio com o formato da sincronização e a 5 com a agenda, não com o Falar)', () => {
    expect(VERSAO_BANCO).toBe(5)
    expect(CONFIG.schemaVersion).toBe(7)
  })
})

describe('gastos lançados pelo Bolso (RN100 a RN103)', () => {
  const dois = [{ category: 'Restaurante', amount_cents: 3200, note: 'Almoço' }, { category: 'Transporte', amount_cents: 1500, note: 'Uber' }]

  it('grava todos com o dia de hoje, sem check-in e sem XP, e o mês reflete na hora (CA143)', async () => {
    await registrarGastos(db, DIA, dois)
    const d = await carregarTudo(db)
    expect(d.expenses).toHaveLength(2)
    for (const e of d.expenses) {
      expect(e).toMatchObject({ day: DIA, checkin_id: null })
      expect(e.id.startsWith('fixo:')).toBe(false)
    }
    expect(d.expenses.map((e) => e.note).sort()).toEqual(['Almoço', 'Uber'])
    expect(d.checkins).toEqual([])
    expect(somaXp(d.xp_events)).toBe(0)
    const bolso = { renda_mensal_cents: 500000, itens: [], metas: [] }
    expect(resumoDoMes(bolso, d.expenses, [], DIA.slice(0, 7)).real).toBe(4700)
  })
  it('o check-in da noite não altera nem apaga os gastos do Bolso (CA145, RN103)', async () => {
    await registrarGastos(db, DIA, dois)
    await salvarNoite(db, { day: DIA, workout: 'done', diet: 3, water: aguaVazia, goalsDone: {}, expenses: [{ category: 'Mercado', amount_cents: 2390 }] })
    await salvarNoite(db, { day: DIA, workout: 'done', diet: 3, water: aguaVazia, goalsDone: {}, expenses: [] })
    const d = await carregarTudo(db)
    expect(d.expenses).toHaveLength(2)
    expect(d.expenses.every((e) => e.checkin_id === null)).toBe(true)
  })
  it('remover tira só o gasto do Bolso; fixo automático e gasto de check-in não saem por aqui (CA143, RN102)', async () => {
    await registrarGastos(db, DIA, dois)
    await salvarNoite(db, { day: DIA, workout: null, diet: null, water: aguaVazia, goalsDone: {}, expenses: [{ category: 'Mercado', amount_cents: 2390 }] })
    await db.put('expenses', { id: 'fixo:2026-12:nuvem', day: '2026-12-05', category: 'Assinaturas', amount_cents: 1500, note: 'Nuvem de fotos', checkin_id: null, updated_at: '2026-12-05T00:00:00.000Z' })
    const antes = await carregarTudo(db)
    const uber = antes.expenses.find((e) => e.note === 'Uber')!
    const daNoite = antes.expenses.find((e) => e.checkin_id === `${DIA}:night`)!
    await removerGastoAvulso(db, uber.id)
    await removerGastoAvulso(db, daNoite.id)
    await removerGastoAvulso(db, 'fixo:2026-12:nuvem')
    const depois = await carregarTudo(db)
    expect(depois.expenses.map((e) => e.amount_cents).sort((a, b) => a - b)).toEqual([1500, 2390, 3200])
  })
  it('o backup aceita gasto sem check-in e a restauração o mantém, sem mudar o formato (risco R5)', async () => {
    await registrarGastos(db, DIA, dois)
    const d = await carregarTudo(db)
    const r = validarBackup(JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))))
    if (!r.ok) throw new Error(r.erro)
    expect(r.backup.schema_version).toBe(7)
    const outro = await abrirBanco(`teste-falar-restaura-${n++}`)
    await importarTabelas(outro, r.tabelas, r.configuracao, DIA)
    const lido = await carregarTudo(outro)
    expect(semCarimbo(lido.expenses)).toEqual(expect.arrayContaining(semCarimbo(d.expenses)))
    expect(lido.expenses).toHaveLength(2)
  })
})
