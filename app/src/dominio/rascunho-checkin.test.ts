import { beforeEach, describe, expect, it } from 'vitest'
import { guardarRascunho, lerRascunho, limparRascunho } from './rascunho-checkin'

const inicial = { peso: '82,4', sono: null as number | null, metas: [{ title: '', area_slug: 'trabalho' }] }

describe('rascunho do check-in (H5.1)', () => {
  beforeEach(() => {
    limparRascunho('manha')
    limparRascunho('noite')
  })

  it('guarda o que mudou e devolve no mesmo dia', () => {
    const atual = { ...inicial, peso: '90' }
    guardarRascunho('manha', '2026-12-22', inicial, atual)
    expect(lerRascunho('manha', '2026-12-22')).toEqual(atual)
  })

  it('sem mudança não cria rascunho, e voltar ao inicial apaga o que havia', () => {
    guardarRascunho('manha', '2026-12-22', inicial, { ...inicial, metas: [{ title: '', area_slug: 'trabalho' }] })
    expect(lerRascunho('manha', '2026-12-22')).toBeNull()
    guardarRascunho('manha', '2026-12-22', inicial, { ...inicial, sono: 7 })
    guardarRascunho('manha', '2026-12-22', inicial, inicial)
    expect(lerRascunho('manha', '2026-12-22')).toBeNull()
  })

  it('separa manhã e noite', () => {
    guardarRascunho('noite', '2026-12-22', { dieta: null }, { dieta: 3 })
    expect(lerRascunho('manha', '2026-12-22')).toBeNull()
    expect(lerRascunho('noite', '2026-12-22')).toEqual({ dieta: 3 })
  })

  it('rascunho de outro dia é ignorado e apagado', () => {
    guardarRascunho('manha', '2026-12-21', inicial, { ...inicial, peso: '90' })
    expect(lerRascunho('manha', '2026-12-22')).toBeNull()
    expect(lerRascunho('manha', '2026-12-21')).toBeNull()
  })

  it('limpar apaga o rascunho (ao salvar ou descartar)', () => {
    guardarRascunho('manha', '2026-12-22', inicial, { ...inicial, peso: '90' })
    limparRascunho('manha')
    expect(lerRascunho('manha', '2026-12-22')).toBeNull()
  })
})
