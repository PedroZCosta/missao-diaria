import { normalizarTexto, palavras, radical } from './texto'
import type { Alimento, ItemPlano, PlanoAlimentar, TabelaAlimentos } from './tipos'

// Liga cada texto do plano a um alimento da tabela: primeiro pelo dicionário de apelidos (casos comuns do Dietbox),
// depois por busca aproximada nos nomes. Devolve o melhor candidato, a confiança e os candidatos seguintes.

export interface AlternativaApelido { alimentoId: string; rotulo: string }
export interface Apelido {
  alimentoId: string
  /** Mostrada no detalhe do item (não é dúvida): "A TACO não tem farinha de aveia..." */
  nota?: string
  /** Texto ambíguo: vira dúvida na conferência, com a opção padrão e estas alternativas. */
  ambiguo?: {
    pergunta: string
    rotuloPadrao: string
    alternativas: AlternativaApelido[]
    /** Título curto da dúvida quando o nome do plano é longo. Com `porRefeicao`, ganha as refeições: "Peixe do almoço e do jantar". */
    titulo?: string
    porRefeicao?: boolean
  }
}

const A = (alimentoId: string, nota?: string): Apelido => ({ alimentoId, ...(nota ? { nota } : {}) })

/** Nomes como o Dietbox escreve → alimento. As chaves são normalizadas ao carregar. */
const APELIDOS_BRUTOS: Record<string, Apelido> = {
  'Leite de vaca desnatado': A('comp-leite-desnatado', 'A TACO não traz a energia deste leite: energia e macros de rótulo típico, minerais da TACO.'),
  'Leite desnatado': A('comp-leite-desnatado'),
  'Leite de vaca semidesnatado': A('comp-leite-semidesnatado'),
  'Whey Protein Concentrado': A('comp-whey-concentrado', 'Composição varia por marca; rótulo típico com 80% de proteína.'),
  'Whey protein iso': A('comp-whey-isolado', 'Composição varia por marca.'),
  'Whey protein isolado': A('comp-whey-isolado'),
  'Proteína isolada da carne': A('comp-proteina-carne'),
  'Banana': A('taco-182'), 'Maçã': A('taco-222'), 'Melão': A('taco-236'), 'Mamão': A('taco-225'), 'Laranja': A('taco-214'),
  'Abacaxi': A('taco-164'), 'Manga': A('taco-231'), 'Morango': A('taco-239'), 'Uva': A('taco-256'), 'Pêssego': A('taco-244'),
  'Ameixa': A('taco-172'), 'Pera': A('taco-242'), 'Goiaba': A('taco-200'), 'Graviola': A('taco-201'), 'Melancia': A('taco-235'),
  'Frozen berries': A('comp-frutas-vermelhas'),
  'Pão integral': A('taco-52'), 'Pão francês': A('taco-53'), 'Peito de peru': A('comp-peito-peru'),
  'Queijo muçarela': A('taco-463'), 'Queijo mussarela': A('taco-463'), 'Queijo mozarela': A('taco-463'),
  'Tomate': A('taco-157'), 'Requeijão light': A('comp-requeijao-light'), 'Orégano': A('comp-oregano', 'A TACO não tem orégano; valor da USDA.'),
  'Chia': A('comp-chia'), 'Farinha de chia': A('comp-farinha-chia'), 'Farelo de aveia': A('comp-farelo-aveia'),
  'Farinha de aveia': A('taco-7', 'A TACO não tem farinha de aveia; usei a aveia em flocos, de composição muito parecida.'),
  'Aveia em flocos': A('taco-7'), 'Tapioca de goma': A('comp-tapioca-goma'), 'Tapioca': A('comp-tapioca-goma'),
  'Ovo de galinha': A('taco-488'), 'Ovo': A('taco-488'),
  'Arroz branco (cozido)': A('taco-3'), 'Arroz branco cozido': A('taco-3'),
  'Batata, inglesa, cozida': A('taco-91'), 'Batata, doce, cozida': A('taco-88'),
  'Macarrão Cozido(a)': A('comp-macarrao-cozido'), 'Aipim cozido': A('taco-129'), 'Mandioca cozida': A('taco-129'), 'Quinoa cozida': A('comp-quinoa-cozida'),
  'Peito de frango grelhado': A('taco-410'),
  'Peito de frango Grelhado/Cozido/Desfiado/temperado': A('taco-408'),
  'Carne moída refogada': A('taco-326'),
  'Filé de peixe Tilápia/Merluza/Cação Grelhado/refogado': {
    alimentoId: 'comp-tilapia-grelhada',
    ambiguo: { titulo: 'Peixe', porRefeicao: true, pergunta: 'O plano junta tilápia, merluza e cação num item só. Qual você come mais?', rotuloPadrao: 'Tilápia', alternativas: [{ alimentoId: 'taco-301', rotulo: 'Merluza' }, { alimentoId: 'taco-282', rotulo: 'Cação' }] },
  },
  'Milho verde': {
    alimentoId: 'taco-45',
    ambiguo: { pergunta: 'O plano diz só "milho verde". De que tipo?', rotuloPadrao: 'De lata', alternativas: [{ alimentoId: 'taco-44', rotulo: 'Fresco, da espiga' }] },
  },
  'Couve-flor': {
    alimentoId: 'taco-118',
    ambiguo: { pergunta: 'O plano não diz se é crua ou cozida.', rotuloPadrao: 'Cozida', alternativas: [{ alimentoId: 'taco-117', rotulo: 'Crua' }] },
  },
  'Brócolis (cozido)': A('taco-100'), 'Alface': A('taco-79'), 'Rúcula': A('taco-152'),
  'Cenoura (cozida)': A('taco-109'), 'Cenoura': A('taco-110', 'Sem o preparo no plano, liguei à cenoura crua.'),
  'Couve, manteiga, refogada': A('taco-116'),
  'Iogurte desnatado Natural': A('taco-449'), 'Iogurte com sabor': A('comp-iogurte-sabor-zero'),
  'Doce de leite ponto cremoso': A('taco-501'), 'Doce, de leite, cremoso': A('taco-501'),
  'Biscoito maisena': A('taco-8'), 'Maionese light': A('comp-maionese-light'),
}

export const APELIDOS: ReadonlyMap<string, Apelido> = new Map(Object.entries(APELIDOS_BRUTOS).map(([k, v]) => [normalizarTexto(k), v]))
export const apelidoDe = (nome: string): Apelido | null => APELIDOS.get(normalizarTexto(nome)) ?? null

export interface Candidato { alimentoId: string; nome: string; pontuacao: number }
export interface ResultadoLigacao {
  alimentoId: string | null
  /** 1 quando veio do dicionário de apelidos; senão a pontuação da busca, de 0 a 1. */
  confianca: number
  origem: 'apelido' | 'busca' | 'nenhum'
  nota: string | null
  /** Os seguintes mais parecidos, para a tela oferecer a troca. */
  candidatos: Candidato[]
}

/** Abaixo disso a ligação conta como "não encontrei". Entre isso e LIMIAR_CONFIANCA, "confira". */
export const LIMIAR_MINIMO = 0.35
export const LIMIAR_CONFIANCA = 0.7

function par(a: string, b: string): number {
  if (a === b) return 1
  if (radical(a) === radical(b)) return 0.9
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return 0.7
  return 0
}
const melhorPar = (x: string, lista: string[]) => lista.reduce((m, y) => Math.max(m, par(x, y)), 0)

/** Parecença entre dois nomes, de 0 a 1. Pesa mais achar todas as palavras buscadas (o nome da TACO costuma ser mais longo). */
export function similaridade(busca: string, nome: string): number {
  const q = palavras(busca)
  const c = palavras(nome)
  if (!q.length || !c.length) return 0
  const r = q.reduce((s, x) => s + melhorPar(x, c), 0) / q.length
  const p = c.reduce((s, x) => s + melhorPar(x, q), 0) / c.length
  if (!r || !p) return 0
  const f = (5 * r * p) / (4 * p + r)
  return Math.min(1, par(q[0], c[0]) >= 0.9 ? f + 0.1 : f)
}

/** Busca aproximada na tabela inteira (TACO, complementos e próprios). Para a busca da tela e para a ligação. */
export function buscarAlimentos(texto: string, tabela: TabelaAlimentos, limite = 8): Candidato[] {
  const r: Candidato[] = []
  for (const a of tabela.values()) {
    const pontuacao = similaridade(texto, a.nome)
    if (pontuacao > 0) r.push({ alimentoId: a.id, nome: a.nome, pontuacao: Math.round(pontuacao * 1000) / 1000 })
  }
  return r.sort((x, y) => y.pontuacao - x.pontuacao || x.nome.length - y.nome.length).slice(0, limite)
}

const PREPARO = /^(assad|cozid|grelhad|frit|refogad|torrad|saute|ensopad|desfiad|braseado)/
const ehPreparo = (p: string) => PREPARO.test(p)
const ehCru = (p: string) => p === 'cru' || p === 'crua' || p === 'crus' || p === 'cruas'

/**
 * Busca para registrar o que a pessoa comeu: quando o texto não diz o preparo, a forma pronta para consumo
 * (assado, cozido, grelhado...) vem antes da crua do mesmo alimento. "pão de queijo" traz o assado primeiro;
 * "pão de queijo cru" continua trazendo o cru.
 */
export function buscarAlimentosParaRegistrar(texto: string, tabela: TabelaAlimentos, limite = 8): Candidato[] {
  const q = palavras(texto)
  const todos = buscarAlimentos(texto, tabela, Math.max(limite * 4, 24))
  if (q.some((p) => ehCru(p) || ehPreparo(p))) return todos.slice(0, limite)
  // base do nome sem as palavras de preparo: "pao queijo" serve para o cru e para o assado
  const base = (nome: string) => palavras(nome).filter((p) => !ehCru(p) && !ehPreparo(p)).join(' ')
  const comPreparo = new Set(todos.filter((c) => palavras(c.nome).some(ehPreparo)).map((c) => base(c.nome)))
  const nota = (c: Candidato) => (palavras(c.nome).some(ehCru) && comPreparo.has(base(c.nome)) ? c.pontuacao - 0.05 : c.pontuacao)
  return todos
    .map((c, i) => ({ c, i, n: nota(c) }))
    .sort((x, y) => y.n - x.n || x.i - y.i)
    .slice(0, limite)
    .map((x) => x.c)
}

/** Liga um nome do plano a um alimento. */
export function ligarNome(nome: string, tabela: TabelaAlimentos): ResultadoLigacao {
  const ap = apelidoDe(nome)
  if (ap && tabela.has(ap.alimentoId)) {
    const candidatos = buscarAlimentos(nome, tabela, 6).filter((c) => c.alimentoId !== ap.alimentoId).slice(0, 5)
    return { alimentoId: ap.alimentoId, confianca: 1, origem: 'apelido', nota: ap.nota ?? null, candidatos }
  }
  const cand = buscarAlimentos(nome, tabela, 6)
  const melhor = cand[0]
  if (!melhor || melhor.pontuacao < LIMIAR_MINIMO) return { alimentoId: null, confianca: melhor?.pontuacao ?? 0, origem: 'nenhum', nota: null, candidatos: cand.slice(0, 5) }
  return { alimentoId: melhor.alimentoId, confianca: melhor.pontuacao, origem: 'busca', nota: null, candidatos: cand.slice(1, 6) }
}

/** Parte das kcal que vem do carboidrato (4 kcal/g), para reconhecer a lista de carboidratos da regra do assado. */
function fracaoCarboidrato(a: Alimento | undefined): number {
  if (!a) return 0
  const p = (a.por100.proteina ?? 0) * 4
  const c = (a.por100.carboidrato ?? 0) * 4
  const g = (a.por100.gordura ?? 0) * 9
  return p + c + g > 0 ? c / (p + c + g) : 0
}
const FRACAO_CARBOIDRATO = 0.65

/**
 * Preenche `alimentoId`, `confianca` e `notaLigacao` de cada opção e marca os grupos: `grupo: 'frutas'` quando todas as
 * opções (3 ou mais) são frutas, e `carboidrato` nos itens com alternativas ricas em carboidrato da parte da refeição
 * que traz a regra do assado. Não muda o plano recebido.
 */
export function ligarPlano(plano: PlanoAlimentar, tabela: TabelaAlimentos): PlanoAlimentar {
  const cache = new Map<string, ResultadoLigacao>()
  const ligar = (nome: string) => {
    const k = normalizarTexto(nome)
    if (!cache.has(k)) cache.set(k, ligarNome(nome, tabela))
    return cache.get(k)!
  }
  return {
    ...plano,
    refeicoes: plano.refeicoes.map((r) => ({
      ...r,
      variantes: r.variantes.map((v) => ({
        ...v,
        itens: v.itens.map((it): ItemPlano => {
          const opcoes = it.opcoes.map((o) => {
            const l = ligar(o.nome)
            return { ...o, alimentoId: l.alimentoId, confianca: l.confianca, notaLigacao: l.nota }
          })
          const alimentos = opcoes.map((o) => (o.alimentoId ? tabela.get(o.alimentoId) : undefined))
          const frutas = opcoes.length >= 3 && alimentos.every((a) => a?.categoria === 'Frutas e derivados')
          const carboidrato = v.regraAssado && !frutas && opcoes.length >= 2 && alimentos.every((a) => fracaoCarboidrato(a) >= FRACAO_CARBOIDRATO)
          return { opcoes, grupo: frutas ? 'frutas' : null, carboidrato }
        }),
      })),
    })),
  }
}
