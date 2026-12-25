import { COMPLEMENTOS, type Complemento } from './complementos'
import { CHAVES_NUTRIENTES, type Alimento, type ChaveNutriente, type Nutrientes, type TabelaAlimentos } from './tipos'

/** Formato de tabela-taco.json, gerado por scripts/gerar-tabela-taco.mjs: uma linha por alimento, valores na ordem de `campos`. */
export interface TabelaTacoJson {
  fonte: string
  origem: string
  campos: string[]
  categorias: Record<string, string>
  alimentos: (string | number | null)[][]
}

export const nutrientesVazios = (): Nutrientes => Object.fromEntries(CHAVES_NUTRIENTES.map((k) => [k, null])) as Nutrientes

/** Converte as linhas da TACO em alimentos com id `taco-<número>`. */
export function alimentosDaTaco(t: TabelaTacoJson): Alimento[] {
  const conhecidos = new Set<string>(CHAVES_NUTRIENTES)
  return t.alimentos.map((linha) => {
    const [num, nome, cat, ...valores] = linha
    const por100 = nutrientesVazios()
    t.campos.forEach((campo, i) => {
      if (conhecidos.has(campo)) por100[campo as ChaveNutriente] = typeof valores[i] === 'number' ? (valores[i] as number) : null
    })
    return {
      id: `taco-${num}`, nome: String(nome), fonte: 'TACO', referencia: `TACO ${num}: ${nome}`,
      categoria: t.categorias[String(cat)] ?? null, unidade: 'g', por100,
    }
  })
}

function deComplemento(c: Complemento, base: Alimento | undefined): Alimento {
  const por100 = base ? { ...base.por100 } : nutrientesVazios()
  for (const [k, val] of Object.entries(c.valores)) por100[k as ChaveNutriente] = val ?? null
  return { id: c.id, nome: c.nome, fonte: c.fonte, referencia: c.referencia, categoria: c.categoria, unidade: c.unidade, por100, ...(c.nota ? { nota: c.nota } : {}) }
}

/**
 * Junta a TACO, os complementos (no app, com os pratos prontos: ver `carregarTabela`) e os alimentos próprios do usuário numa tabela só, por id.
 * Um alimento próprio com o mesmo id de outro substitui o original (não deve acontecer: os próprios usam `proprio-`).
 */
export function montarTabela(taco: TabelaTacoJson, proprios: readonly Alimento[] = [], complementos: readonly Complemento[] = COMPLEMENTOS): TabelaAlimentos {
  const mapa = new Map<string, Alimento>()
  for (const a of alimentosDaTaco(taco)) mapa.set(a.id, a)
  for (const c of complementos) mapa.set(c.id, deComplemento(c, c.base ? mapa.get(c.base) : undefined))
  for (const a of proprios) mapa.set(a.id, a)
  return mapa
}

let tacoCarregada: Promise<TabelaTacoJson> | null = null
/**
 * Carrega a TACO sob demanda (import dinâmico: vira um arquivo à parte no build e não pesa a abertura do app).
 * O arquivo entra no cache do service worker, então funciona sem internet.
 */
export function carregarTaco(): Promise<TabelaTacoJson> {
  tacoCarregada ??= import('./tabela-taco.json').then((m) => m.default as TabelaTacoJson).catch((e) => { tacoCarregada = null; throw e })
  return tacoCarregada
}

let pratosCarregados: Promise<readonly Complemento[]> | null = null
/** Complementos mais os pratos prontos, que vêm sob demanda junto com a TACO (arquivo à parte no build, fora da abertura). */
export function carregarComplementos(): Promise<readonly Complemento[]> {
  pratosCarregados ??= import('./pratos-prontos').then((m) => [...COMPLEMENTOS, ...m.PRATOS_PRONTOS]).catch((e) => { pratosCarregados = null; throw e })
  return pratosCarregados
}

/** Atalho: carrega a TACO e os pratos prontos e monta a tabela com os alimentos próprios do usuário. */
export async function carregarTabela(proprios: readonly Alimento[] = []): Promise<TabelaAlimentos> {
  const [taco, complementos] = await Promise.all([carregarTaco(), carregarComplementos()])
  return montarTabela(taco, proprios, complementos)
}

/** Cria um alimento próprio a partir do rótulo (valores por 100 g ou 100 ml; o que não for informado fica sem dado). */
export function criarAlimentoProprio(dados: { id: string; nome: string; unidade?: 'g' | 'ml'; por100: Partial<Nutrientes>; referencia?: string }): Alimento {
  const por100 = nutrientesVazios()
  for (const [k, val] of Object.entries(dados.por100)) if (CHAVES_NUTRIENTES.includes(k as ChaveNutriente)) por100[k as ChaveNutriente] = typeof val === 'number' && Number.isFinite(val) ? val : null
  return { id: dados.id, nome: dados.nome.trim(), fonte: 'rótulo', referencia: dados.referencia ?? 'Rótulo do produto, cadastrado no app', categoria: null, unidade: dados.unidade ?? 'g', por100 }
}
