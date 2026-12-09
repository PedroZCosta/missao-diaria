import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirBanco, apagarGasto, carregarTudo, criarMeta, desfazerGasto, desfazerIgnorarDobro, editarGasto, ignorarDobro, importarConfiguracao, importarTabelas,
  lancarGasto, lerDobrosIgnorados, tabelasDe, type Banco,
} from './banco'
import { montarBackup, validarArquivoConfiguracao, validarBackup } from '../dominio/backup'
import { marcaDoPar, provaveisRepetidos, resumoDoMes, type CamposGasto } from '../dominio/bolso'
import type { Personalizacao } from '../dominio/personalizacao'
import type { Expense } from '../dominio/tipos'

// Adendo 2 da spec bolso-e-metas (RN361 a RN363). Tudo fictício.
const HOJE = '2026-12-09'
const MES = '2026-12'
const arquivo = {
  app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome: 'Ana',
  bolso: {
    renda_mensal_cents: 300000,
    itens: [{ id: 'aluguel', nome: 'Aluguel', categoria: 'moradia', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 5, calculo: { tipo: 'fixo', valor_cents: 100000 } }],
    metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 0, aporte_mensal_cents: 15000, ativa: true }],
  },
}
const cfg = (a: unknown = arquivo): Personalizacao => {
  const r = validarArquivoConfiguracao(a)
  if (!r.ok) throw new Error(r.erro)
  return r.config
}
const campos = (c: Partial<CamposGasto> = {}): CamposGasto => ({ valor: '1.000,00', categoria: 'Moradia', descricao: 'Aluguel', dia: '2026-12-06', ...c })
const vincular = (db: Banco) => db.put('meta', { key: 'sync_user_id', value: 'usuario-ficticio-0001' })
const pendentes = async (db: Banco) => (await db.getAll('sync_pendentes')).map((p) => `${p.tabela}|${p.id}|${p.excluido ? 'lapide' : 'ok'}`)

let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`bolso-sobra-${n++}`)
})

describe('origem da renda (RN363, CA391)', () => {
  it('importar com o nome do arquivo grava a origem; sem bolso, criando meta ou restaurando, ela fica', async () => {
    await importarConfiguracao(db, cfg(), HOJE, 'configuracao.json')
    const origem = (await carregarTudo(db)).config.bolso?.origem
    expect(origem?.arquivo).toBe('configuracao.json')
    expect(Date.parse(origem?.importado_em ?? '')).not.toBeNaN()

    await importarConfiguracao(db, cfg({ ...arquivo, nome: 'Bia', bolso: undefined }), HOJE, 'sem-bolso.json')
    expect((await carregarTudo(db)).config.bolso?.origem).toEqual(origem)

    await criarMeta(db, { nome: 'Notebook', alvo: '5.000,00', guardado: '', mensal: '200,00' })
    expect((await carregarTudo(db)).config.bolso?.origem).toEqual(origem)

    const d = await carregarTudo(db)
    const backup = validarBackup(JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date('2026-12-09T12:00:00.000Z'), d.config))))
    if (!backup.ok) throw new Error(backup.erro)
    const outro = await abrirBanco(`bolso-sobra-outro-${n++}`)
    await importarTabelas(outro, backup.tabelas, backup.configuracao, HOJE)
    expect((await carregarTudo(outro)).config.bolso?.origem).toEqual(origem)
  })
  it('sem nome de arquivo (orçamento antigo) não há origem', async () => {
    await importarConfiguracao(db, cfg(), HOJE)
    expect((await carregarTudo(db)).config.bolso?.origem ?? null).toBeNull()
  })
  it('origem com data inválida no arquivo: o arquivo é aceito e a origem fica nula', () => {
    const c = cfg({ ...arquivo, bolso: { ...arquivo.bolso, origem: { arquivo: 'x.json', importado_em: '31/02/2026' } } })
    expect(c.bolso?.origem).toBeNull()
  })
})

describe('apagar o repetido (RN361, CA388, CA389)', () => {
  async function comPar() {
    await importarConfiguracao(db, cfg(), HOJE, 'configuracao.json')
    await vincular(db)
    const manual = (await lancarGasto(db, campos(), HOJE)) as { estado: 'ok'; depois: Expense }
    const d = await carregarTudo(db)
    const [par] = provaveisRepetidos(d.expenses, d.config.bolso, MES)
    return { par, manual: manual.depois }
  }
  const sobraReal = async () => {
    const d = await carregarTudo(db)
    return resumoDoMes(d.config.bolso!, d.expenses, d.savings_deposits, MES).sobraReal
  }

  it('apaga só o lançado à mão, com lápide; o fixo fica; desfazer devolve o mesmo id', async () => {
    const { par, manual } = await comPar()
    expect(par.manual.id).toBe(manual.id)
    expect(await sobraReal()).toBe(100000)
    const r = await apagarGasto(db, par.manual, HOJE)
    expect(r.estado).toBe('ok')
    const ids = (await carregarTudo(db)).expenses.map((e) => e.id)
    expect(ids).toEqual(['fixo:2026-12:aluguel'])
    expect(await pendentes(db)).toContain(`expenses|${manual.id}|lapide`)
    expect(await sobraReal()).toBe(200000)
    expect(await desfazerGasto(db, r.estado === 'ok' ? r.antes : null, null)).toBe(true)
    expect((await carregarTudo(db)).expenses.map((e) => e.id).sort()).toEqual(['fixo:2026-12:aluguel', manual.id].sort())
  })
  it('gasto mudado em outro aparelho: nada é apagado; toque duplo apaga uma vez só', async () => {
    const { par } = await comPar()
    await editarGasto(db, par.manual, campos({ valor: '990,00' }), HOJE)
    expect((await apagarGasto(db, par.manual, HOJE)).estado).toBe('mudou')
    expect((await carregarTudo(db)).expenses).toHaveLength(2)
    const atual = (await carregarTudo(db)).expenses.find((e) => e.id === par.manual.id) as Expense
    const [a, b] = await Promise.all([apagarGasto(db, atual, HOJE), apagarGasto(db, atual, HOJE)])
    expect([a.estado, b.estado].sort()).toEqual(['ok', 'sumiu'])
  })
})

describe('"Não é repetido" (RN362, CA390)', () => {
  it('grava a marca só no aparelho, sem pendência nem backup; desfazer tira a marca', async () => {
    await importarConfiguracao(db, cfg(), HOJE)
    await vincular(db)
    await lancarGasto(db, campos(), HOJE)
    const d = await carregarTudo(db)
    const [par] = provaveisRepetidos(d.expenses, d.config.bolso, MES)
    const antes = await pendentes(db)
    const marca = marcaDoPar(par, MES)
    await ignorarDobro(db, marca, HOJE)
    expect(await lerDobrosIgnorados(db)).toEqual([marca])
    expect(await pendentes(db)).toEqual(antes)
    expect(provaveisRepetidos(d.expenses, d.config.bolso, MES, await lerDobrosIgnorados(db))).toEqual([])
    expect(JSON.stringify(montarBackup(tabelasDe(d), new Date('2026-12-09T12:00:00.000Z'), d.config))).not.toContain('dobros_ignorados')
    await desfazerIgnorarDobro(db, marca)
    expect(await lerDobrosIgnorados(db)).toEqual([])
  })
})
