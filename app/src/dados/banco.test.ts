import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { abrirBanco, alternarMeta, carregarTudo, importarTabelas, salvarAgua, salvarConfig, salvarManha, salvarNoite, tabelasDe, type Banco } from './banco'
import { somaXp } from '../dominio/xp'
import { personalizacaoPadrao } from '../dominio/personalizacao'

let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`teste-${n++}`)
})
const DIA = '2026-12-07'
const manha = { day: DIA, pesoKg: 84.2, sleepHours: 8, energy: 4, goals: [
  { title: 'Treino às 20h', area_slug: 'treino' as const }, { title: '', area_slug: 'trabalho' as const }, { title: 'Estudar', area_slug: 'estudo' as const },
] }

describe('gravação local', () => {
  it('reenviar o check-in da manhã mantém um só registro e não duplica XP (CA1, CA2)', async () => {
    await salvarManha(db, manha)
    await salvarManha(db, { ...manha, pesoKg: 83.9 })
    const d = await carregarTudo(db)
    expect(d.checkins.filter((c) => c.kind === 'morning')).toHaveLength(1)
    expect(d.weights).toHaveLength(1)
    expect(d.weights[0].weight_kg).toBe(83.9)
    expect(d.goals).toHaveLength(2)
    expect(somaXp(d.xp_events)).toBe(10 + 10 + 5) // manhã, sono 8 h, peso
  })
  it('salvar parcial só com o peso grava sem erro (CA3)', async () => {
    await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: null, energy: null, goals: [] })
    const d = await carregarTudo(db)
    expect(d.checkins[0].energy).toBeNull()
    expect(somaXp(d.xp_events)).toBe(15)
  })
  it('água: desmarcar e remarcar termina com 20 XP, uma vez (CA45)', async () => {
    const cheio = { bottle1: true, bottle2: true, half_cups: 0 }
    await salvarAgua(db, DIA, cheio)
    await salvarAgua(db, DIA, { ...cheio, bottle2: false })
    expect(somaXp((await carregarTudo(db)).xp_events)).toBe(0)
    await salvarAgua(db, DIA, cheio)
    const d = await carregarTudo(db)
    expect(somaXp(d.xp_events)).toBe(20)
    expect(d.water_logs[0].xp_granted).toBe(true)
  })
  it('noite: metas, treino, dieta e gastos substituem no reenvio (CA12, CA46)', async () => {
    await salvarManha(db, manha)
    const entrada = {
      day: DIA, workout: 'done' as const, diet: 3 as const, water: { bottle1: true, bottle2: true, half_cups: 0 },
      goalsDone: { [`${DIA}:1`]: true, [`${DIA}:3`]: true }, expenses: [{ category: 'Mercado', amount_cents: 12345 }],
    }
    await salvarNoite(db, entrada)
    await salvarNoite(db, entrada)
    const d = await carregarTudo(db)
    expect(d.expenses).toHaveLength(1)
    expect(d.water_logs[0].total_ml).toBe(3000)
    // manhã 10 + sono 10 + peso 5 + noite 10 + 2 metas 30 + treino 30 + dieta 15 + água 20
    expect(somaXp(d.xp_events)).toBe(130)
  })
  it('alternar meta soma e remove o XP da meta', async () => {
    await salvarManha(db, manha)
    await alternarMeta(db, `${DIA}:1`)
    expect(somaXp((await carregarTudo(db)).xp_events)).toBe(25 + 15)
    await alternarMeta(db, `${DIA}:1`)
    expect(somaXp((await carregarTudo(db)).xp_events)).toBe(25)
  })
  it('importar substitui os dados e o ciclo exportar/importar preserva tudo', async () => {
    await salvarManha(db, manha)
    const antes = tabelasDe(await carregarTudo(db))
    const outro = await abrirBanco('teste-outro')
    await importarTabelas(outro, antes)
    expect(tabelasDe(await carregarTudo(outro))).toEqual(antes)
    await importarTabelas(outro, { ...antes, checkins: [], goals: [], weights: [], xp_events: [] })
    expect((await carregarTudo(outro)).checkins).toHaveLength(0)
  })
  it('banco novo traz a configuração padrão; salvar e importar guardam a configuração', async () => {
    expect((await carregarTudo(db)).config).toEqual(personalizacaoPadrao())
    const cfg = { ...personalizacaoPadrao(), nome: 'Ana' }
    await salvarConfig(db, cfg)
    expect((await carregarTudo(db)).config.nome).toBe('Ana')
    const outro = await abrirBanco('teste-config')
    await importarTabelas(outro, tabelasDe(await carregarTudo(db)), cfg)
    expect((await carregarTudo(outro)).config.nome).toBe('Ana')
    await importarTabelas(outro, tabelasDe(await carregarTudo(db)), null) // backup v1 mantém a atual
    expect((await carregarTudo(outro)).config.nome).toBe('Ana')
  })
})
