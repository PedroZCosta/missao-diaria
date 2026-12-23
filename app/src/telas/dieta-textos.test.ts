import { describe, expect, it } from 'vitest'
import { fatiasRosca, percentuaisDeGramas, textoMacros } from '../componentes/rosca-contas'
import { gerarDuvidas, novoRegistro, responderDuvida, totalDiaPlano } from '../dominio/dieta'
import { ctx, PLANO } from '../dominio/dieta/teste/contexto'
import {
  contarItens, dataBr, efeitoDaResposta, juntarNomes, nomeCurto, quantidadeCurta, refeicaoPendente, textoEfeito, textoResposta, textoTrocas, tipoDeFalhaLeitura, tituloDuvida, parecePdf,
} from './dieta-textos'

const AGORA = new Date('2026-12-23T15:00:00Z')
const reg = (refeicaoId: string, estado: 'segui' | null = 'segui') => novoRegistro({ dia: '2026-12-23', refeicaoId, planoId: 'p', estado, agora: AGORA })
const min = (h: string) => +h.slice(0, 2) * 60 + +h.slice(3, 5)

describe('rosca de macros', () => {
  it('percentuais pelas kcal (4, 4, 9) somam 100, como no plano real', () => {
    expect(percentuaisDeGramas({ prot: 184.5, carb: 291.9, gord: 47.7 })).toEqual({ prot: 32, carb: 50, gord: 18 })
    expect(percentuaisDeGramas({ prot: 0, carb: 0, gord: 0 })).toEqual({ prot: 0, carb: 0, gord: 0 })
    const p = percentuaisDeGramas({ prot: 1, carb: 1, gord: 1 })
    expect(p.prot + p.carb + p.gord).toBe(100)
  })
  it('sem plano o anel fecha; com plano maior, o resto vira trilho', () => {
    const cheio = fatiasRosca({ prot: 50, carb: 50, gord: 10 }, 2)
    expect(cheio.map((f) => f.macro)).toEqual(['prot', 'carb', 'gord'])
    expect(cheio[2].fim).toBeCloseTo(269, 0)
    const parcial = fatiasRosca({ prot: 50, carb: 50, gord: 10 }, 2, 2000)
    expect(parcial.at(-1)!.macro).toBe('trilho')
    // 490 de 2000 kcal: o comido ocupa cerca de um quarto do anel
    expect(parcial[2].fim + 90).toBeLessThan(100)
    expect(fatiasRosca({ prot: 0, carb: 0, gord: 0 }, 2, 2000)).toEqual([])
  })
  it('texto alternativo traz nome, gramas e percentual de cada macro', () => {
    expect(textoMacros({ prot: 184.5, carb: 291.9, gord: 47.7 }, 'Plano')).toBe('Plano. Proteína 185 gramas, 32% das calorias. Carboidrato 292 gramas, 50%. Gordura 48 gramas, 18%.')
  })
})

describe('textos das telas da dieta', () => {
  it('formatos simples', () => {
    expect(dataBr('2026-11-13')).toBe('13/11/2026')
    expect(nomeCurto('Desjejum / Pós-treino')).toBe('Desjejum')
    expect(juntarNomes(['Desjejum', 'Almoço', 'Lanche'])).toBe('Desjejum, Almoço e Lanche')
    expect(quantidadeCurta({ quantidade: 2, medida: 'fatia' }, 50)).toBe('2 fatias, 50 g')
    expect(quantidadeCurta({ quantidade: 90, medida: 'g' }, 90)).toBe('90 g')
    expect(textoTrocas(PLANO.refeicoes[1])).toBe('sem troca')
    expect(contarItens(PLANO)).toBeGreaterThan(40)
    expect(parecePdf({ name: 'plano.PDF', type: '' })).toBe(true)
    expect(parecePdf({ name: 'foto.jpg', type: 'image/jpeg' })).toBe(false)
  })

  it('o plano de exemplo dá os totais do protótipo', () => {
    const t = totalDiaPlano(PLANO, {}, ctx()).total.valores
    expect(Math.round(t.kcal)).toBe(2286)
  })

  it('refeição pendente: a mais recente que passou sem registro, senão a próxima', () => {
    const p = refeicaoPendente(PLANO, [], min('13:30'))!
    expect(p.refeicao.id).toBe('almoco')
    expect(p.atrasada).toBe(true)
    expect(p.outrasAtrasadas.map((r) => r.id)).toEqual(['desjejum'])
    expect(refeicaoPendente(PLANO, [reg('desjejum'), reg('almoco')], min('13:30'))).toMatchObject({ refeicao: { id: 'lanche' }, atrasada: false })
    // escolhas do dia sem registro não contam como marcado
    expect(refeicaoPendente(PLANO, [reg('almoco', null)], min('13:30'))!.refeicao.id).toBe('almoco')
    expect(refeicaoPendente(PLANO, PLANO.refeicoes.map((r) => reg(r.id)), min('23:00'))).toBeNull()
  })

  it('efeito de cada resposta e o texto da resposta dada', () => {
    const c = ctx()
    const duvidas = gerarDuvidas(PLANO, c)
    const tomate = duvidas.find((d) => d.tipo === 'medida-total')!
    expect(tituloDuvida(tomate, PLANO)).toMatch(/^Tomate, "fatia grande \(30g\)"$/)
    expect(textoEfeito(efeitoDaResposta(PLANO, tomate, 'cada', c))).toMatch(/^2 fatias grandes = 60 g, \d+ kcal$/)
    expect(textoEfeito(efeitoDaResposta(PLANO, tomate, 'total', c))).toMatch(/^2 fatias grandes = 30 g, \d+ kcal$/)
    const pao = duvidas.find((d) => d.id === 'peso:taco-52|fatia')!
    const aj = responderDuvida(c.ajustes, pao, 30)
    const depois = gerarDuvidas(PLANO, ctx(aj)).find((d) => d.id === pao.id)!
    expect(textoResposta(depois, ctx(aj))).toBe('30 g por fatia')
    const couve = duvidas.find((d) => d.id.startsWith('alimento:couve'))!
    const ajC = responderDuvida(c.ajustes, couve, couve.opcoes[1].valor)
    expect(textoResposta(gerarDuvidas(PLANO, ctx(ajC)).find((d) => d.id === couve.id)!, ctx(ajC))).toBe(couve.opcoes[1].rotulo)
  })

  it('falha de leitura: rede quando o leitor não baixou, arquivo quando o PDF é ruim', () => {
    expect(tipoDeFalhaLeitura(new TypeError('Failed to fetch dynamically imported module'), true)).toBe('rede')
    expect(tipoDeFalhaLeitura(new Error('qualquer'), false)).toBe('rede')
    const ruim = new Error('Invalid PDF structure.')
    ruim.name = 'InvalidPDFException'
    expect(tipoDeFalhaLeitura(ruim, false)).toBe('arquivo')
    expect(tipoDeFalhaLeitura(new Error('qualquer'), true)).toBe('arquivo')
  })
})
