import { describe, expect, it } from 'vitest'
import { buscarComParecidos, MINIMO_SEM_PARECIDOS, termosDaBusca, umaLetraDeDiferenca } from './busca'
import { COMPLEMENTOS } from './complementos'
import { criarAlimentoEstimado } from './estimar-ia'
import { PRATOS_PRONTOS } from './pratos-prontos'
import { carregarTabela, montarTabela, nutrientesVazios, type TabelaTacoJson } from './tabela'
import taco from './tabela-taco.json'
import type { Alimento } from './tipos'

// a mesma tabela do app: TACO, complementos e pratos prontos
const TABELA = montarTabela(taco as TabelaTacoJson, [], [...COMPLEMENTOS, ...PRATOS_PRONTOS])

const nomes = (q: string, limite = 8) => buscarComParecidos(q, TABELA, { limite, registrar: true }).resultados.map((r) => r.nome)
const primeiro = (q: string) => buscarComParecidos(q, TABELA, { registrar: true }).resultados[0]

describe('busca que não volta vazia', () => {
  it('"pizza de frango e catupiry" acha o prato pronto, com todas as palavras', () => {
    const r = primeiro('pizza de frango e catupiry')
    expect(r).toMatchObject({ nome: 'Pizza de frango com catupiry', parecido: false })
  })

  it('palavras vazias não contam: "pizza frango catupiry" dá o mesmo primeiro resultado', () => {
    expect(termosDaBusca('pizza de frango e catupiry').map((t) => t.termo)).toEqual(['pizza', 'frango', 'catupiry'])
    expect(termosDaBusca('arroz à grega ao forno com ovo').map((t) => t.termo)).toEqual(['arroz', 'grega', 'forno', 'ovo'])
    expect(primeiro('pizza frango catupiry').alimentoId).toBe(primeiro('pizza de frango e catupiry').alimentoId)
  })

  it('erro de uma letra: "piza" acha pizzas', () => {
    expect(umaLetraDeDiferenca('piza', 'pizza')).toBe(true)
    expect(umaLetraDeDiferenca('frnago', 'frango')).toBe(true)
    expect(umaLetraDeDiferenca('pao', 'pau')).toBe(false)
    const r = nomes('piza')
    expect(r.length).toBeGreaterThanOrEqual(5)
    expect(r.slice(0, 5).every((n) => /^Pizza/.test(n))).toBe(true)
  })

  it('plural simples: "bananas" acha banana', () => {
    expect(nomes('bananas')[0]).toMatch(/^Banana/)
  })

  it('"estrogonofe" acha os da TACO, e "strogonoff" também, pelo dicionário', () => {
    expect(nomes('estrogonofe').slice(0, 2).every((n) => /^Estrogonofe/.test(n))).toBe(true)
    expect(nomes('strogonoff de frango')[0]).toBe('Estrogonofe de frango')
  })

  it('"xis salada" acha o X-salada pelo dicionário', () => {
    expect(primeiro('xis salada')).toMatchObject({ nome: 'X-salada', parecido: false })
    expect(primeiro('x-salada').nome).toBe('X-salada')
  })

  it('texto sem nenhum parecido volta vazio (a tela mostra as saídas)', () => {
    expect(buscarComParecidos('zzqx wkyb', TABELA).resultados).toEqual([])
    expect(buscarComParecidos('de e com', TABELA)).toEqual({ termos: [], resultados: [] })
  })

  it('com poucos resultados exatos, completa com parecidos, por quantas palavras batem e pela posição', () => {
    // tabela pequena e controlada: nenhum alimento tem as três palavras
    const al = (id: string, nome: string): Alimento => ({ id, nome, fonte: 'TACO', referencia: '', categoria: null, unidade: 'g', por100: nutrientesVazios() })
    const t = new Map([
      al('a', 'Frango, peito, grelhado'),
      al('b', 'Pizza de muçarela'),
      al('c', 'Requeijão cremoso'),
      al('d', 'Torta de frango com requeijão'),
      al('e', 'Banana prata'),
    ].map((x) => [x.id, x]))
    const r = buscarComParecidos('pizza de frango e catupiry', t).resultados
    expect(r.every((x) => x.parecido)).toBe(true)
    // a torta bate com duas palavras (frango e requeijão, sinônimo de catupiry); depois as de uma, com a primeira palavra digitada no começo do nome antes
    expect(r.map((x) => x.alimentoId)).toEqual(['d', 'b', 'a', 'c'])
    expect(r[0].batem).toBe(2)
  })

  it('com resultados exatos suficientes, não mostra parecidos', () => {
    const r = buscarComParecidos('arroz', TABELA, { limite: 8 }).resultados
    expect(r.length).toBeGreaterThanOrEqual(MINIMO_SEM_PARECIDOS)
    expect(r.some((x) => x.parecido)).toBe(false)
  })

  it('para registrar, sem preparo no texto, o pronto vem antes do cru', () => {
    expect(nomes('pão de queijo')[0]).toMatch(/assado/)
    expect(nomes('pão de queijo cru')[0]).toMatch(/cru/)
  })

  it('a tabela do app carrega os pratos prontos junto com a TACO', async () => {
    const t = await carregarTabela()
    expect(t.size).toBe(TABELA.size)
    expect([...t.values()].some((a) => a.nome === 'Pizza de frango com catupiry')).toBe(true)
  })

  it('a estimativa salva como alimento próprio aparece na busca das próximas vezes', () => {
    const a = criarAlimentoEstimado({ id: 'proprio-ia-1', nome: 'Coxinha de jaca', por100: { kcal: 250, proteina: 4, carboidrato: 30, gordura: 12 }, textoOriginal: 'coxinha de jaca', dia: '2026-12-25' })
    const t = montarTabela(taco as TabelaTacoJson, [a], [...COMPLEMENTOS, ...PRATOS_PRONTOS])
    expect(buscarComParecidos('coxinha de jaca', TABELA).resultados.some((x) => x.alimentoId === a.id)).toBe(false)
    expect(buscarComParecidos('coxinha de jaca', t).resultados[0]).toMatchObject({ alimentoId: 'proprio-ia-1', parecido: false })
    expect(t.get('proprio-ia-1')?.fonte).toBe('estimado por IA')
  })
})
