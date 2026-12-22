import { describe, expect, it } from 'vitest'
import {
  agruparPorDia, angulosEmComum, chaveFoto, dimensoesReduzidas, emOrdem, formatarBytes, lerChaveFoto, nomeArquivoFoto, parInicial, primeiraDoDia, type Angulo,
} from './fotos'

const f = (dia: string, angulo: Angulo) => ({ dia, angulo })

describe('chave e nome de arquivo', () => {
  it('a chave junta dia e ângulo e volta igual', () => {
    expect(chaveFoto('2026-12-22', 'lado')).toBe('2026-12-22:lado')
    expect(lerChaveFoto('2026-12-22:lado')).toEqual({ dia: '2026-12-22', angulo: 'lado' })
  })
  it('chave inválida dá nulo', () => {
    expect(lerChaveFoto('2026-12-22:cima')).toBeNull()
    expect(lerChaveFoto('22/12/2026:frente')).toBeNull()
    expect(lerChaveFoto('2026-12-22:frente:x')).toBeNull()
  })
  it('nome do arquivo exportado', () => {
    expect(nomeArquivoFoto('2026-12-22', 'costas')).toBe('corpo-2026-12-22-costas.jpg')
  })
})

describe('dimensoesReduzidas', () => {
  it('reduz o lado maior para 1600 e mantém a proporção', () => {
    expect(dimensoesReduzidas(4032, 3024)).toEqual({ largura: 1600, altura: 1200 })
    expect(dimensoesReduzidas(3024, 4032)).toEqual({ largura: 1200, altura: 1600 })
  })
  it('nunca aumenta imagem pequena', () => {
    expect(dimensoesReduzidas(800, 600)).toEqual({ largura: 800, altura: 600 })
  })
  it('miniatura e casos extremos', () => {
    expect(dimensoesReduzidas(1200, 1600, 320)).toEqual({ largura: 240, altura: 320 })
    expect(dimensoesReduzidas(10000, 1, 1600)).toEqual({ largura: 1600, altura: 1 })
    expect(dimensoesReduzidas(0, 100)).toEqual({ largura: 0, altura: 0 })
  })
})

describe('linha do tempo e comparação', () => {
  const lista = [f('2026-12-01', 'frente'), f('2026-12-20', 'lado'), f('2026-12-20', 'frente'), f('2026-12-10', 'costas'), f('2026-12-22', 'lado')]
  it('agrupa por dia, do mais recente para o mais antigo', () => {
    const dias = agruparPorDia(lista)
    expect(dias.map((d) => d.dia)).toEqual(['2026-12-22', '2026-12-20', '2026-12-10', '2026-12-01'])
    expect(Object.keys(dias[1].fotos).sort()).toEqual(['frente', 'lado'])
    expect(primeiraDoDia(dias[1])).toEqual(f('2026-12-20', 'frente'))
  })
  it('par inicial: o mais recente com o mais antigo que divide um ângulo', () => {
    const dias = agruparPorDia(lista)
    // 22/12 só tem lado; o único com lado é 20/12
    expect(parInicial(dias)).toEqual({ antes: '2026-12-20', depois: '2026-12-22', angulo: 'lado' })
    expect(angulosEmComum(dias[1], dias[3])).toEqual(['frente'])
  })
  it('sem ângulo em comum ou com um dia só, não há par', () => {
    expect(parInicial(agruparPorDia([f('2026-12-01', 'frente'), f('2026-12-02', 'lado')]))).toBeNull()
    expect(parInicial(agruparPorDia([f('2026-12-01', 'frente')]))).toBeNull()
  })
  it('emOrdem põe o dia mais antigo primeiro', () => {
    expect(emOrdem('2026-12-22', '2026-12-01')).toEqual(['2026-12-01', '2026-12-22'])
  })
})

describe('formatarBytes', () => {
  it('B, KB e MB com vírgula', () => {
    expect(formatarBytes(500)).toBe('500 B')
    expect(formatarBytes(250 * 1024)).toBe('250 KB')
    expect(formatarBytes(1.5 * 1024 * 1024)).toBe('1,5 MB')
    expect(formatarBytes(42 * 1024 * 1024)).toBe('42 MB')
  })
})
