import { describe, expect, it } from 'vitest'
import { avaliarMicronutrientes, calcularItens, escolhasPadrao, nutrientesDe, percentuaisMacros, somar, totalDiaPlano, totalRefeicao, FATOR_ASSADO } from './contas'
import { PRATOS_PRONTOS } from './pratos-prontos'
import { carregarTabela, criarAlimentoProprio, nutrientesVazios } from './tabela'
import { ctx, PLANO, TABELA } from './teste/contexto'
import taco from './tabela-taco.json'

const ref = (id: string) => PLANO.refeicoes.find((r) => r.id === id)!
const kcalDe = (lista: [string, number][]) => lista.reduce((s, [id, g]) => s + (TABELA.get(id)!.por100.kcal! * g) / 100, 0)

describe('tabela nutricional', () => {
  it('traz a TACO inteira, os complementos e "sem dado" como null', () => {
    expect((taco as { alimentos: unknown[] }).alimentos).toHaveLength(597)
    expect(TABELA.size).toBe(597 + 19)
    // a TACO não traz a energia do leite desnatado: fica null, não zero
    expect(TABELA.get('taco-457')!.por100.kcal).toBeNull()
    expect(TABELA.get('taco-3')!.por100.vitaminaB12).toBeNull()
    // o complemento do leite usa os minerais da TACO 457 e a energia do rótulo
    expect(TABELA.get('comp-leite-desnatado')!.por100).toMatchObject({ kcal: 35, calcio: 134, sodio: 51 })
  })

  it('carrega a TACO e os pratos prontos sob demanda e junta os alimentos próprios', async () => {
    const proprio = criarAlimentoProprio({ id: 'proprio-1', nome: 'Barra', por100: { kcal: 350 } })
    const t = await carregarTabela([proprio])
    expect(t.size).toBe(TABELA.size + PRATOS_PRONTOS.length + 1)
    expect(t.get('proprio-1')!.por100.kcal).toBe(350)
  })

  // conferência com a TACO 4ª edição (valores por 100 g: kcal, proteína, carboidrato, gordura)
  it.each([
    ['taco-3', 'Arroz, tipo 1, cozido', 128, 2.5, 28.1, 0.2],
    ['taco-561', 'Feijão, carioca, cozido', 76, 4.8, 13.6, 0.5],
    ['taco-182', 'Banana, prata, crua', 98, 1.3, 26, 0.1],
    ['taco-53', 'Pão, trigo, francês', 300, 8, 58.6, 3.1],
    ['taco-488', 'Ovo, de galinha, inteiro, cozido/10minutos', 146, 13.3, 0.6, 9.5],
    ['taco-410', 'Frango, peito, sem pele, grelhado', 159, 32, 0, 2.5],
    ['taco-91', 'Batata, inglesa, cozida', 52, 1.2, 11.9, 0],
    ['taco-463', 'Queijo, mozarela', 330, 22.6, 3, 25.2],
    ['taco-7', 'Aveia, flocos, crua', 394, 13.9, 66.6, 8.5],
    ['taco-222', 'Maçã, Fuji, com casca, crua', 56, 0.3, 15.2, 0],
  ])('%s confere: %s', (id, nome, kcal, proteina, carboidrato, gordura) => {
    const a = TABELA.get(id)!
    expect(a.nome).toBe(nome)
    expect(a.por100).toMatchObject({ kcal, proteina, carboidrato, gordura })
  })
})

describe('totais do plano', () => {
  it('plano padrão (principal e primeira opção de cada "OU") igual ao protótipo', () => {
    // A TACO completa traz os mesmos números das linhas usadas no protótipo: a tolerância só cobre o arredondamento da tela.
    const { total, porRefeicao } = totalDiaPlano(PLANO, {}, ctx())
    expect(Math.round(total.valores.kcal)).toBe(2286)
    expect(total.valores.proteina).toBeCloseTo(184.5, 1)
    expect(total.valores.carboidrato).toBeCloseTo(291.9, 1)
    expect(total.valores.gordura).toBeCloseTo(47.7, 1)
    expect(Object.fromEntries(Object.entries(porRefeicao).map(([k, t]) => [k, Math.round(t.valores.kcal)]))).toEqual({ desjejum: 575, almoco: 546, lanche: 603, jantar: 562 })
  })

  it('almoço item a item, à mão', () => {
    const k = kcalDe([['taco-3', 90], ['taco-410', 160], ['comp-requeijao-light', 20], ['taco-45', 30], ['taco-100', 40], ['taco-79', 50], ['taco-118', 50], ['taco-222', 150]])
    expect(totalRefeicao(ref('almoco'), escolhasPadrao(), ctx()).valores.kcal).toBeCloseTo(k, 9)
  })

  it('"OU": a opção escolhida entra no lugar da primeira', () => {
    const base = totalRefeicao(ref('almoco'), escolhasPadrao(), ctx()).valores.kcal
    const batataDoce = totalRefeicao(ref('almoco'), { ...escolhasPadrao(), opcoes: { 0: 2 } }, ctx()).valores.kcal
    expect(batataDoce - base).toBeCloseTo(kcalDe([['taco-88', 140]]) - kcalDe([['taco-3', 90]]), 9)
    // índice inexistente volta para a primeira opção
    expect(totalRefeicao(ref('almoco'), { ...escolhasPadrao(), opcoes: { 0: 99 } }, ctx()).valores.kcal).toBeCloseTo(base, 9)
  })

  it('substituição: soma só os itens da variante escolhida', () => {
    const sub2 = totalRefeicao(ref('lanche'), { variante: 2, opcoes: {}, assado: {} }, ctx()).valores.kcal
    const k = kcalDe([['taco-182', 80], ['taco-501', 30], ['taco-7', 30], ['comp-tapioca-goma', 30], ['taco-488', 50], ['taco-463', 20], ['taco-449', 200]])
    expect(sub2).toBeCloseTo(k, 9)
  })

  it('assado: pesa 30% a menos, as kcal não mudam, e só vale na lista de carboidratos', () => {
    const e = { ...escolhasPadrao(), assado: { 0: true, 1: true } }
    const [arroz, frango] = calcularItens(ref('almoco'), e, ctx())
    expect(arroz).toMatchObject({ assado: true, gramas: 90 })
    expect(arroz.gramasPesar).toBeCloseTo(90 * FATOR_ASSADO, 9)
    expect(frango).toMatchObject({ assado: false, gramas: 160, gramasPesar: 160 })
    expect(totalRefeicao(ref('almoco'), e, ctx()).valores.kcal).toBeCloseTo(totalRefeicao(ref('almoco'), escolhasPadrao(), ctx()).valores.kcal, 9)
  })

  it('percentuais das kcal por macro (4, 4 e 9) somam 100', () => {
    const p = percentuaisMacros(totalDiaPlano(PLANO, {}, ctx()).total)
    expect(p).toEqual({ proteina: 32, carboidrato: 50, gordura: 18 })
    expect(percentuaisMacros(somar([]))).toEqual({ proteina: 0, carboidrato: 0, gordura: 0 })
    const tres = somar([{ ...nutrientesVazios(), proteina: 1, carboidrato: 1, gordura: 4 / 9 }])
    const t = percentuaisMacros(tres)
    expect(t.proteina + t.carboidrato + t.gordura).toBe(100)
  })
})

describe('vitaminas e minerais', () => {
  it('null conta como "sem dado", nunca como zero, e marca o total parcial', () => {
    const n = nutrientesDe(TABELA.get('taco-457')!, 200)
    expect(n.kcal).toBeNull()
    expect(n.calcio).toBeCloseTo(268, 9)
    expect(nutrientesDe(null, 100).kcal).toBeNull()
    const dia = totalDiaPlano(PLANO, {}, ctx()).total
    const micros = Object.fromEntries(avaliarMicronutrientes(dia).map((m) => [m.chave, m]))
    // B12: a TACO não mede; só chia e orégano (USDA) têm o dado, e com zero
    expect(micros.vitaminaB12).toMatchObject({ situacao: 'sem-dado', valor: null })
    expect(micros.vitaminaA.parcial).toBe(true)
    expect(micros.vitaminaA.itensSemDado).toBeGreaterThanOrEqual(3)
    expect(micros.calcio.valor).toBeGreaterThan(0)
    expect(micros.fibra.referencia).toBe(38)
  })

  it('sódio compara com o limite; abaixo de 70% da referência é "abaixo"', () => {
    const t = somar([{ ...nutrientesVazios(), sodio: 2500, ferro: 4, calcio: 900 }])
    const m = Object.fromEntries(avaliarMicronutrientes(t, ['sodio', 'ferro', 'calcio', 'zinco']).map((x) => [x.chave, x]))
    expect(m.sodio).toMatchObject({ situacao: 'acima-do-limite', limite: 2300 })
    expect(m.sodio.percentual).toBeCloseTo((2500 / 2300) * 100, 9)
    expect(m.ferro).toMatchObject({ situacao: 'abaixo', percentual: 50 })
    expect(m.calcio).toMatchObject({ situacao: 'adequado', parcial: false })
    expect(m.zinco).toMatchObject({ situacao: 'sem-dado', valor: null })
  })
})
