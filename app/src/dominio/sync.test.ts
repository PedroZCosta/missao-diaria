import { describe, expect, it } from 'vitest'
import { carimboDoDia, idSync, proximoCarimbo } from './sync'

describe('relógio híbrido do aparelho', () => {
  const AGORA = Date.parse('2026-12-07T15:00:00.000Z')
  it('sem carimbo anterior usa a hora do aparelho, em ISO UTC com milissegundos', () => {
    expect(proximoCarimbo(AGORA, 0, null)).toBe('2026-12-07T15:00:00.000Z')
  })
  it('relógio certo e carimbo anterior mais antigo: vale a hora do aparelho', () => {
    expect(proximoCarimbo(AGORA, 0, '2026-12-07T14:59:59.999Z')).toBe('2026-12-07T15:00:00.000Z')
  })
  it('relógio atrasado nunca anda para trás: último carimbo emitido ou visto mais 1 ms', () => {
    expect(proximoCarimbo(AGORA, 0, '2026-12-08T09:30:00.000Z')).toBe('2026-12-08T09:30:00.001Z')
    expect(proximoCarimbo(AGORA, 0, '2026-12-07T15:00:00.000Z')).toBe('2026-12-07T15:00:00.001Z')
  })
  it('aplica o desvio medido contra o servidor, para mais e para menos', () => {
    expect(proximoCarimbo(AGORA, 600_000, null)).toBe('2026-12-07T15:10:00.000Z')
    expect(proximoCarimbo(AGORA, -600_000, null)).toBe('2026-12-07T14:50:00.000Z')
    expect(proximoCarimbo(AGORA, -600_000, '2026-12-07T14:55:00.000Z')).toBe('2026-12-07T14:55:00.001Z')
  })
  it('estado guardado ilegível não quebra: vale a hora do aparelho', () => {
    expect(proximoCarimbo(AGORA, Number.NaN, 'lixo')).toBe('2026-12-07T15:00:00.000Z')
  })
})

describe('id de sincronização e carimbos fixos', () => {
  it('usa a chave local de cada tabela e junta a chave composta dos fixos removidos', () => {
    expect(idSync('checkins', { id: '2026-12-07:morning', day: '2026-12-07' })).toBe('2026-12-07:morning')
    expect(idSync('expenses', { id: 'fixo:2026-12:streaming', day: '2026-12-10' })).toBe('fixo:2026-12:streaming')
    expect(idSync('water_logs', { day: '2026-12-07' })).toBe('2026-12-07')
    expect(idSync('rest_days', { day: '2026-12-06' })).toBe('2026-12-06')
    expect(idSync('fixed_removals', { mes: '2026-12', item_id: 'streaming' })).toBe('2026-12:streaming')
  })
  it('o carimbo da migração (meio-dia) fica acima do carimbo de fixo automático (meia-noite) do mesmo dia', () => {
    expect(carimboDoDia('2026-12-10', '00')).toBe('2026-12-10T00:00:00.000Z')
    expect(carimboDoDia('2026-12-10', '12') > carimboDoDia('2026-12-10', '00')).toBe(true)
  })
})
