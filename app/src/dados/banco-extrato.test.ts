import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirBanco, apagarGasto, apagarMeDevem, carregarTudo, desfazerImportacao, editarGasto, importarConfiguracao, importarExtrato, lerExtratoIgnorados, lerUltimaImportacao, receberMeDevem,
  salvarEntrada, salvarMeDevem, tabelasDe, type Banco,
} from './banco'
import { montarBackup, validarArquivoConfiguracao } from '../dominio/backup'
import { estadoMeDevem } from '../dominio/bolso'
import { lerArquivo, montarPrevia, planoDaPrevia, type ArquivoLido } from '../dominio/extrato'
import type { Personalizacao } from '../dominio/personalizacao'

// Adendo 3 (RN376 a RN393). Tudo fictício.
const HOJE = '2026-12-09'
const arquivo = {
  app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome: 'Ana',
  bolso: { renda_mensal_cents: 300000, itens: [], metas: [] },
}
const cfg = (a: unknown = arquivo): Personalizacao => {
  const r = validarArquivoConfiguracao(a)
  if (!r.ok) throw new Error(r.erro)
  return r.config
}
const CSV = [
  'Data,Valor,Identificador,Descrição',
  '05/12/2026,-45.90,aaaaaaaa-0000-0000-0000-000000000001,Compra no débito - Mercado Exemplo',
  '06/12/2026,-80.00,aaaaaaaa-0000-0000-0000-000000000002,Transferência enviada pelo Pix - Fulano de Tal - •••.000.000-•• - BANCO EXEMPLO (0000) Agência: 1 Conta: 0000-0',
  '07/12/2026,-500.00,aaaaaaaa-0000-0000-0000-000000000003,Aplicação RDB',
].join('\n')
const NOME = 'NU_123456789_01DEZ2026_08DEZ2026.csv'

const CHAVE = '0f'.repeat(32)
let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`extrato-${++n}`)
  await importarConfiguracao(db, cfg(), HOJE)
})

async function importar(texto = CSV) {
  const a = lerArquivo(NOME, new TextEncoder().encode(texto)) as Extract<ArquivoLido, { ok: true }>
  const d = await carregarTudo(db)
  const ignorados = new Set(await lerExtratoIgnorados(db))
  const ctx = { expenses: d.expenses, bolso: d.config.bolso, ignorados, contasProprias: new Set<string>(), fontesSalario: new Set<string>(), chave: CHAVE, hoje: HOJE }
  const { linhas } = montarPrevia([a], ctx)
  return importarExtrato(db, planoDaPrevia(linhas, [a], { ...ctx, agoraIso: new Date().toISOString(), novoId: () => crypto.randomUUID() }))
}

describe('importar o extrato (RN376, RN378, CA410, CA411, CA414, CA438, CA440)', () => {
  it('grava os gastos com checkin_id nulo e pendência, sem XP; o período sem o número da conta', async () => {
    const r = await importar()
    expect(r.gastos).toBe(2)
    const d = await carregarTudo(db)
    expect(d.expenses.every((e) => e.checkin_id === null && e.id.startsWith('extrato:nuconta:'))).toBe(true)
    expect(d.xp_events).toEqual([])
    expect(d.config.bolso?.extrato?.periodos).toEqual([{ fonte: 'conta', de: '2026-12-01', ate: '2026-12-08' }])
    const pend = (await db.getAll('sync_pendentes')).map((p) => p.id)
    expect(pend).toContain('extrato:nuconta:aaaaaaaa-0000-0000-0000-000000000001:s')
    const backup = JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))
    expect(backup).not.toMatch(/123456789|•|Agência|NU_/)
    // a aplicação na caixinha ficou de fora e é lembrada só no aparelho, fora do backup
    expect(await lerExtratoIgnorados(db)).toEqual(['extrato:nuconta:aaaaaaaa-0000-0000-0000-000000000003:s'])
    expect(backup).not.toContain('extrato_ignorados')
  })
  it('importar duas vezes deixa o banco igual ao de uma vez, e a edição feita depois fica', async () => {
    await importar()
    const um = await carregarTudo(db)
    const mercado = um.expenses.find((e) => e.note === 'Mercado Exemplo')!
    await editarGasto(db, mercado, { valor: '45,90', categoria: 'Lazer', descricao: 'Mercado Exemplo', dia: mercado.day }, HOJE)
    const r = await importar()
    expect(r.gastos).toBe(0)
    const dois = await carregarTudo(db)
    expect(dois.expenses).toHaveLength(2)
    expect(dois.expenses.find((e) => e.id === mercado.id)?.category).toBe('Lazer')
  })
  it('gasto importado apagado não volta ao reimportar', async () => {
    await importar()
    const g = (await carregarTudo(db)).expenses[0]
    await apagarGasto(db, g, HOJE)
    await importar()
    expect((await carregarTudo(db)).expenses.map((e) => e.id)).not.toContain(g.id)
  })
  it('desfazer tira os gastos e volta as listas', async () => {
    const r = await importar()
    const des = await desfazerImportacao(db, r.desfazer)
    expect(des).toEqual({ desfeitos: 2, mudaram: 0 })
    const d = await carregarTudo(db)
    expect(d.expenses).toEqual([])
    // volta ao de antes (sem períodos), mas a chave das impressões fica
    expect(d.config.bolso?.extrato).toMatchObject({ periodos: [], contas_proprias: [], chave: CHAVE })
    expect(await lerExtratoIgnorados(db)).toEqual([])
  })
  it('gasto importado de março (fora da janela) pode ser editado, só dentro de março (CA419)', async () => {
    const csv = 'Data,Valor,Identificador,Descrição\n10/03/2026,-20.00,bbbbbbbb-0000-0000-0000-000000000001,Compra no débito - Padaria Exemplo'
    const a = lerArquivo('marco.csv', new TextEncoder().encode(csv)) as Extract<ArquivoLido, { ok: true }>
    const d = await carregarTudo(db)
    const ctx = { expenses: d.expenses, bolso: d.config.bolso, ignorados: new Set<string>(), contasProprias: new Set<string>(), fontesSalario: new Set<string>(), chave: CHAVE, hoje: HOJE }
    await importarExtrato(db, planoDaPrevia(montarPrevia([a], ctx).linhas, [a], { ...ctx, agoraIso: '2026-12-09T12:00:00.000Z', novoId: () => 'x' }))
    const g = (await carregarTudo(db)).expenses[0]
    expect((await editarGasto(db, g, { valor: '20,00', categoria: 'Lazer', descricao: 'Padaria', dia: '2026-04-01' }, HOJE)).estado).toBe('invalido')
    expect((await editarGasto(db, g, { valor: '20,00', categoria: 'Lazer', descricao: 'Padaria', dia: '2026-03-12' }, HOJE)).estado).toBe('ok')
  })
})

describe('desfazer a última importação', () => {
  it('fica guardada neste aparelho, sobrevive a reabrir o banco e some depois de desfeita', async () => {
    const r = await importar()
    db.close()
    db = await abrirBanco(`extrato-${n}`)
    const u = await lerUltimaImportacao(db)
    expect(u).toMatchObject({ gastos: 2, entradas: 0, meDevem: 0 })
    expect(u?.desfazer).toEqual(r.desfazer)
    expect(await desfazerImportacao(db, u!.desfazer)).toEqual({ desfeitos: 2, mudaram: 0 })
    expect((await carregarTudo(db)).expenses).toEqual([])
    expect(await lerUltimaImportacao(db)).toBeNull()
    // fora do backup, como os deixados de fora
    await importar()
    const d = await carregarTudo(db)
    expect(JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))).not.toContain('extrato_ultima_importacao')
  })
  it('uma importação nova substitui a anterior; sem nada novo, não sobra o que desfazer', async () => {
    await importar()
    const outro = 'Data,Valor,Identificador,Descrição\n08/12/2026,-12.00,aaaaaaaa-0000-0000-0000-000000000009,Compra no débito - Padaria Exemplo'
    await importar(outro)
    const u = await lerUltimaImportacao(db)
    expect(u?.gastos).toBe(1)
    expect(u?.desfazer.gastos.map((g) => g.note)).toEqual(['Padaria Exemplo'])
    await desfazerImportacao(db, u!.desfazer)
    // só a última sai; a primeira fica
    expect((await carregarTudo(db)).expenses.map((e) => e.note).sort()).toEqual(['Mercado Exemplo', 'Pix para Fulano de Tal'])
    await importar(outro)
    await importar(outro)
    expect(await lerUltimaImportacao(db)).toBeNull()
  })
  it('gasto alterado depois da importação fica e é contado', async () => {
    await importar()
    const mercado = (await carregarTudo(db)).expenses.find((e) => e.note === 'Mercado Exemplo')!
    await editarGasto(db, mercado, { valor: '45,90', categoria: 'Lazer', descricao: 'Mercado Exemplo', dia: mercado.day }, HOJE)
    const u = await lerUltimaImportacao(db)
    expect(await desfazerImportacao(db, u!.desfazer)).toEqual({ desfeitos: 1, mudaram: 1 })
    expect((await carregarTudo(db)).expenses.map((e) => e.category)).toEqual(['Lazer'])
    expect(await lerUltimaImportacao(db)).toBeNull()
  })
})

describe('entradas e me devem na configuração (RN384, RN391 a RN393, CA431 a CA433)', () => {
  it('importar o arquivo de configuração mantém entradas e me devem', async () => {
    await salvarEntrada(db, { valor: '2.000,00', descricao: 'Férias', tipo: 'ferias', dia: '2026-12-20' }, null, HOJE)
    await salvarMeDevem(db, { quem: 'Irmão', valor: '200,00', desde: '2026-11-15', nota: '' }, null, HOJE)
    await importarConfiguracao(db, cfg({ ...arquivo, bolso: { ...arquivo.bolso, renda_mensal_cents: 350000 } }), HOJE, 'config.json')
    const b = (await carregarTudo(db)).config.bolso!
    expect(b.renda_mensal_cents).toBe(350000)
    expect(b.entradas_extras?.map((e) => e.descricao)).toEqual(['Férias'])
    expect(b.me_devem?.map((m) => m.quem)).toEqual(['Irmão'])
  })
  it('recebi em parte; apagar a dívida mantém a entrada sem vínculo', async () => {
    const m = await salvarMeDevem(db, { quem: 'Irmão', valor: '200,00', desde: '2026-11-15', nota: '' }, null, HOJE)
    if (m.estado !== 'ok' || !m.depois) throw new Error(m.estado)
    await receberMeDevem(db, m.depois, 10000, '2026-12-09')
    let b = (await carregarTudo(db)).config.bolso!
    expect(estadoMeDevem(b.me_devem![0], b.entradas_extras!).falta).toBe(10000)
    expect(b.entradas_extras![0]).toMatchObject({ descricao: 'Irmão (me devia)', tipo: 'me_devem', me_devem_id: m.depois.id })
    const menos = await salvarMeDevem(db, { quem: 'Irmão', valor: '50,00', desde: '2026-11-15', nota: '' }, b.me_devem![0], HOJE)
    expect(menos.estado === 'invalido' && menos.erros.valor).toBe('Você já recebeu R$ 100,00 desta dívida.')
    await apagarMeDevem(db, b.me_devem![0])
    b = (await carregarTudo(db)).config.bolso!
    expect(b.me_devem).toEqual([])
    expect(b.entradas_extras![0].me_devem_id).toBeNull()
  })
})
