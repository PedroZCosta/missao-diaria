import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { abrirBanco, apagarEvento, apagarOcorrencia, carregarTudo, desfazerEvento, restaurarEvento, salvarEvento, salvarExcecao, type Banco } from './banco'
import type { CamposEvento } from '../dominio/agenda'
import type { AgendaEvent } from '../dominio/tipos'

// Contrato "Perguntar na Agenda com ajustes", seção 2.2: carimbo conferido na transação (`esperado`), o "depois" devolvido e o
// `desfazerEvento` que não sobrescreve o que mudou depois. Tudo fictício.
let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`agenda-conversa-${n++}`)
})
const campos = (c: Partial<CamposEvento> = {}): CamposEvento =>
  ({ title: 'Dentista', area_slug: 'comunidade', day: '2026-12-09', start: '14:00', duration_min: 60, note: 'Sala 2', weekdays: [], until: null, ...c })
const SERIE = { title: 'Treino', area_slug: 'treino' as const, start: '07:00', duration_min: 60, weekdays: [1, 3, 5], until: '2027-03-02', day: '2026-12-07' }
const eventos = async () => (await carregarTudo(db)).events
const um = async (id: string) => (await eventos()).find((e) => e.id === id) ?? null
const espera = () => new Promise((ok) => setTimeout(ok, 5))
const dia = (day: string) => ({ day, start: '18:00', duration_min: 60, title: 'Treino', area_slug: 'treino' as const, note: null })

describe('gravação com o carimbo esperado', () => {
  it('salvarEvento devolve antes e depois relidos; com carimbo certo grava, com carimbo velho ou registro sumido não grava', async () => {
    const criado = await salvarEvento(db, 'd', campos())
    expect(criado).toMatchObject({ estado: 'ok', antes: null, depois: { id: 'd', title: 'Dentista', note: 'Sala 2' } })
    const copia = criado.depois as AgendaEvent
    await espera()
    const r = await salvarEvento(db, 'd', campos({ day: '2026-12-10' }), copia, copia.updated_at)
    expect(r.estado).toBe('ok')
    expect(r.antes).toEqual(copia)
    expect(r.depois).toEqual(await um('d'))
    expect(r.depois?.updated_at).not.toBe(copia.updated_at)
    // a cópia antiga não vale mais: nada é gravado
    const velho = await salvarEvento(db, 'd', campos({ start: '16:00' }), copia, copia.updated_at)
    expect(velho).toEqual({ estado: 'mudou', antes: r.depois, depois: null })
    expect((await um('d'))?.start).toBe('14:00')
    await apagarEvento(db, 'd')
    expect(await salvarEvento(db, 'd', campos(), copia, copia.updated_at)).toEqual({ estado: 'apagado', antes: null, depois: null })
    expect(await eventos()).toEqual([])
  })
  it('sem `esperado`, a tela continua igual: o evento apagado em outro aparelho é recriado a partir do original (RN230)', async () => {
    const { depois } = await salvarEvento(db, 'd', campos())
    await apagarEvento(db, 'd')
    const r = await salvarEvento(db, 'd', campos({ title: 'Dentista novo' }), depois)
    expect(r).toMatchObject({ estado: 'ok', antes: null, depois: { title: 'Dentista novo' } })
  })
  it('apagarEvento com carimbo velho não apaga', async () => {
    const { depois } = await salvarEvento(db, 'd', campos())
    await espera()
    await salvarEvento(db, 'd', campos({ start: '15:00' }))
    expect((await apagarEvento(db, 'd', depois?.updated_at)).estado).toBe('mudou')
    expect(await um('d')).not.toBeNull()
    const atual = await um('d')
    expect(await apagarEvento(db, 'd', atual?.updated_at)).toEqual({ estado: 'ok', antes: atual, depois: null })
    expect(await um('d')).toBeNull()
  })
  it('salvarExcecao e apagarOcorrencia conferem o carimbo e devolvem o registro depois de gravar; teto segue igual', async () => {
    const { depois: serie } = await salvarEvento(db, 's', campos(SERIE))
    await espera()
    const r = await salvarExcecao(db, 's', '2026-12-11', dia('2026-12-11'), serie?.updated_at)
    expect(r.estado).toBe('ok')
    expect(r.depois?.exceptions['2026-12-11']).toMatchObject({ deleted: false, start: '18:00' })
    expect((await apagarOcorrencia(db, 's', '2026-12-14', serie?.updated_at)).estado).toBe('mudou')
    expect((await um('s'))?.exceptions).not.toHaveProperty('2026-12-14')
    const a = await apagarOcorrencia(db, 's', '2026-12-14', r.depois?.updated_at)
    expect(a.estado).toBe('ok')
    expect(a.depois?.exceptions['2026-12-14']).toEqual({ deleted: true })
    const cheias = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`2027-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, { deleted: true as const }]))
    await restaurarEvento(db, { ...(a.depois as AgendaEvent), id: 'cheia', weekdays: [0, 1, 2, 3, 4, 5, 6], until: null, exceptions: cheias })
    const cheia = await um('cheia')
    expect(await salvarExcecao(db, 'cheia', '2028-06-01', dia('2028-06-02'), cheia?.updated_at)).toMatchObject({ estado: 'teto', depois: null })
  })
})

describe('desfazerEvento', () => {
  it('desfaz criar apagando, editar regravando o antes, e apagar trazendo de volta', async () => {
    const criado = await salvarEvento(db, 'd', campos())
    expect(await desfazerEvento(db, criado.antes, criado.depois)).toBe(true)
    expect(await um('d')).toBeNull()

    const { depois: base } = await salvarEvento(db, 'd', campos())
    await espera()
    const editado = await salvarEvento(db, 'd', campos({ day: '2026-12-10' }), base, base?.updated_at)
    expect(await desfazerEvento(db, editado.antes, editado.depois)).toBe(true)
    expect({ ...(await um('d')), updated_at: '' }).toEqual({ ...base, updated_at: '' })

    const atual = await um('d')
    const apagado = await apagarEvento(db, 'd', atual?.updated_at)
    expect(await desfazerEvento(db, apagado.antes, apagado.depois)).toBe(true)
    expect({ ...(await um('d')), updated_at: '' }).toEqual({ ...atual, updated_at: '' })
  })
  it('desfaz mover um dia e apagar um dia da série', async () => {
    const { depois: serie } = await salvarEvento(db, 's', campos(SERIE))
    const movido = await salvarExcecao(db, 's', '2026-12-11', dia('2026-12-11'), serie?.updated_at)
    expect(await desfazerEvento(db, movido.antes, movido.depois)).toBe(true)
    expect((await um('s'))?.exceptions).toEqual({})
    const s = await um('s')
    const apagado = await apagarOcorrencia(db, 's', '2026-12-11', s?.updated_at)
    expect(await desfazerEvento(db, apagado.antes, apagado.depois)).toBe(true)
    expect((await um('s'))?.exceptions).toEqual({})
  })
  it('recusa, sem gravar, quando o evento mudou depois ou voltou por outro aparelho', async () => {
    const { depois: base } = await salvarEvento(db, 'd', campos())
    await espera()
    const editado = await salvarEvento(db, 'd', campos({ day: '2026-12-10' }), base, base?.updated_at)
    await espera()
    await salvarEvento(db, 'd', campos({ day: '2026-12-11' }))
    expect(await desfazerEvento(db, editado.antes, editado.depois)).toBe(false)
    expect((await um('d'))?.day).toBe('2026-12-11')
    const atual = await um('d')
    const apagado = await apagarEvento(db, 'd', atual?.updated_at)
    await salvarEvento(db, 'd', campos({ title: 'Recriado' }))
    expect(await desfazerEvento(db, apagado.antes, apagado.depois)).toBe(false)
    expect((await um('d'))?.title).toBe('Recriado')
    expect(await desfazerEvento(db, null, null)).toBe(false)
  })
})
