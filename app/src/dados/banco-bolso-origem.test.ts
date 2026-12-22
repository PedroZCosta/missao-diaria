import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { abrirBanco, carregarTudo, importarConfiguracao, importarTabelas, mudarOrigemDoAporte, registrarAporte, tabelasDe, type Banco } from './banco'
import { montarBackup, validarArquivoConfiguracao, validarBackup } from '../dominio/backup'

// Origem do valor guardado ("deste mês" ou "já estava guardado"). Configuração fictícia.
const arquivo = {
  app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome: 'Ana',
  bolso: {
    renda_mensal_cents: 300000, itens: [],
    metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 0, aporte_mensal_cents: 15000, ativa: true }],
  },
}
const cfg = () => {
  const r = validarArquivoConfiguracao(arquivo)
  if (!r.ok) throw new Error(r.erro)
  return r.config
}

let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`bolso-origem-${n++}`)
  await importarConfiguracao(db, cfg(), '2026-12-10')
})

describe('origem do valor guardado no banco', () => {
  it('grava a origem escolhida, troca depois sem mexer no valor nem no XP, e deixa a troca pendente para sincronizar', async () => {
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 20000, day: '2026-12-10', registered_day: '2026-12-10', from_savings: true })
    const antes = await carregarTudo(db)
    const a = antes.savings_deposits[0]
    expect(a.from_savings).toBe(true)
    expect(await mudarOrigemDoAporte(db, a.id, false)).toBe(true)
    const depois = await carregarTudo(db)
    expect(depois.savings_deposits[0]).toMatchObject({ id: a.id, amount_cents: 20000, day: '2026-12-10', from_savings: false })
    expect(depois.savings_deposits[0].updated_at > a.updated_at).toBe(true)
    expect(depois.xp_events).toEqual(antes.xp_events)
    expect((await db.getAll('sync_pendentes')).some((p) => p.tabela === 'savings_deposits' && p.id === a.id)).toBe(true)
  })
  it('valor que sumiu devolve falso e não cria nada', async () => {
    expect(await mudarOrigemDoAporte(db, 'nao-existe', true)).toBe(false)
    expect((await carregarTudo(db)).savings_deposits).toEqual([])
  })
  it('backup: ida e volta com o campo, e registro antigo sem o campo continua aceito', async () => {
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 20000, day: '2026-12-10', registered_day: '2026-12-10', from_savings: true })
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 5000, day: '2026-12-09', registered_day: '2026-12-10' })
    const d = await carregarTudo(db)
    const bk = JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date('2026-12-10T12:00:00Z'), d.config)))
    const r = validarBackup(bk)
    if (!r.ok) throw new Error(r.erro)
    const vazio = await abrirBanco(`bolso-origem-vazio-${n++}`)
    await importarTabelas(vazio, r.tabelas, r.configuracao, '2026-12-10')
    const lidos = (await carregarTudo(vazio)).savings_deposits.sort((x, y) => x.amount_cents - y.amount_cents)
    expect(lidos[0]).not.toHaveProperty('from_savings')
    expect(lidos[1].from_savings).toBe(true)
    bk.tabelas.savings_deposits[0].from_savings = 'sim'
    expect(validarBackup(bk).ok).toBe(false)
  })
})
