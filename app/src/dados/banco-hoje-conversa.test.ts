import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirBanco, alternarMeta, carregarTudo, definirMetaDoDia, desfazerAgua, desfazerMetaDoDia, desfazerPeso, registrarPeso, salvarAgua, salvarManha, somarAgua, type Banco,
} from './banco'
import { pesosPorDia, xpDoDia } from './derivados'

// Contrato "Perguntar no Hoje com ajustes", seção 2.2: carimbo conferido na transação (`esperado`), antes e depois relidos, XP
// recalculado e o desfazer que não sobrescreve o que mudou depois. Tudo fictício.
const DIA = '2026-12-09'
let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`hoje-conversa-${n++}`)
})
const espera = () => new Promise((ok) => setTimeout(ok, 5))
const tudo = () => carregarTudo(db)
const agua = async () => (await tudo()).water_logs.find((w) => w.day === DIA) ?? null
const metas = async () => (await tudo()).goals
const manual = async () => (await tudo()).weights.find((w) => w.id === `${DIA}:manual`) ?? null
const xpAgua = async () => (await tudo()).xp_events.filter((e) => e.day === DIA && e.reason === 'water').length
const manha = (goals: { title: string; area_slug: 'estudo' | 'treino' }[] = [], pesoKg: number | null = null) =>
  salvarManha(db, { day: DIA, pesoKg, sleepHours: 7, energy: 4, goals })

describe('somarAgua e desfazerAgua', () => {
  it('sem registro: soma sobre zero, devolve antes nulo, e o desfazer grava o dia vazio', async () => {
    const r = await somarAgua(db, DIA, 1500, null)
    expect(r).toMatchObject({ estado: 'ok', antes: null, depois: { day: DIA, bottle1: true, bottle2: false, half_cups: 0, total_ml: 1500 } })
    if (r.estado !== 'ok') throw new Error('era ok')
    expect(r.depois).toEqual(await agua())
    expect(await desfazerAgua(db, r.antes, r.depois)).toBe(true)
    expect(await agua()).toMatchObject({ bottle1: false, bottle2: false, half_cups: 0, total_ml: 0 })
  })
  it('é sempre acréscimo sobre o total gravado, e cruza a meta com XP; o desfazer tira o XP', async () => {
    await salvarAgua(db, DIA, { bottle1: false, bottle2: false, half_cups: 4 })
    const copia = await agua()
    await espera()
    const r = await somarAgua(db, DIA, 2000, copia?.updated_at ?? null)
    if (r.estado !== 'ok') throw new Error(r.estado)
    expect(r.antes).toEqual(copia)
    expect(r.depois).toMatchObject({ bottle1: true, bottle2: true, half_cups: 0, total_ml: 3000, xp_granted: true })
    expect(await xpAgua()).toBe(1)
    expect(await desfazerAgua(db, r.antes, r.depois)).toBe(true)
    expect(await agua()).toMatchObject({ bottle1: false, bottle2: false, half_cups: 4, total_ml: 1000, xp_granted: false })
    expect(await xpAgua()).toBe(0)
  })
  it('esperado divergente: a garrafa tocada na tela depois da cópia vence a proposta, sem gravar', async () => {
    await salvarAgua(db, DIA, { bottle1: false, bottle2: false, half_cups: 2 })
    const copia = await agua()
    await espera()
    await salvarAgua(db, DIA, { bottle1: true, bottle2: false, half_cups: 2 })
    const atual = await agua()
    expect(await somarAgua(db, DIA, 500, copia?.updated_at ?? null)).toEqual({ estado: 'mudou', atual })
    // registro que apareceu depois de uma cópia sem registro também vence
    expect((await somarAgua(db, DIA, 500, null)).estado).toBe('mudou')
    expect((await agua())?.total_ml).toBe(2000)
  })
  it('inválido: acréscimo não inteiro, zero, negativo, que some no arredondamento ou que passa de 6 L', async () => {
    for (const ml of [0, -500, 1500.5, 100]) expect(await somarAgua(db, DIA, ml, null)).toEqual({ estado: 'invalido' })
    const r = await somarAgua(db, DIA, 5000, null)
    if (r.estado !== 'ok') throw new Error(r.estado)
    expect(await somarAgua(db, DIA, 1500, r.depois.updated_at)).toEqual({ estado: 'invalido' })
    expect((await somarAgua(db, DIA, 1000, r.depois.updated_at)).estado).toBe('ok')
    expect((await agua())?.total_ml).toBe(6000)
  })
  it('desfazer recusado quando a água mudou depois', async () => {
    const r = await somarAgua(db, DIA, 500, null)
    if (r.estado !== 'ok') throw new Error(r.estado)
    await espera()
    await salvarAgua(db, DIA, { bottle1: true, bottle2: false, half_cups: 2 })
    expect(await desfazerAgua(db, r.antes, r.depois)).toBe(false)
    expect((await agua())?.total_ml).toBe(2000)
  })
})

describe('definirMetaDoDia e desfazerMetaDoDia', () => {
  it('define sem alternar, só com o carimbo certo, recalcula o XP e o desfazer volta', async () => {
    await manha([{ title: 'Ler 10 páginas', area_slug: 'estudo' }, { title: 'Caminhar 20 minutos', area_slug: 'treino' }])
    const [m1] = await metas()
    const xpAntes = xpDoDia(await tudo(), DIA)
    await espera()
    const r = await definirMetaDoDia(db, m1.id, true, m1.updated_at)
    if (r.estado !== 'ok') throw new Error(r.estado)
    expect(r.antes).toEqual(m1)
    expect(r.depois).toMatchObject({ id: m1.id, title: 'Ler 10 páginas', area_slug: 'estudo', position: 1, done: true })
    expect(xpDoDia(await tudo(), DIA)).toBeGreaterThan(xpAntes)
    // já no estado pedido: mudou, nunca desmarca por engano
    expect(await definirMetaDoDia(db, m1.id, true, r.depois.updated_at)).toEqual({ estado: 'mudou', atual: r.depois })
    expect(await desfazerMetaDoDia(db, r.antes as typeof m1, r.depois)).toBe(true)
    expect((await metas()).find((g) => g.id === m1.id)?.done).toBe(false)
    expect(xpDoDia(await tudo(), DIA)).toBe(xpAntes)
  })
  it('esperado divergente (marcada na tela) e meta sumida (linha limpa no check-in) não gravam', async () => {
    await manha([{ title: 'Ler 10 páginas', area_slug: 'estudo' }, { title: 'Caminhar 20 minutos', area_slug: 'treino' }])
    const [m1, m2] = await metas()
    await espera()
    await alternarMeta(db, m1.id)
    await alternarMeta(db, m1.id)
    const atual = (await metas()).find((g) => g.id === m1.id)
    expect(await definirMetaDoDia(db, m1.id, true, m1.updated_at)).toEqual({ estado: 'mudou', atual })
    expect(atual?.done).toBe(false)
    await manha([{ title: 'Ler 10 páginas', area_slug: 'estudo' }])
    expect(await definirMetaDoDia(db, m2.id, true, m2.updated_at)).toEqual({ estado: 'mudou', atual: null })
  })
  it('desfazer recusado quando a meta mudou depois', async () => {
    await manha([{ title: 'Ler 10 páginas', area_slug: 'estudo' }])
    const [m1] = await metas()
    const r = await definirMetaDoDia(db, m1.id, true, m1.updated_at)
    if (r.estado !== 'ok') throw new Error(r.estado)
    await espera()
    await alternarMeta(db, m1.id)
    await alternarMeta(db, m1.id)
    expect(await desfazerMetaDoDia(db, m1, r.depois)).toBe(false)
    expect((await metas())[0].done).toBe(true)
  })
})

describe('registrarPeso e desfazerPeso', () => {
  it('grava o manual do dia sem tocar no check-in, dá o XP do peso e o desfazer apaga o manual', async () => {
    await manha()
    const checkin = (await tudo()).checkins
    const xpAntes = xpDoDia(await tudo(), DIA)
    const r = await registrarPeso(db, DIA, 70.25, null, null)
    if (r.estado !== 'ok') throw new Error(r.estado)
    expect(r).toMatchObject({ antes: null, depois: { id: `${DIA}:manual`, day: DIA, weight_kg: 70.3, source: 'manual' } })
    expect((await tudo()).checkins).toEqual(checkin)
    expect(xpDoDia(await tudo(), DIA)).toBe(xpAntes + 5)
    expect(await desfazerPeso(db, r.antes, r.depois)).toBe(true)
    expect(await manual()).toBeNull()
    expect(xpDoDia(await tudo(), DIA)).toBe(xpAntes)
  })
  it('troca o peso manual e o desfazer devolve o anterior; com Atalhos, desfazer volta a valer o de Atalhos', async () => {
    await manha([], 72)
    const copia = await manual()
    await espera()
    const r = await registrarPeso(db, DIA, 70.0, copia?.updated_at ?? null, null)
    if (r.estado !== 'ok') throw new Error(r.estado)
    expect(r.antes).toEqual(copia)
    expect(await desfazerPeso(db, r.antes, r.depois)).toBe(true)
    expect((await manual())?.weight_kg).toBe(72)

    const outro = await abrirBanco(`hoje-conversa-atalhos-${n++}`)
    await outro.put('weights', { id: `${DIA}:shortcuts`, day: DIA, weight_kg: 73.5, source: 'shortcuts', measured_at: '2026-12-09T10:00:00.000Z', updated_at: 'x' })
    const s = await registrarPeso(outro, DIA, 71.5, null, 'x')
    if (s.estado !== 'ok') throw new Error(s.estado)
    expect(pesosPorDia(await carregarTudo(outro)).find((p) => p.dia === DIA)?.kg).toBe(71.5)
    expect(await desfazerPeso(outro, s.antes, s.depois)).toBe(true)
    expect(pesosPorDia(await carregarTudo(outro)).find((p) => p.dia === DIA)?.kg).toBe(73.5)
  })
  it('esperado divergente: check-in da manhã gravou peso depois da cópia; peso fora de 30 a 300 é inválido', async () => {
    await manha([], 72)
    expect((await registrarPeso(db, DIA, 70.0, null, null)).estado).toBe('mudou')
    expect((await manual())?.weight_kg).toBe(72)
    for (const kg of [29.9, 300.1, Number.NaN]) expect(await registrarPeso(db, DIA, kg, null, null)).toEqual({ estado: 'invalido' })
  })
  it('peso de Atalhos que chegou ou mudou depois da cópia vence a proposta, sem gravar', async () => {
    // a cópia não tinha Atalhos, e o peso de Atalhos chegou antes do toque
    await db.put('weights', { id: `${DIA}:shortcuts`, day: DIA, weight_kg: 73.5, source: 'shortcuts', measured_at: '2026-12-09T10:00:00.000Z', updated_at: 'a1' })
    expect(await registrarPeso(db, DIA, 70.0, null, null)).toEqual({ estado: 'mudou', atual: null })
    // a cópia tinha Atalhos com outro carimbo
    await db.put('weights', { id: `${DIA}:shortcuts`, day: DIA, weight_kg: 72.5, source: 'shortcuts', measured_at: '2026-12-09T11:00:00.000Z', updated_at: 'a2' })
    expect((await registrarPeso(db, DIA, 70.0, null, 'a1')).estado).toBe('mudou')
    expect(await manual()).toBeNull()
    expect((await registrarPeso(db, DIA, 70.0, null, 'a2')).estado).toBe('ok')
  })
  it('desfazer recusado quando o peso mudou depois', async () => {
    const r = await registrarPeso(db, DIA, 70.0, null, null)
    if (r.estado !== 'ok') throw new Error(r.estado)
    await espera()
    await manha([], 69)
    expect(await desfazerPeso(db, r.antes, r.depois)).toBe(false)
    expect((await manual())?.weight_kg).toBe(69)
  })
})
