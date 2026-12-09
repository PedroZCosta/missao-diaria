import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirBanco, ajustarFixo, carregarTudo, desfazerAporte, gerarFixos, importarConfiguracao, importarTabelas, registrarAporte, removerFixo,
  salvarNoite, tabelasDe, type Banco,
} from './banco'
import { montarBackup, validarArquivoConfiguracao, validarBackup } from '../dominio/backup'
import type { Personalizacao } from '../dominio/personalizacao'

// Configuração fictícia (exemplo da seção 6 da spec).
const arquivo = {
  app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome: 'Ana',
  bolso: {
    renda_mensal_cents: 300000,
    itens: [
      { id: 'streaming', nome: 'Streaming', categoria: 'assinaturas', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 10, calculo: { tipo: 'fixo', valor_cents: 2990 } },
      { id: 'cafe', nome: 'Café', categoria: 'alimentacao', pago_por: 'eu', ativo: true, calculo: { tipo: 'consumo_dia', qtd_dia: 15, preco_cents: 2400, tamanho_embalagem: 500, dias_mes: 30 } },
    ],
    metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 25000, aporte_mensal_cents: 15000, ativa: true }],
  },
}
const cfg = (a: unknown = arquivo): Personalizacao => {
  const r = validarArquivoConfiguracao(a)
  if (!r.ok) throw new Error(r.erro)
  return r.config
}
const noite = (day: string, expenses: { category: string; amount_cents: number }[] = []) =>
  ({ day, workout: null, diet: null, water: { bottle1: false, bottle2: false, half_cups: 0 }, goalsDone: {}, expenses })
const semCarimbo = (t: object) => JSON.parse(JSON.stringify(t, (k, v) => (k === 'updated_at' ? undefined : v))) // restaurar carimba de novo
const xpDe = async (db: Banco, dia: string) => (await carregarTudo(db)).xp_events.filter((e) => e.day === dia)

let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`bolso-${n++}`)
})

describe('configuração com bolso (RN30, CA48)', () => {
  it('importar v1 depois muda nome e mantém o bolso', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-07')
    await importarConfiguracao(db, cfg({ ...arquivo, versao: 1, nome: 'Bia', bolso: undefined }), '2026-12-07')
    const d = await carregarTudo(db)
    expect(d.config.nome).toBe('Bia')
    expect(d.config.bolso?.renda_mensal_cents).toBe(300000)
  })
})

describe('fixos automáticos (RN41 a RN46)', () => {
  it('não lança antes do dia; lança no dia uma vez só, mesmo abrindo várias vezes em paralelo (CA63, CA64)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-09')
    expect((await carregarTudo(db)).expenses).toHaveLength(0)
    const segunda = await abrirBanco(db.name) // outra aba
    await Promise.all([gerarFixos(db, '2026-12-10'), gerarFixos(segunda, '2026-12-10'), gerarFixos(db, '2026-12-10')])
    for (let i = 0; i < 5; i++) await gerarFixos(db, '2026-12-10')
    const d = await carregarTudo(db)
    expect(d.expenses).toEqual([{ id: 'fixo:2026-12:streaming', day: '2026-12-10', category: 'Assinaturas', amount_cents: 2990, note: 'Streaming', checkin_id: null, updated_at: '2026-12-10T00:00:00.000Z' }])
    segunda.close()
  })
  it('removido não volta no mesmo mês e volta no seguinte (CA65)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-10')
    await removerFixo(db, 'fixo:2026-12:streaming')
    expect(await gerarFixos(db, '2026-12-20')).toBe(0)
    const d = await carregarTudo(db)
    expect(d.expenses).toHaveLength(0)
    expect(d.fixed_removals).toEqual([expect.objectContaining({ mes: '2026-12', item_id: 'streaming' })])
    expect(await gerarFixos(db, '2027-01-10')).toBe(1)
  })
  it('ajustar regrava o mesmo id; o planejado não muda (CA66)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-10')
    await ajustarFixo(db, 'fixo:2026-12:streaming', 3100)
    await gerarFixos(db, '2026-12-11')
    const d = await carregarTudo(db)
    expect(d.expenses.map((e) => [e.id, e.amount_cents])).toEqual([['fixo:2026-12:streaming', 3100]])
    expect(d.config.bolso?.itens[0].calculo).toMatchObject({ valor_cents: 2990 })
  })
  it('item desativado depois da geração mantém o gasto e não gera no mês seguinte (CA67)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-10')
    const desligado = { ...arquivo, bolso: { ...arquivo.bolso, itens: [{ ...arquivo.bolso.itens[0], ativo: false }] } }
    await importarConfiguracao(db, cfg(desligado), '2026-12-15')
    await gerarFixos(db, '2027-01-10')
    expect((await carregarTudo(db)).expenses.map((e) => e.id)).toEqual(['fixo:2026-12:streaming'])
  })
  it('sem geração retroativa (CA68)', async () => {
    await importarConfiguracao(db, cfg(), '2026-10-01') // ainda não devido em outubro
    await gerarFixos(db, '2026-12-10')
    expect((await carregarTudo(db)).expenses.map((e) => e.id)).toEqual(['fixo:2026-12:streaming'])
  })
  it('check-in da noite não apaga o fixo do dia (CA70)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-10')
    await salvarNoite(db, noite('2026-12-10', [{ category: 'Lazer', amount_cents: 1000 }]))
    await salvarNoite(db, noite('2026-12-10', [{ category: 'Lazer', amount_cents: 2000 }]))
    const ids = (await carregarTudo(db)).expenses.map((e) => e.id)
    expect(ids).toContain('fixo:2026-12:streaming')
    expect(ids).toHaveLength(2)
  })
})

describe('aportes e XP (RN50 a RN55)', () => {
  const HOJE = '2026-12-07'
  beforeEach(async () => {
    await importarConfiguracao(db, cfg(), HOJE)
  })
  it('dois aportes no dia dão 15 XP uma vez, e o check-in da noite não apaga (CA78, CA79)', async () => {
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 10000, day: HOJE, registered_day: HOJE })
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 5000, day: '2026-12-05', registered_day: HOJE })
    await salvarNoite(db, noite(HOJE))
    const ev = await xpDe(db, HOJE)
    expect(ev.filter((e) => e.reason === 'savings_deposit')).toEqual([{ id: `savings_deposit:${HOJE}`, day: HOJE, area_slug: null, points: 15, reason: 'savings_deposit', source_id: HOJE }])
    expect(ev.map((e) => e.reason)).toContain('checkin_night')
  })
  it('aporte que conclui dá 15 + 50; desfazer tira o bônus e volta a em andamento (CA75, CA77)', async () => {
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 71000, day: HOJE, registered_day: HOJE })
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 8000, day: HOJE, registered_day: HOJE })
    let ev = await xpDe(db, HOJE)
    expect(ev.map((e) => [e.id, e.points])).toEqual(expect.arrayContaining([[`savings_deposit:${HOJE}`, 15], ['savings_goal_done:viagem', 50]]))
    const ultimo = (await carregarTudo(db)).savings_deposits.find((a) => a.amount_cents === 8000)!
    await desfazerAporte(db, ultimo.id)
    ev = await xpDe(db, HOJE)
    expect(ev.map((e) => e.id)).toEqual([`savings_deposit:${HOJE}`])
    expect((await carregarTudo(db)).savings_deposits).toHaveLength(1)
  })
  it('desfazer o único aporte de outro dia tira os 15 XP daquele dia', async () => {
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 1000, day: '2026-12-01', registered_day: '2026-12-01' })
    expect(await xpDe(db, '2026-12-01')).toHaveLength(1)
    await desfazerAporte(db, (await carregarTudo(db)).savings_deposits[0].id)
    expect(await xpDe(db, '2026-12-01')).toHaveLength(0)
  })
})

describe('backup atual e importação de v1 e v2 (RN56, RN57)', () => {
  it('exportar e importar num banco vazio devolve aportes, marcas e bolso (CA81)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-10')
    await removerFixo(db, 'fixo:2026-12:streaming')
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 10000, day: '2026-12-10', registered_day: '2026-12-10' })
    const d = await carregarTudo(db)
    const bk = JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date('2026-12-10T12:00:00Z'), d.config)))
    expect(bk.schema_version).toBe(7)
    const r = validarBackup(bk)
    if (!r.ok) throw new Error(r.erro)
    const vazio = await abrirBanco('bolso-vazio')
    await importarTabelas(vazio, r.tabelas, r.configuracao, '2026-12-10')
    const depois = await carregarTudo(vazio)
    expect(semCarimbo(tabelasDe(depois))).toEqual(semCarimbo(tabelasDe(d)))
    expect(depois.config).toEqual(d.config)
  })
  it('recusa backup de versão mais nova que a do app (CA82)', () => {
    expect(validarBackup({ app: 'missao-diaria', schema_version: 8, exported_at: '2026-12-07T00:00:00Z', tabelas: {} }))
      .toEqual({ ok: false, erro: 'O backup é de uma versão mais nova (8). Atualize o app antes de importar.' })
  })
  it('backup v2 mantém aportes e bolso do aparelho, recalcula XP e lança fixos (CA83)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-07')
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 10000, day: '2026-12-07', registered_day: '2026-12-07' })
    const v2 = {
      app: 'missao-diaria', schema_version: 2, exported_at: '2026-12-01T12:00:00Z',
      tabelas: { checkins: [], goals: [], weights: [], expenses: [{ id: 'g', day: '2026-11-03', category: 'Mercado', amount_cents: 1000, note: null, checkin_id: null }], water_logs: [], xp_events: [], rest_days: [] },
      configuracao: { nome: 'Antigo', areas: {}, metas_sugeridas: [], agenda: { periodo: null, semana: {}, especiais: {} } },
    }
    const r = validarBackup(v2)
    if (!r.ok) throw new Error(r.erro)
    expect(Object.keys(r.tabelas)).not.toContain('savings_deposits')
    await importarTabelas(db, r.tabelas, r.configuracao, '2026-12-10')
    const d = await carregarTudo(db)
    expect(d.config.nome).toBe('Antigo')
    expect(d.config.bolso?.metas[0].id).toBe('viagem')
    expect(d.savings_deposits).toHaveLength(1)
    expect(d.xp_events.map((e) => e.id)).toEqual(['savings_deposit:2026-12-07'])
    expect(d.expenses.map((e) => e.id).sort()).toEqual(['fixo:2026-12:streaming', 'g'])
  })
  it('backup v1 não é recusado por falta de tabela e mantém a configuração (CA84)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-07')
    const v1 = { app: 'missao-diaria', schema_version: 1, exported_at: '2026-12-01T12:00:00Z', tabelas: { checkins: [], goals: [], weights: [], expenses: [], water_logs: [], xp_events: [], rest_days: [{ day: '2026-11-30' }] } }
    const r = validarBackup(v1)
    if (!r.ok) throw new Error(r.erro)
    await importarTabelas(db, r.tabelas, r.configuracao, '2026-12-07')
    const d = await carregarTudo(db)
    expect(d.config.nome).toBe('Ana')
    expect(d.rest_days).toHaveLength(1)
  })
  it('meta que sai da configuração mantém os aportes (CA71)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-07')
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 10000, day: '2026-12-07', registered_day: '2026-12-07' })
    // o arquivo de configuração não troca mais as metas do aparelho (RN306); elas saem por um backup restaurado ou pela sincronização
    await importarTabelas(db, {}, cfg({ ...arquivo, bolso: { ...arquivo.bolso, metas: [] } }), '2026-12-07')
    const d = await carregarTudo(db)
    expect(d.config.bolso?.metas).toEqual([])
    expect(d.savings_deposits).toHaveLength(1)
  })
})
