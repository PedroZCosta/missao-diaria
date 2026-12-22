import { describe, expect, it } from 'vitest'
import { lerBolso, novoIdItem, validarItem, validarRenda, type CamposItem, type ItemBolso } from './bolso'

// Criar e editar o orçamento na tela (H7.1). Tudo fictício.
const item = (c: Partial<ItemBolso> = {}): ItemBolso => ({
  id: 'aluguel', nome: 'Aluguel', categoria: 'moradia', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 10,
  calculo: { tipo: 'fixo', valor_cents: 120000, quantidade_mes: 1 }, ...c,
})
const campos = (c: Partial<CamposItem> = {}): CamposItem => ({ nome: 'Internet', valor: '99,90', dia: '15', automatico: true, categoria: 'moradia', ...c })

describe('novoIdItem', () => {
  it('faz o id do nome, sem acento e só com a-z, 0-9 e "-"', () => {
    expect(novoIdItem('Água e Luz!', [])).toBe('agua-e-luz')
    expect(novoIdItem('  Plano  de saúde 2  ', [])).toBe('plano-de-saude-2')
    expect(novoIdItem('###', [])).toBe('item')
  })
  it('repetido ganha número, e o id cabe nos 40 caracteres do arquivo', () => {
    expect(novoIdItem('Aluguel', [item()])).toBe('aluguel-2')
    expect(novoIdItem('Aluguel', [item(), item({ id: 'aluguel-2' })])).toBe('aluguel-3')
    const longo = novoIdItem('a'.repeat(60), [{ id: 'a'.repeat(36) }])
    expect(longo).toMatch(/^[a-z0-9-]{1,40}$/)
    expect(longo).toBe(`${'a'.repeat(36)}-2`)
  })
})

describe('validarItem', () => {
  it('item novo nasce fixo, uma vez por mês, pago por mim, ativo e válido no formato do arquivo', () => {
    const r = validarItem(campos(), [item()])
    if (!r.ok) throw new Error('era para dar certo')
    expect(r.item).toEqual({
      id: 'internet', nome: 'Internet', categoria: 'moradia', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 15,
      calculo: { tipo: 'fixo', valor_cents: 9990, quantidade_mes: 1 },
    })
    expect(lerBolso({ renda_mensal_cents: 0, itens: [item(), r.item] })).not.toBeTypeOf('string')
    const manual = validarItem(campos({ automatico: false }), [])
    expect(manual.ok && manual.item.lancamento).toBe('manual')
  })
  it('recusa nome vazio, longo ou repetido, valor zero, inválido ou acima do teto e dia fora de 1 a 31', () => {
    const erros = (c: Partial<CamposItem>) => {
      const r = validarItem(campos(c), [item()])
      return r.ok ? {} : r.erros
    }
    expect(erros({ nome: '  ' }).nome).toBeDefined()
    expect(erros({ nome: 'x'.repeat(61) }).nome).toBeDefined()
    expect(erros({ nome: 'aluguél' }).nome).toBe('Já existe um item com este nome.')
    expect(erros({ valor: '0' }).valor).toBe('O valor precisa ser maior que zero.')
    expect(erros({ valor: 'abc' }).valor).toBeDefined()
    expect(erros({ valor: '100.000,00' }).valor).toBe('O valor máximo é R$ 99.999,99.')
    expect(erros({ dia: '0' }).dia).toBeDefined()
    expect(erros({ dia: '32' }).dia).toBeDefined()
    expect(erros({ dia: '1,5' }).dia).toBeDefined()
    expect(erros({ dia: '31' })).toEqual({})
  })
  it('na edição mantém o id e o que a tela não mostra; o próprio nome não conta como repetido', () => {
    const antes = item({ pago_por: 'outro', ativo: false, categoria_gasto: 'Moradia', observacao: 'dividido' })
    const r = validarItem(campos({ nome: 'Aluguel', valor: '1.300,00', dia: '5', automatico: false }), [antes], 'aluguel')
    if (!r.ok) throw new Error('era para dar certo')
    expect(r.item).toEqual({ ...antes, lancamento: 'manual', dia: 5, calculo: { tipo: 'fixo', valor_cents: 130000, quantidade_mes: 1 } })
  })
})

describe('validarRenda', () => {
  it('aceita zero e até o teto; vazio pede um valor', () => {
    expect(validarRenda('0,00')).toEqual({ ok: true, cents: 0 })
    expect(validarRenda('3.500,00')).toEqual({ ok: true, cents: 350000 })
    expect(validarRenda('').ok).toBe(false)
    expect(validarRenda('100.000,00').ok).toBe(false)
    expect(validarRenda('dois mil').ok).toBe(false)
  })
})
