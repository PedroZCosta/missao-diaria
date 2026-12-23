import { describe, expect, it } from 'vitest'
import { ajustesVazios, totalDiaPlano, totalRefeicao, escolhasPadrao } from './contas'
import { aceitarSuposicoes, duvidasPendentes, estadoDoItem, gerarDuvidas, responderDuvida } from './duvidas'
import { buscarAlimentos, buscarAlimentosParaRegistrar, ligarNome, ligarPlano } from './ligar'
import { interpretarTextoDietbox } from './interpretar'
import { ctx, PLANO, TABELA } from './teste/contexto'

const todas = PLANO.refeicoes.flatMap((r) => r.variantes.flatMap((v) => v.itens.flatMap((i) => i.opcoes)))
const ref = (id: string) => PLANO.refeicoes.find((r) => r.id === id)!

describe('ligar os itens do plano a alimentos', () => {
  it('todas as opções do plano real acham alimento pelo dicionário de apelidos', () => {
    expect(todas.filter((o) => o.alimentoId === null || o.confianca < 1).map((o) => o.nome)).toEqual([])
    const ids = (id: string, v: number, i: number) => ref(id).variantes[v].itens[i].opcoes.map((o) => o.alimentoId)
    expect(ids('almoco', 0, 0)).toEqual(['taco-3', 'taco-91', 'taco-88', 'comp-macarrao-cozido', 'taco-129', 'comp-quinoa-cozida'])
    expect(ids('desjejum', 0, 9)).toEqual(['comp-chia', 'comp-farinha-chia', 'comp-farelo-aveia'])
    expect(ids('lanche', 0, 4)).toEqual(['taco-449', 'comp-iogurte-sabor-zero'])
    expect(ref('desjejum').variantes[1].itens[0].opcoes[0].notaLigacao).toMatch(/aveia em flocos/)
  })

  it('marca os grupos de frutas e a lista de carboidratos da regra do assado', () => {
    const marcas = PLANO.refeicoes.map((r) => r.variantes.map((v) => v.itens.map((i) => (i.grupo === 'frutas' ? 'F' : i.carboidrato ? 'C' : '.')).join('')))
    expect(marcas).toEqual([['..F.......', '........'], ['C......F'], ['FF.....', '.FF.....', '.......'], ['C......F', '........']])
  })

  it('busca aproximada devolve o melhor candidato, a confiança e os seguintes', () => {
    expect(buscarAlimentos('feijão carioca cozido', TABELA)[0].alimentoId).toBe('taco-561')
    const r = ligarNome('Abobrinha refogada', TABELA)
    expect(r.origem).toBe('busca')
    expect(TABELA.get(r.alimentoId!)!.nome).toMatch(/^Abobrinha/)
    expect(r.confianca).toBeGreaterThan(0.5)
    expect(r.candidatos.length).toBeGreaterThan(0)
    expect(ligarNome('Xyzwq kplm', TABELA)).toMatchObject({ alimentoId: null, origem: 'nenhum' })
    expect(ligarNome('queijo MUÇARELA', TABELA)).toMatchObject({ alimentoId: 'taco-463', confianca: 1, origem: 'apelido' })
  })
  it('busca para registrar: sem o preparo no texto, a forma pronta vem antes da crua', () => {
    const nomes = (q: string) => buscarAlimentosParaRegistrar(q, TABELA, 6).map((c) => c.nome)
    expect(nomes('pão de queijo').slice(0, 2)).toEqual(['Pão, de queijo, assado', 'Pão, de queijo, cru'])
    expect(nomes('pão de queijo cru')[0]).toBe('Pão, de queijo, cru')
    const mandioca = nomes('mandioca')
    expect(mandioca.indexOf('Mandioca, crua')).toBeGreaterThan(mandioca.indexOf('Mandioca, cozida'))
    // fruta crua sem versão preparada não perde lugar
    expect(nomes('banana prata')[0]).toBe(buscarAlimentos('banana prata', TABELA, 1)[0].nome)
  })

})

describe('dúvidas da conferência', () => {
  const duv = gerarDuvidas(PLANO, ctx())

  it('saem as 14 do protótipo, agrupadas por alimento', () => {
    expect(duv.map((d) => d.id)).toEqual([
      'peso:taco-52|fatia', 'peso:comp-peito-peru|fatia', 'peso:comp-oregano|colher de chá', 'peso:taco-488|unidade', 'peso:taco-79|folha',
      'peso:taco-53|unidade', 'peso:taco-8|unidade', 'medida:tomate|fatia grande',
      'alimento:file peixe tilapia merluza cacao grelhado refogado', 'alimento:milho verde', 'alimento:couve flor',
      'estimado:comp-farinha-chia', 'estimado:comp-frutas-vermelhas', 'marca:comp-iogurte-sabor-zero',
    ])
    expect(duv.every((d) => d.motivo && d.suposicao && d.opcoes.length && d.padrao !== null)).toBe(true)
    const pao = duv[0]
    expect(pao).toMatchObject({ tipo: 'peso', estado: 'confira', vezes: 4, padrao: 1, suposicao: '25 g por fatia.' })
    expect(pao.opcoes.map((o) => o.valor)).toEqual([20, 25, 30, 35])
    expect(duv.find((d) => d.id === 'estimado:comp-farinha-chia')!.estado).toBe('nao-encontrei')
    expect(duv.find((d) => d.id === 'alimento:couve flor')!.ocorrencias.map((o) => o.refeicaoId)).toEqual(['almoco', 'jantar'])
    // título curto e claro, não o texto longo do PDF
    expect(duv.find((d) => d.id === 'alimento:file peixe tilapia merluza cacao grelhado refogado')!.nome).toBe('Peixe do almoço e do jantar')
    expect(duv.find((d) => d.id === 'alimento:couve flor')!.nome).toBe('Couve-flor')
  })

  it('a resposta de peso vale para todas as ocorrências e muda a conta', () => {
    const antes = totalDiaPlano(PLANO, {}, ctx()).total.valores.kcal
    const aj = responderDuvida(ajustesVazios(), duv[0], 30)
    const depois = gerarDuvidas(PLANO, ctx(aj))
    expect(depois[0]).toMatchObject({ estado: 'respondida', respostaAtual: 30 })
    // pão integral: 2 fatias no desjejum, 5 g a mais por fatia, 253 kcal/100 g
    const desj = totalRefeicao(ref('desjejum'), escolhasPadrao(), ctx(aj)).valores.kcal - totalRefeicao(ref('desjejum'), escolhasPadrao(), ctx()).valores.kcal
    expect(desj).toBeCloseTo(10 * 2.53, 6)
    expect(totalDiaPlano(PLANO, {}, ctx(aj)).total.valores.kcal).toBeGreaterThan(antes)
  })

  it('escolher outro alimento troca nas duas refeições; "total" muda o peso do tomate', () => {
    const couve = duv.find((d) => d.id === 'alimento:couve flor')!
    let aj = responderDuvida(ajustesVazios(), couve, 'taco-117')
    expect(aj.alimentoPorTexto).toEqual({ 'couve flor': 'taco-117' })
    const tomate = duv.find((d) => d.tipo === 'medida-total')!
    aj = responderDuvida(aj, tomate, 'total')
    const itens = (id: string) => totalRefeicao(ref(id), escolhasPadrao(), ctx(aj)).valores.kcal - totalRefeicao(ref(id), escolhasPadrao(), ctx()).valores.kcal
    // couve-flor crua 23 kcal x cozida 19 kcal por 100 g: +4 kcal a cada 100 g (50 g no almoço)
    expect(itens('almoco')).toBeCloseTo(2, 6)
    // tomate: 60 g viram 30 g (15 kcal por 100 g)
    expect(itens('desjejum')).toBeCloseTo(-30 * 0.15, 6)
    const g = gerarDuvidas(PLANO, ctx(aj))
    expect(g.find((d) => d.id === couve.id)).toMatchObject({ estado: 'respondida', respostaAtual: 'taco-117' })
    expect(g.find((d) => d.id === tomate.id)).toMatchObject({ estado: 'respondida', respostaAtual: 'total' })
  })

  it('"Usar o plano assim" responde tudo com a suposição, sem mudar as contas', () => {
    const aj = aceitarSuposicoes(ajustesVazios(), duv)
    const depois = gerarDuvidas(PLANO, ctx(aj))
    expect(duvidasPendentes(depois)).toEqual([])
    expect(totalDiaPlano(PLANO, {}, ctx(aj)).total.valores.kcal).toBeCloseTo(totalDiaPlano(PLANO, {}, ctx()).total.valores.kcal, 9)
    expect(aj.confirmadas.sort()).toEqual(['estimado:comp-farinha-chia', 'estimado:comp-frutas-vermelhas', 'marca:comp-iogurte-sabor-zero'])
  })

  it('selo do item e alimento não encontrado', () => {
    expect(estadoDoItem(duv, 'desjejum', 0, 3)).toBe('confira')
    expect(estadoDoItem(duv, 'desjejum', 0, 9)).toBe('nao-encontrei')
    expect(estadoDoItem(duv, 'desjejum', 0, 0)).toBe('certo')
    const p = ligarPlano(interpretarTextoDietbox('07:00 - Café\n• Xyzwq kplm (Grama: 10)').plano, TABELA)
    const [d] = gerarDuvidas(p, ctx())
    expect(d).toMatchObject({ tipo: 'alimento', estado: 'nao-encontrei', padrao: null })
    expect(totalDiaPlano(p, {}, ctx()).total.semDado.kcal).toBe(1)
  })
})
