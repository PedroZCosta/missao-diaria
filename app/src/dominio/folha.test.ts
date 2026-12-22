import { describe, expect, it } from 'vitest'
import { ajusteDoTeclado, deslocamentoDaFolha, deveFechar, inicioDoArrasto, primeiroMovimento, velocidade } from './folha'

describe('onde o arrasto da folha pode começar', () => {
  it('campo de texto ou seletor nunca vira arrasto, nem na alça', () => {
    expect(inicioDoArrasto({ emCampo: true, naAlca: true, rolagemNoTopo: true })).toBe('nao')
  })
  it('alça e cabeçalho valem com o conteúdo rolado', () => {
    expect(inicioDoArrasto({ emCampo: false, naAlca: true, rolagemNoTopo: false })).toBe('alca')
  })
  it('no conteúdo, só com a rolagem no topo', () => {
    expect(inicioDoArrasto({ emCampo: false, naAlca: false, rolagemNoTopo: true })).toBe('conteudo')
    expect(inicioDoArrasto({ emCampo: false, naAlca: false, rolagemNoTopo: false })).toBe('nao')
  })
})

describe('primeiro movimento do dedo', () => {
  it('espera enquanto o movimento é pequeno', () => {
    expect(primeiroMovimento(3, 5)).toBe('esperar')
  })
  it('descer na vertical arrasta', () => {
    expect(primeiroMovimento(4, 20)).toBe('arrastar')
  })
  it('subir ou ir de lado solta o gesto para a rolagem', () => {
    expect(primeiroMovimento(0, -20)).toBe('soltar')
    expect(primeiroMovimento(30, 12)).toBe('soltar')
  })
})

describe('soltar a folha', () => {
  it('a folha não sobe além da posição aberta', () => {
    expect(deslocamentoDaFolha(-40)).toBe(0)
    expect(deslocamentoDaFolha(60)).toBe(60)
  })
  it('fecha a partir de 25% da altura', () => {
    expect(deveFechar({ deslocamento: 100, altura: 400, velocidade: 0 })).toBe(true)
    expect(deveFechar({ deslocamento: 99, altura: 400, velocidade: 0.1 })).toBe(false)
  })
  it('peteleco para baixo fecha antes do limite, mas não um toque', () => {
    expect(deveFechar({ deslocamento: 40, altura: 600, velocidade: 0.8 })).toBe(true)
    expect(deveFechar({ deslocamento: 10, altura: 600, velocidade: 2 })).toBe(false)
  })
  it('sem deslocamento nunca fecha', () => {
    expect(deveFechar({ deslocamento: 0, altura: 0, velocidade: 3 })).toBe(false)
  })
  it('velocidade em px/ms, zero sem tempo', () => {
    expect(velocidade(50, 100)).toBe(0.5)
    expect(velocidade(50, 0)).toBe(0)
  })
})

describe('folha com o teclado aberto', () => {
  it('Safari: a janela fica, a área visível encolhe e a folha sobe acima do teclado', () => {
    expect(ajusteDoTeclado({ janela: 844, janelaMax: 844, visivel: 508, topo: 0, campoEmFoco: true })).toEqual({ teclado: true, baixo: 336, alturaMax: 496 })
  })
  it('área visível rolada (offsetTop) desconta da subida', () => {
    expect(ajusteDoTeclado({ janela: 844, janelaMax: 844, visivel: 508, topo: 100, campoEmFoco: true }).baixo).toBe(236)
  })
  it('PWA em que a janela encolhe junto: não sobe, mas limita a altura', () => {
    expect(ajusteDoTeclado({ janela: 508, janelaMax: 844, visivel: 508, topo: 0, campoEmFoco: true })).toEqual({ teclado: true, baixo: 0, alturaMax: 496 })
  })
  it('sem campo em foco ou só a barra de sugestões, não mexe', () => {
    expect(ajusteDoTeclado({ janela: 844, janelaMax: 844, visivel: 508, topo: 40, campoEmFoco: false })).toEqual({ teclado: false, baixo: 0, alturaMax: null })
    expect(ajusteDoTeclado({ janela: 844, janelaMax: 844, visivel: 790, topo: 0, campoEmFoco: true }).teclado).toBe(false)
  })
})
