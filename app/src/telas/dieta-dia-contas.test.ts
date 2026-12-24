import { describe, expect, it } from 'vitest'
import { nomeDeExibicao, type PlanoAlimentar, type RegistroRefeicao } from '../dominio/dieta'
import { explicarSuspeito, lerNumero, modoSaida, quantidadeCurta, refeicaoPendente, rotuloDia, rotuloVariante, sufixosRepetidos, textoDiferenca, textoRitmo, retaDoRitmo } from './dieta-dia-contas'

const plano = {
  titulo: 'x', data: null, frequencia: null,
  refeicoes: [
    { id: 'desjejum', hora: '06:40', nome: 'Desjejum', observacoes: [], variantes: [] },
    { id: 'almoco', hora: '13:00', nome: 'Almoço', observacoes: [], variantes: [] },
    { id: 'lanche', hora: '16:30', nome: 'Lanche', observacoes: [], variantes: [] },
    { id: 'jantar', hora: '20:00', nome: 'Jantar', observacoes: [], variantes: [] },
  ],
} as PlanoAlimentar
const reg = (refeicaoId: string, estado: RegistroRefeicao['estado'] = 'segui') =>
  ({ id: `2026-12-23:${refeicaoId}`, dia: '2026-12-23', refeicaoId, estado }) as RegistroRefeicao

describe('refeicaoPendente', () => {
  it('a última que passou da hora sem registro', () => {
    expect(refeicaoPendente(plano, [reg('desjejum')], '2026-12-23', '2026-12-23', '14:10')).toBe(1)
    expect(refeicaoPendente(plano, [], '2026-12-23', '2026-12-23', '17:00')).toBe(2)
  })
  it('sem atraso, a próxima; só escolhas não contam como registro', () => {
    expect(refeicaoPendente(plano, [reg('desjejum'), reg('almoco', null)], '2026-12-23', '2026-12-23', '09:00')).toBe(1)
    expect(refeicaoPendente(plano, [], '2026-12-23', '2026-12-23', '05:00')).toBe(0)
  })
  it('outro dia ou tudo registrado: nenhuma', () => {
    expect(refeicaoPendente(plano, [], '2026-12-22', '2026-12-23', '10:00')).toBe(-1)
    expect(refeicaoPendente(plano, ['desjejum', 'almoco', 'lanche', 'jantar'].map((r) => reg(r)), '2026-12-23', '2026-12-23', '23:00')).toBe(-1)
  })
})

describe('textos', () => {
  it('diferença em tom neutro', () => {
    expect(textoDiferenca(320)).toBe('ficou 320 kcal acima do plano')
    expect(textoDiferenca(-1200.4, 'do plano da refeição')).toBe('ficou 1.200 kcal abaixo do plano da refeição')
    expect(textoDiferenca(1)).toBe('ficou dentro do plano, com 1 kcal de diferença')
  })
  it('quantidade curta', () => {
    expect(quantidadeCurta({ quantidade: 90, medida: 'g' }, 90)).toBe('90 g')
    expect(quantidadeCurta({ quantidade: 2, medida: 'fatia' }, 50)).toBe('2 fatias, 50 g')
    expect(quantidadeCurta({ quantidade: 1, medida: 'unidade' }, null)).toBe('1 unidade')
    expect(quantidadeCurta({ quantidade: 1.5, medida: 'colher de chá' }, 1.5)).toBe('1,5 colheres de chá, 2 g')
  })
  it('nome arrumado', () => {
    expect(nomeDeExibicao('Batata, doce, cozida')).toBe('Batata doce cozida')
    expect(nomeDeExibicao('Macarrão Cozido(a)')).toBe('Macarrão cozido')
    expect(nomeDeExibicao('Arroz branco (cozido)')).toBe('Arroz branco cozido')
    expect(nomeDeExibicao('Iogurte desnatado Natural')).toBe('Iogurte desnatado natural')
  })
  it('dia, variante, ritmo e número', () => {
    expect(rotuloDia('2026-12-23', '2026-12-23')).toBe('Hoje')
    expect(rotuloDia('2026-12-22', '2026-12-23')).toBe('Ontem')
    expect(rotuloDia('2026-12-21', '2026-12-23')).toMatch(/^Segunda/)
    expect(rotuloVariante('Plano')).toBe('Principal')
    expect(rotuloVariante('Substituição 2')).toBe('Troca 2')
    expect(textoRitmo(-0.163)).toBe('−0,16 kg')
    expect(textoRitmo(0.2)).toBe('+0,20 kg')
    expect(lerNumero('76,2')).toBe(76.2)
    expect(lerNumero('abc')).toBeNull()
    expect(lerNumero('2.890')).toBe(2890)
    expect(lerNumero('2890')).toBe(2890)
    expect(lerNumero('76.2')).toBe(76.2)
  })
  it('repetidos e modo da saída', () => {
    expect(sufixosRepetidos(['Maçã', 'Maçã', 'Pão'])).toEqual(['primeira', 'segunda', null])
    expect(modoSaida([0, 1, 2], 3)).toBe('lugar')
    expect(modoSaida([], 3)).toBe('mais')
  })
})

describe('peso', () => {
  it('reta do ritmo', () => {
    const f = retaDoRitmo([{ dia: '2026-12-01', kg: 80 }, { dia: '2026-12-08', kg: 79 }, { dia: '2026-12-15', kg: 78 }])!
    expect(f('2026-12-22')).toBeCloseTo(77)
    expect(retaDoRitmo([{ dia: '2026-12-01', kg: 80 }])).toBeNull()
  })
  it('explica o salto da pesagem suspeita', () => {
    const p = [{ dia: '2026-11-13', kg: 81.1 }, { dia: '2026-11-14', kg: 77.7 }, { dia: '2026-11-16', kg: 77.9 }]
    expect(explicarSuspeito(p, '2026-11-13')).toBe('no dia seguinte veio 77,7 kg, 3,4 kg a menos em 24 horas, o que não é mudança de gordura. Parece erro de pesagem.')
    expect(explicarSuspeito(p, '2026-11-16')).toBeNull()
  })
})
