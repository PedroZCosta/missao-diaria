import { describe, expect, it } from 'vitest'
import { dividirAlternativas, interpretarTextoDietbox, lerItem, normalizarMedida } from './interpretar'
import { juntarPaginas, montarLinhasPdf } from './pdf-linhas'
import { PAGINAS_EXEMPLO } from './teste/plano-dietbox-exemplo'

const { plano, avisos } = interpretarTextoDietbox(juntarPaginas(PAGINAS_EXEMPLO))
const ref = (id: string) => plano.refeicoes.find((r) => r.id === id)!
const nomes = (id: string, v = 0, i = 0) => ref(id).variantes[v].itens[i].opcoes.map((o) => o.nome)

describe('interpretar o texto do Dietbox (amostra anonimizada)', () => {
  it('lê o cabeçalho sem guardar dados pessoais', () => {
    expect(avisos).toEqual([])
    expect(plano.titulo).toBe('Plano alimentar, Definição')
    expect(plano.data).toBe('2026-11-13')
    expect(plano.frequencia).toBe('Todos os dias')
    const json = JSON.stringify(plano)
    for (const pessoal of ['Paciente Exemplo', 'Nutricionista Exemplo', 'CRN', 'contato@', 'Telefone', 'Rua Exemplo', 'exemplo.com', 'Este documento']) expect(json).not.toContain(pessoal)
  })

  it('acha as quatro refeições com horário, substituições e itens', () => {
    expect(plano.refeicoes.map((r) => [r.id, r.hora, r.nome])).toEqual([
      ['desjejum', '06:40', 'Desjejum / Pós-treino'], ['almoco', '13:00', 'Almoço'], ['lanche', '16:30', 'Lanche da tarde'], ['jantar', '20:00', 'Jantar'],
    ])
    expect(plano.refeicoes.map((r) => r.variantes.map((v) => `${v.nome}:${v.itens.length}`))).toEqual([
      ['Plano:10', 'Substituição 1:8'], ['Plano:8'], ['Plano:7', 'Substituição 1:8', 'Substituição 2:7'], ['Plano:8', 'Substituição 1:8'],
    ])
  })

  it('junta a lista de frutas que quebra linha e atravessa a página', () => {
    const frutas = nomes('desjejum', 0, 2)
    expect(frutas).toHaveLength(15)
    expect(frutas[0]).toBe('Banana')
    expect(frutas.at(-1)).toBe('Melancia')
    const abacaxi = ref('desjejum').variantes[0].itens[2].opcoes[5]
    expect(abacaxi).toMatchObject({ nome: 'Abacaxi', quantidade: 160, medida: 'g', descricao: '1 fatia grande' })
    // a fruta do almoço começa no fim da página 1 e termina na página 2
    expect(nomes('almoco', 0, 7)).toHaveLength(15)
    expect(nomes('lanche', 0, 0).at(-1)).toBe('Frozen berries')
  })

  it('quantidade compartilhada: "Chia OU farinha de chia (Grama: 10) OU Farelo de aveia (Grama: 15)"', () => {
    const [chia, farinha, farelo] = ref('desjejum').variantes[0].itens[9].opcoes
    expect(chia).toMatchObject({ nome: 'Chia', quantidade: 10, medida: 'g', quantidadeCompartilhada: true })
    expect(farinha).toMatchObject({ nome: 'farinha de chia', quantidade: 10, quantidadeCompartilhada: false })
    expect(farelo).toMatchObject({ nome: 'Farelo de aveia', quantidade: 15 })
  })

  it('"OU" dentro de colchetes não divide, e "com sabor" herda o nome da opção anterior', () => {
    const [natural, sabor] = ref('lanche').variantes[0].itens[4].opcoes
    expect(natural).toMatchObject({ nome: 'Iogurte desnatado Natural', quantidade: 250, quantidadeCompartilhada: true })
    expect(sabor.nome).toBe('Iogurte com sabor')
    expect(sabor.descricao).toMatch(/^Sugestão: Molico triplo zero.*frimesa OU tirol desnatado sabores$/)
    expect(sabor.quantidade).toBe(250)
  })

  it('medidas caseiras, peso escrito na medida e nomes com parênteses', () => {
    const desj = ref('desjejum').variantes[0].itens
    expect(desj[3].opcoes[0]).toMatchObject({ nome: 'Pão integral', quantidade: 2, medida: 'fatia', gramasNaMedida: null })
    expect(desj[6].opcoes[0]).toMatchObject({ nome: 'Tomate', quantidade: 2, medida: 'fatia grande', gramasNaMedida: 30 })
    expect(desj[8].opcoes[0]).toMatchObject({ nome: 'Orégano', quantidade: 1, medida: 'colher de chá' })
    expect(desj[0].opcoes[0]).toMatchObject({ quantidade: 200, medida: 'ml' })
    expect(ref('almoco').variantes[0].itens[0].opcoes.map((o) => o.nome)).toEqual(['Arroz branco (cozido)', 'Batata, inglesa, cozida', 'Batata, doce, cozida', 'Macarrão Cozido(a)', 'aipim cozido', 'Quinoa cozida'])
    expect(ref('jantar').variantes[1].itens[5].opcoes[0]).toMatchObject({ nome: 'Rúcula', quantidade: 6, medida: 'folha', gramasNaMedida: 6 })
  })

  it('observações: emenda a linha quebrada, separa frases e marca a regra do assado na parte certa', () => {
    expect(ref('almoco').observacoes).toEqual(['Quando optar por preparações assadas, então reduzir 30% do peso do alimento cozido (Usar essa regra exclusivamente para a lista de carboidratos).'])
    expect(ref('jantar').observacoes).toHaveLength(2)
    expect(ref('jantar').observacoes[0]).toBe('Consumir no mínimo 150g de vegetais de baixa densidade calórica.')
    expect(ref('desjejum').observacoes).toEqual([])
    expect(plano.refeicoes.map((r) => r.variantes.map((v) => v.regraAssado))).toEqual([[false, false], [true], [false, false, false], [true, false]])
  })
})

describe('peças da interpretação', () => {
  it('normaliza as unidades do Dietbox', () => {
    expect(['Grama', 'Mililitro', 'Fatia', 'Unidade', 'Folha', 'Colher De Cha', 'Fatia grande', 'Xicara', 'Colher De Sopa'].map(normalizarMedida))
      .toEqual(['g', 'ml', 'fatia', 'unidade', 'folha', 'colher de chá', 'fatia grande', 'xícara', 'colher de sopa'])
  })

  it('divide alternativas só no nível de fora', () => {
    expect(dividirAlternativas('A (Grama: 1) OU B [x OU y] (Grama: 2) OU C (Fatia (5g): 1)')).toEqual(['A (Grama: 1)', 'B [x OU y] (Grama: 2)', 'C (Fatia (5g): 1)'])
    expect(lerItem('Sem quantidade nenhuma')).toBeNull()
    expect(lerItem('Pão (Fatia: 1,5)')?.opcoes[0]).toMatchObject({ quantidade: 1.5, medida: 'fatia' })
  })

  it('avisa o que não entendeu e não inventa refeição', () => {
    const r = interpretarTextoDietbox('Data: 01/02/2026\n07:00 - Café\ntexto solto\n• Item sem quantidade\n• Café (Mililitro: 100)')
    expect(r.plano.refeicoes).toHaveLength(1)
    expect(r.plano.refeicoes[0].variantes[0].itens).toHaveLength(1)
    expect(r.avisos).toHaveLength(2)
    expect(interpretarTextoDietbox('nada aqui').avisos[0]).toMatch(/Não encontrei refeições/)
  })

  it('monta as linhas do PDF em ordem de leitura, com ligaduras coladas e espaço onde há folga', () => {
    const linhas = montarLinhasPdf([
      { str: '06:40 - Desjejum', x: 48, y: 561, largura: 70 },
      { str: 'Plano para Fulano - De', x: 33, y: 591, largura: 242 },
      { str: 'fi', x: 275, y: 591, largura: 5 },
      { str: 'nição', x: 280, y: 591, largura: 25 },
      { str: '•', x: 36, y: 545, largura: 4 },
      { str: 'Leite (Mililitro: 200)', x: 50, y: 545.6, largura: 90 },
    ])
    expect(linhas).toEqual(['Plano para Fulano - Definição', '06:40 - Desjejum', '• Leite (Mililitro: 200)'])
  })

  it('refeições com o mesmo nome ganham ids distintos', () => {
    const r = interpretarTextoDietbox('07:00 - Lanche\n• Pão (Fatia: 1)\n15:00 - Lanche da tarde\n• Fruta (Grama: 100)')
    expect(r.plano.refeicoes.map((x) => x.id)).toEqual(['lanche', 'lanche-2'])
  })
})
