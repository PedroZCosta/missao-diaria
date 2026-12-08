import { describe, expect, it } from 'vitest'
import { resumoDosRecusados } from './sync-textos'

describe('registros recusados no envio', () => {
  it('mostra cada tabela uma vez só, com a contagem quando há mais de um registro', () => {
    const tres = [{ tabela: 'events', dia: '2026-12-05' }, { tabela: 'events', dia: '2026-12-06' }, { tabela: 'events', dia: null }]
    expect(resumoDosRecusados(tres)).toBe('eventos da agenda (3)')
    expect(resumoDosRecusados([...tres, { tabela: 'expenses', dia: '2026-12-05' }])).toBe('eventos da agenda (3), gastos de 05/12/2026')
  })
  it('com um registro só mostra o dia (ou o mês); tabela desconhecida vale como configuração', () => {
    expect(resumoDosRecusados([{ tabela: 'fixed_removals', dia: '2026-12' }])).toBe('fixos removidos do mês de 2026-12')
    expect(resumoDosRecusados([{ tabela: 'config', dia: null }, { tabela: 'config', dia: null }])).toBe('configuração (2)')
    expect(resumoDosRecusados([{ tabela: 'weights', dia: null }])).toBe('pesos')
  })
})
