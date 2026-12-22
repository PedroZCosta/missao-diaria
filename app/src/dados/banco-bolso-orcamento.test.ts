import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirBanco, carregarTudo, desfazerOrcamento, importarConfiguracao, importarTabelas, registrarAporte, salvarEntrada, salvarMeDevem, salvarOrcamento,
  tabelasDe, VERSAO_BANCO, type Banco,
} from './banco'
import { montarBackup, validarArquivoConfiguracao, validarBackup } from '../dominio/backup'
import { validarItem, type CamposItem, type ItemBolso } from '../dominio/bolso'
import { CONFIG } from '../dominio/config'
import type { Personalizacao } from '../dominio/personalizacao'
import { FORMATO } from '../dominio/sync'

// Criar e editar o orçamento na tela (H7.1). Tudo fictício.
const HOJE = '2026-12-12'
const arquivo = {
  app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome: 'Ana',
  bolso: {
    renda_mensal_cents: 300000,
    itens: [
      { id: 'streaming', nome: 'Streaming', categoria: 'assinaturas', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 5, calculo: { tipo: 'fixo', valor_cents: 2990 } },
      { id: 'onibus', nome: 'Ônibus', categoria: 'transporte', pago_por: 'eu', ativo: true, lancamento: 'manual', dia: 1, calculo: { tipo: 'trajeto', km_ida_volta: 20, vezes_semana: 5, semanas_mes: 4, custo_km_cents: 50 } },
    ],
    metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 0, aporte_mensal_cents: 15000, ativa: true }],
  },
}
const cfg = (): Personalizacao => {
  const r = validarArquivoConfiguracao(arquivo)
  if (!r.ok) throw new Error(r.erro)
  return r.config
}
const novo = (c: Partial<CamposItem>, itens: ItemBolso[] = []): ItemBolso => {
  const r = validarItem({ nome: 'Aluguel', valor: '1.200,00', dia: '10', automatico: true, categoria: 'moradia', ...c }, itens)
  if (!r.ok) throw new Error(JSON.stringify(r.erros))
  return r.item
}
const ok = <T extends { estado: string }>(r: T) => {
  if (r.estado !== 'ok') throw new Error(`era para dar certo: ${r.estado}`)
  return r as Extract<T, { estado: 'ok' }>
}
const bolso = async (db: Banco) => (await carregarTudo(db)).config.bolso
const gastos = async (db: Banco) => (await carregarTudo(db)).expenses.map((e) => `${e.id}|${e.amount_cents}`).sort()
const pendentes = async (db: Banco) => (await db.getAll('sync_pendentes')).map((p) => `${p.tabela}|${p.id}`)

let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`bolso-orcamento-${n++}`)
})

describe('criar do zero', () => {
  it('só com a renda já é um orçamento: libera entradas extras e me devem, sem origem de arquivo', async () => {
    const r = ok(await salvarOrcamento(db, 250000, [], null, HOJE))
    expect(r.fixos).toBe(0)
    expect(await bolso(db)).toEqual({ renda_mensal_cents: 250000, itens: [], metas: [], origem: null })
    expect(await pendentes(db)).toContain('config|configuracao')
    expect((await salvarEntrada(db, { valor: '100,00', descricao: 'Venda', tipo: 'venda', dia: HOJE }, null, HOJE)).estado).toBe('ok')
    expect((await salvarMeDevem(db, { quem: 'Bia', valor: '50,00', desde: HOJE, nota: '' }, null, HOJE)).estado).toBe('ok')
  })

  it('com itens e meta: grava tudo, lança só os fixos automáticos já vencidos e o desfazer volta ao nada', async () => {
    const aluguel = novo({})
    const luz = novo({ nome: 'Luz', valor: '150,00', dia: '20' }, [aluguel])
    const academia = novo({ nome: 'Academia', valor: '99,90', dia: '2', automatico: false, categoria: 'saude' }, [aluguel, luz])
    const r = ok(await salvarOrcamento(db, 400000, [aluguel, luz, academia], null, HOJE, [{ nome: 'Reserva', alvo: '5.000,00', guardado: '', mensal: '200,00' }]))
    expect(r.fixos).toBe(1)
    const b = await bolso(db)
    expect(b?.itens.map((it) => it.id)).toEqual(['aluguel', 'luz', 'academia'])
    expect(b?.metas).toHaveLength(1)
    expect(b?.metas[0]).toMatchObject({ nome: 'Reserva', alvo_cents: 500000, guardado_inicial_cents: 0, aporte_mensal_cents: 20000, ativa: true })
    expect(await gastos(db)).toEqual(['fixo:2026-12:aluguel|120000'])

    expect(await desfazerOrcamento(db, r.desfazer)).toBe(true)
    expect(await bolso(db)).toBeNull()
    expect(await gastos(db)).toEqual([])
  })

  it('meta nova inválida não grava nada', async () => {
    const r = await salvarOrcamento(db, 100000, [], null, HOJE, [{ nome: '', alvo: '10,00', guardado: '', mensal: '' }])
    expect(r.estado).toBe('invalido')
    expect(await bolso(db)).toBeNull()
  })
})

describe('editar', () => {
  beforeEach(async () => {
    await importarConfiguracao(db, cfg(), HOJE, 'orcamento.json')
  })

  it('troca renda e itens e preserva metas, entradas extras, me devem e itens não fixos; zera a origem', async () => {
    ok(await salvarEntrada(db, { valor: '300,00', descricao: 'Freela', tipo: 'venda', dia: HOJE }, null, HOJE))
    ok(await salvarMeDevem(db, { quem: 'Caio', valor: '80,00', desde: HOJE, nota: 'almoço' }, null, HOJE))
    const antes = (await bolso(db))!
    expect(antes.origem?.arquivo).toBe('orcamento.json')
    const streaming = validarItem({ nome: 'Streaming', valor: '39,90', dia: '5', automatico: true, categoria: 'assinaturas' }, antes.itens, 'streaming')
    if (!streaming.ok) throw new Error('era para dar certo')
    const itens = [streaming.item, antes.itens[1], novo({}, antes.itens)]
    const r = ok(await salvarOrcamento(db, 320000, itens, antes, HOJE))
    const depois = (await bolso(db))!
    expect(depois.renda_mensal_cents).toBe(320000)
    expect(depois.origem).toBeNull()
    expect(depois.itens[0].calculo).toEqual({ tipo: 'fixo', valor_cents: 3990, quantidade_mes: 1 })
    expect(depois.itens[1]).toEqual(antes.itens[1])
    expect(depois.metas).toEqual(antes.metas)
    expect(depois.entradas_extras).toEqual(antes.entradas_extras)
    expect(depois.me_devem).toEqual(antes.me_devem)
    // o fixo do dia 5 já lançado fica com o valor de antes (vale a partir do próximo mês); o aluguel do dia 10 entra agora
    expect(await gastos(db)).toEqual(['fixo:2026-12:aluguel|120000', 'fixo:2026-12:streaming|2990'])
    expect(r.desfazer.fixos).toEqual(['fixo:2026-12:aluguel'])

    expect(await desfazerOrcamento(db, r.desfazer)).toBe(true)
    const desfeito = (await bolso(db))!
    expect(desfeito.renda_mensal_cents).toBe(300000)
    expect(desfeito.itens).toEqual(antes.itens)
    expect(desfeito.origem).toEqual(antes.origem)
    expect(desfeito.entradas_extras).toEqual(antes.entradas_extras)
    expect(await gastos(db)).toEqual(['fixo:2026-12:streaming|2990'])
  })

  it('renda ou itens mudados em outro aparelho: devolve "mudou" com o atual e não grava', async () => {
    const aberto = (await bolso(db))!
    ok(await salvarOrcamento(db, 310000, aberto.itens, aberto, HOJE))
    const r = await salvarOrcamento(db, 999900, [], aberto, HOJE)
    expect(r.estado).toBe('mudou')
    if (r.estado === 'mudou') expect(r.atual?.renda_mensal_cents).toBe(310000)
    expect((await bolso(db))?.renda_mensal_cents).toBe(310000)
    // quem abriu sem orçamento e encontra um criado em outro aparelho também recebe "mudou"
    expect((await salvarOrcamento(db, 1, [], null, HOJE)).estado).toBe('mudou')
  })

  it('o desfazer não sobrescreve o que mudou depois nem apaga meta que já tem valor guardado', async () => {
    const aberto = (await bolso(db))!
    const r1 = ok(await salvarOrcamento(db, 310000, aberto.itens, aberto, HOJE))
    ok(await salvarOrcamento(db, 320000, aberto.itens, (await bolso(db))!, HOJE))
    expect(await desfazerOrcamento(db, r1.desfazer)).toBe(false)
    expect((await bolso(db))?.renda_mensal_cents).toBe(320000)

    const r2 = ok(await salvarOrcamento(db, 320000, aberto.itens, (await bolso(db))!, HOJE, [{ nome: 'Carro', alvo: '20.000,00', guardado: '', mensal: '' }]))
    const carro = r2.bolso.metas.find((m) => m.nome === 'Carro')!
    await registrarAporte(db, { meta_id: carro.id, amount_cents: 1000, day: HOJE, registered_day: HOJE })
    expect(await desfazerOrcamento(db, r2.desfazer)).toBe(false)
    expect((await bolso(db))?.metas.map((m) => m.nome)).toEqual(['Viagem', 'Carro'])
  })
})

describe('sem mudança de formato', () => {
  it('versões iguais e o backup exportado depois continua válido e restaura o orçamento criado na tela', async () => {
    expect([VERSAO_BANCO, CONFIG.schemaVersion, FORMATO]).toEqual([5, 7, 7])
    ok(await salvarOrcamento(db, 250000, [novo({})], null, HOJE, [{ nome: 'Reserva', alvo: '1.000,00', guardado: '', mensal: '' }]))
    const d = await carregarTudo(db)
    const backup = JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config)))
    expect(Object.keys(backup).sort()).toEqual(['app', 'configuracao', 'exported_at', 'schema_version', 'tabelas'])
    expect(Object.keys(backup.configuracao.bolso).sort()).toEqual(['itens', 'metas', 'origem', 'renda_mensal_cents'])
    const lido = validarBackup(backup)
    if (!lido.ok) throw new Error(lido.erro)
    const destino = await abrirBanco(`bolso-orcamento-restaura-${n++}`)
    await importarTabelas(destino, lido.tabelas, lido.configuracao, HOJE)
    expect(await bolso(destino)).toEqual(d.config.bolso)
    expect(await gastos(destino)).toEqual(await gastos(db))
  })
})
