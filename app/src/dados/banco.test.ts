import 'fake-indexeddb/auto'
import { openDB } from 'idb'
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
const semCarimbo = (t: object) => JSON.parse(JSON.stringify(t, (k, v) => (k === 'updated_at' ? undefined : v))) // restaurar carimba de novo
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
    expect(semCarimbo(tabelasDe(await carregarTudo(outro)))).toEqual(semCarimbo(antes))
    await importarTabelas(outro, { ...antes, checkins: [], goals: [], weights: [], xp_events: [] })
    expect((await carregarTudo(outro)).checkins).toHaveLength(0)
  })
  it('banco novo já nasce com as stores de aportes e de fixos removidos', async () => {
    expect([...db.objectStoreNames]).toEqual(expect.arrayContaining(['savings_deposits', 'fixed_removals']))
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

/** Recria o banco como o app publicado o deixava: versão 2 do IndexedDB, 8 stores, sem as novas (RN58, CA85). */
async function criarBancoV2(nome: string) {
  const antigo = await openDB(nome, 2, {
    upgrade(d) {
      d.createObjectStore('checkins', { keyPath: 'id' })
      d.createObjectStore('goals', { keyPath: 'id' }).createIndex('por_dia', 'day')
      d.createObjectStore('weights', { keyPath: 'id' })
      d.createObjectStore('expenses', { keyPath: 'id' }).createIndex('por_dia', 'day')
      d.createObjectStore('water_logs', { keyPath: 'day' })
      d.createObjectStore('xp_events', { keyPath: 'id' }).createIndex('por_dia', 'day')
      d.createObjectStore('rest_days', { keyPath: 'day' })
      d.createObjectStore('meta', { keyPath: 'key' })
    },
  })
  const t = antigo.transaction(['checkins', 'goals', 'weights', 'expenses', 'water_logs', 'xp_events', 'rest_days', 'meta'], 'readwrite')
  await t.objectStore('checkins').put({ id: '2026-12-06:morning', day: '2026-12-06', kind: 'morning', sleep_hours: 7.5, sleep_quality: null, energy: 3, workout_status: null, diet_score: null, created_at: '2026-12-06T10:00:00.000Z', updated_at: '2026-12-06T10:00:00.000Z' })
  await t.objectStore('checkins').put({ id: '2026-12-06:night', day: '2026-12-06', kind: 'night', sleep_hours: null, sleep_quality: null, energy: null, workout_status: 'done', diet_score: 3, created_at: '2026-12-07T01:00:00.000Z', updated_at: '2026-12-07T01:00:00.000Z' })
  await t.objectStore('goals').put({ id: '2026-12-06:1', day: '2026-12-06', position: 1, title: 'Caminhar', area_slug: 'treino', done: true, updated_at: '2026-12-06T10:00:00.000Z' })
  await t.objectStore('weights').put({ id: '2026-12-06:manual', day: '2026-12-06', weight_kg: 72.4, source: 'manual', measured_at: '2026-12-06T10:00:00.000Z' })
  await t.objectStore('expenses').put({ id: 'g1', day: '2026-12-06', category: 'Mercado', amount_cents: 4590, note: null, checkin_id: '2026-12-06:night' })
  await t.objectStore('expenses').put({ id: 'g2', day: '2026-11-20', category: 'Pet', amount_cents: 1200, note: null, checkin_id: null })
  await t.objectStore('water_logs').put({ day: '2026-12-06', bottle1: true, bottle2: true, half_cups: 0, total_ml: 3000, xp_granted: true })
  await t.objectStore('xp_events').put({ id: 'checkin_morning:2026-12-06', day: '2026-12-06', area_slug: null, points: 10, reason: 'checkin_morning', source_id: '2026-12-06' })
  await t.objectStore('rest_days').put({ day: '2026-12-05' })
  await t.objectStore('meta').put({ key: 'configuracao', value: JSON.stringify({ ...personalizacaoPadrao(), nome: 'Ana' }) })
  await t.objectStore('meta').put({ key: 'ultimo_export', value: '2026-12-01T12:00:00.000Z' })
  await t.done
  antigo.close()
}

describe('atualização do banco de quem já usa o app (RN58, CA85)', () => {
  it('abre um IndexedDB v2 com dados, mantém tudo, cria as stores novas e salva o check-in da noite', async () => {
    await criarBancoV2('legado-v2')
    const novo = await abrirBanco('legado-v2')
    expect(novo.version).toBeGreaterThanOrEqual(3)
    expect([...novo.objectStoreNames]).toEqual(expect.arrayContaining(['savings_deposits', 'fixed_removals', 'checkins', 'meta']))
    const d = await carregarTudo(novo)
    expect(d.checkins).toHaveLength(2)
    expect(d.goals).toHaveLength(1)
    expect(d.weights[0].weight_kg).toBe(72.4)
    expect(d.expenses.map((e) => e.id).sort()).toEqual(['g1', 'g2'])
    expect(d.water_logs).toHaveLength(1)
    expect(d.xp_events).toHaveLength(1)
    expect(d.rest_days).toHaveLength(1)
    expect(d.config.nome).toBe('Ana')
    expect(d.config.bolso).toBeNull()
    expect(d.ultimoExport).toBe('2026-12-01T12:00:00.000Z')
    expect(d.savings_deposits).toEqual([])
    expect(d.fixed_removals).toEqual([])
    // salvar depois da atualização não pode quebrar (abrirTx abre todas as stores)
    await salvarNoite(novo, { day: DIA, workout: 'rest', diet: 2, water: { bottle1: true, bottle2: false, half_cups: 1 }, goalsDone: {}, expenses: [{ category: 'Lazer', amount_cents: 3000 }] })
    const depois = await carregarTudo(novo)
    expect(depois.checkins).toHaveLength(3)
    expect(depois.expenses).toHaveLength(3)
    expect(depois.weights).toHaveLength(1)
    novo.close()
    // reabrir de novo na versão nova não refaz nem apaga nada
    const outraVez = await abrirBanco('legado-v2')
    expect((await carregarTudo(outraVez)).checkins).toHaveLength(3)
    outraVez.close()
  })
})
