import { palavras, radical } from './texto'
import type { TabelaAlimentos } from './tipos'

// Busca das telas da Dieta que nunca volta vazia sem motivo: primeiro os alimentos que batem com todas as palavras
// digitadas; se forem poucos, completa com os "parecidos", que batem com parte delas. Aceita erro de uma letra,
// plural simples e os sinônimos do dicionário abaixo. Quem mostra as saídas (IA, texto livre, rótulo) é a tela.

/**
 * Sinônimos e marcas comuns: palavra digitada (já sem acento, minúscula) → outras palavras que também valem.
 * A palavra original continua valendo. Para ampliar, acrescente uma linha.
 */
export const SINONIMOS: Readonly<Record<string, readonly string[]>> = {
  catupiry: ['requeijao'],
  catupiri: ['requeijao', 'catupiry'],
  refri: ['refrigerante'],
  coca: ['refrigerante', 'cola'],
  guarana: ['refrigerante'],
  whey: ['whey', 'proteina'],
  wpc: ['whey', 'concentrado'],
  wpi: ['whey', 'isolado'],
  xis: ['x'],
  xsalada: ['x', 'salada'],
  xburguer: ['x', 'burguer', 'hamburguer'],
  xtudo: ['x', 'tudo'],
  strogonoff: ['estrogonofe'],
  strogonofe: ['estrogonofe'],
  estrogonoff: ['estrogonofe'],
  mussarela: ['mucarela'],
  mozarela: ['mucarela'],
  muzzarela: ['mucarela'],
  aipim: ['mandioca'],
  macaxeira: ['mandioca'],
  bolacha: ['biscoito'],
  hamburger: ['hamburguer'],
  miojo: ['macarrao', 'instantaneo'],
}

/** Quantos resultados que batem com todas as palavras bastam para não completar com parecidos. */
export const MINIMO_SEM_PARECIDOS = 5
/** Nota mínima de uma palavra para contar como "bate". */
const BATE = 0.7

export interface ResultadoBusca {
  alimentoId: string
  nome: string
  /** De 0 a 1, só para ordenar. */
  pontuacao: number
  /** Bate com parte das palavras, não com todas. */
  parecido: boolean
  /** Quantas palavras da busca batem com o nome. */
  batem: number
}

export interface Busca {
  /** Palavras que contaram, já normalizadas (sem as vazias). */
  termos: string[]
  resultados: ResultadoBusca[]
}

/** Uma letra a mais, a menos, trocada ou duas vizinhas invertidas. Só para palavras de 4 letras ou mais. */
export function umaLetraDeDiferenca(a: string, b: string): boolean {
  if (a === b || a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false
  if (a.length === b.length) {
    const dif: number[] = []
    for (let i = 0; i < a.length && dif.length <= 2; i++) if (a[i] !== b[i]) dif.push(i)
    if (dif.length === 1) return true
    return dif.length === 2 && dif[1] === dif[0] + 1 && a[dif[0]] === b[dif[1]] && a[dif[1]] === b[dif[0]]
  }
  const [curta, longa] = a.length < b.length ? [a, b] : [b, a]
  let i = 0
  while (i < curta.length && curta[i] === longa[i]) i++
  return curta.slice(i) === longa.slice(i + 1)
}

/** Nota de uma palavra digitada contra uma palavra do nome, de 0 a 1. */
function notaPalavra(q: string, c: string): number {
  if (q === c) return 1
  if (radical(q) === radical(c)) return 0.9
  if (umaLetraDeDiferenca(q, c) || umaLetraDeDiferenca(radical(q), radical(c))) return 0.8
  if (q.length >= 4 && c.length >= 4 && (q.startsWith(c) || c.startsWith(q))) return 0.7
  return 0
}

/** Palavras significativas da busca e, para cada uma, as formas que valem (ela mesma e os sinônimos). */
export function termosDaBusca(texto: string): { termo: string; formas: string[] }[] {
  return palavras(texto).map((p) => ({ termo: p, formas: [p, ...(SINONIMOS[p] ?? [])] }))
}

const PREPARO = /^(assad|cozid|grelhad|frit|refogad|torrad|saute|ensopad|desfiad|braseado)/
const ehPreparo = (p: string) => PREPARO.test(p)
const ehCru = (p: string) => p === 'cru' || p === 'crua' || p === 'crus' || p === 'cruas'

/**
 * Busca com parecidos. Ordem: os que batem com todas as palavras (pela parecença do nome inteiro); depois, se forem
 * menos de MINIMO_SEM_PARECIDOS, os parecidos, por quantas palavras batem e pela posição (palavra no começo do nome
 * e a primeira palavra digitada valem mais). `registrar`: sem preparo no texto, a forma pronta vem antes da crua.
 */
export function buscarComParecidos(texto: string, tabela: TabelaAlimentos, opcoes: { limite?: number; registrar?: boolean } = {}): Busca {
  const limite = opcoes.limite ?? 8
  const termos = termosDaBusca(texto)
  if (!termos.length) return { termos: [], resultados: [] }
  const semPreparo = opcoes.registrar && !termos.some((t) => ehCru(t.termo) || ehPreparo(t.termo))

  const todos: (ResultadoBusca & { posicao: number; tamanho: number; base: string; cru: boolean })[] = []
  for (const a of tabela.values()) {
    const c = palavras(a.nome)
    if (!c.length) continue
    let batem = 0
    let soma = 0
    let posicao = 0
    let primeiraNoInicio = false
    const usadas = new Array<number>(c.length).fill(0)
    termos.forEach((t, ti) => {
      let melhor = 0
      let onde = -1
      c.forEach((w, wi) => {
        const n = Math.max(...t.formas.map((f) => notaPalavra(f, w)))
        if (n > melhor) { melhor = n; onde = wi }
        if (n > usadas[wi]) usadas[wi] = n
      })
      if (melhor >= BATE) {
        batem++
        soma += melhor
        // palavra no começo do nome vale mais, e a primeira palavra digitada vale mais que as seguintes
        posicao += (ti === 0 ? 1.5 : 1 - ti * 0.05) / (1 + onde)
        if (ti === 0 && onde === 0 && melhor >= 0.9) primeiraNoInicio = true
      }
    })
    if (!batem) continue
    const r = soma / termos.length
    const p = usadas.reduce((s, x) => s + (x >= BATE ? x : 0), 0) / c.length
    const f = (5 * r * p) / (4 * p + r)
    const pontuacao = Math.min(1, primeiraNoInicio ? f + 0.15 : f)
    const base = c.filter((w) => !ehCru(w) && !ehPreparo(w)).join(' ')
    todos.push({ alimentoId: a.id, nome: a.nome, pontuacao: Math.round(pontuacao * 1000) / 1000, parecido: batem < termos.length, batem, posicao, tamanho: a.nome.length, base, cru: c.some(ehCru) })
  }

  const exatos = todos.filter((x) => !x.parecido)
  if (semPreparo) {
    // "pão de queijo" traz o assado antes do cru; com "cru" no texto, fica como está
    const comPreparo = new Set(exatos.filter((x) => palavras(x.nome).some(ehPreparo)).map((x) => x.base))
    for (const x of exatos) if (x.cru && comPreparo.has(x.base)) x.pontuacao -= 0.05
  }
  exatos.sort((x, y) => y.pontuacao - x.pontuacao || x.tamanho - y.tamanho)
  let lista = exatos.slice(0, limite)
  if (lista.length < MINIMO_SEM_PARECIDOS) {
    const parecidos = todos
      .filter((x) => x.parecido)
      .sort((x, y) => y.batem - x.batem || y.posicao - x.posicao || y.pontuacao - x.pontuacao || x.tamanho - y.tamanho)
    lista = [...lista, ...parecidos.slice(0, limite - lista.length)]
  }
  return { termos: termos.map((t) => t.termo), resultados: lista.map(({ alimentoId, nome, pontuacao, parecido, batem }) => ({ alimentoId, nome, pontuacao, parecido, batem })) }
}
