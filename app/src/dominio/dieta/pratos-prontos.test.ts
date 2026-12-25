import { describe, expect, it } from 'vitest'
import { COMPLEMENTOS } from './complementos'
import { PRATOS_PRONTOS } from './pratos-prontos'
import taco from './tabela-taco.json'

// compara nomes sem acento, sem pontuação e sem diferença de caixa
const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const nomesTaco = new Set(taco.alimentos.map((a) => normalizar(String(a[1]))))
// bebidas alcoólicas: a energia do álcool (7 kcal/g) não entra na conta dos macros; a nota explica
const alcoolica = (nota?: string) => /alco[oó]lica/i.test(nota ?? '')

describe('pratos prontos', () => {
  it('tem entre 120 e 160 itens', () => {
    expect(PRATOS_PRONTOS.length).toBeGreaterThanOrEqual(120)
    expect(PRATOS_PRONTOS.length).toBeLessThanOrEqual(160)
  })

  it('usa ids únicos, com prefixo próprio, sem colidir com os complementos', () => {
    const ids = PRATOS_PRONTOS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^pp-[a-z0-9-]+$/)
    const doComplemento = new Set(COMPLEMENTOS.map((c) => c.id))
    expect(ids.filter((id) => doComplemento.has(id))).toEqual([])
  })

  it('não repete nome da TACO, dos complementos nem da própria lista', () => {
    const nomes = PRATOS_PRONTOS.map((p) => normalizar(p.nome))
    expect(new Set(nomes).size).toBe(nomes.length)
    expect(PRATOS_PRONTOS.filter((p) => nomesTaco.has(normalizar(p.nome))).map((p) => p.nome)).toEqual([])
    const doComplemento = new Set(COMPLEMENTOS.map((c) => normalizar(c.nome)))
    expect(PRATOS_PRONTOS.filter((p) => doComplemento.has(normalizar(p.nome))).map((p) => p.nome)).toEqual([])
  })

  it('traz kcal, proteína, carboidrato e gordura em todo item, e referência não vazia', () => {
    for (const p of PRATOS_PRONTOS) {
      for (const k of ['kcal', 'proteina', 'carboidrato', 'gordura'] as const) {
        expect(typeof p.valores[k], `${p.id}.${k}`).toBe('number')
        expect(p.valores[k]!, `${p.id}.${k}`).toBeGreaterThanOrEqual(0)
      }
      expect(p.referencia.trim().length, p.id).toBeGreaterThan(0)
    }
  })

  it('tem kcal coerente com os macros (±12%), fora as bebidas alcoólicas', () => {
    const fora = PRATOS_PRONTOS.filter((p) => {
      if (alcoolica(p.nota)) return false
      const { kcal, proteina, carboidrato, gordura } = p.valores
      const calc = 4 * proteina! + 4 * carboidrato! + 9 * gordura!
      // folga absoluta de 2 kcal para bebidas quase sem energia (refrigerante zero, creatina)
      return Math.abs(kcal! - calc) > Math.max(0.12 * calc, 2)
    })
    expect(fora.map((p) => p.id)).toEqual([])
  })

  it('usa só fontes aceitas e cita o número FDC nos itens da USDA', () => {
    for (const p of PRATOS_PRONTOS) {
      expect(['USDA', 'rótulo', 'rótulo típico', 'estimado']).toContain(p.fonte)
      if (p.fonte === 'USDA') expect(p.referencia, p.id).toMatch(/^USDA FoodData Central \d+: /)
      if (p.fonte === 'estimado') expect(p.nota, p.id).toMatch(/Receita: /)
    }
  })

  it('tem a pizza de frango com catupiry que o dono procurou', () => {
    const pizza = PRATOS_PRONTOS.find((p) => p.id === 'pp-pizza-frango-catupiry')!
    expect(pizza.nome).toBe('Pizza de frango com catupiry')
    expect(pizza.valores.kcal).toBeGreaterThan(200)
    expect(pizza.valores.kcal).toBeLessThan(300)
  })
})
