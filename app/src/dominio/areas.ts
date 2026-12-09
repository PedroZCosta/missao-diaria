// Áreas (Adendo 1 da spec, RN335 a RN349): uma lista só para metas, sugestões, agenda e importação de agenda.
// As 20 prontas têm slug, nome padrão e cor fixos (tipos.ts); as próprias moram na configuração (`areas_proprias`) e só são marcadas
// como apagadas, nunca removidas, para os registros antigos continuarem com nome e cor. Regras puras, sem banco.
import { somarDias } from './datas'
import { AREAS, AREAS_PRONTAS, type AgendaEvent, type AreaId, type AreaPronta, type DayGoal } from './tipos'

export const LIMITES_AREA = { nome: 30, ativas: 30, guardadas: 200, maisUsadas: 6, janelaDias: 60 } as const

/** Formato aceito em qualquer registro (RN347): área desconhecida é guardada como veio, desde que seja um texto assim. */
export const ehAreaId = (x: unknown): x is AreaId => typeof x === 'string' && /^[a-z0-9-]{1,40}$/.test(x)
/** `slug` de área própria (RN338): `minha-` e 8 caracteres; nenhuma pronta começa assim. */
export const ehSlugProprio = (x: unknown): x is string => typeof x === 'string' && /^minha-[a-z0-9]{8}$/.test(x)
export const ehPronta = (x: unknown): x is AreaPronta => typeof x === 'string' && Object.hasOwn(AREAS, x)

/** As 12 cores da paleta própria (RN339), gravadas pelo nome. Os tons estão em index.css (`--p-<cor>`). */
export const CORES_PROPRIAS = [
  { cor: 'vermelho', nome: 'Vermelho' }, { cor: 'laranja', nome: 'Laranja' }, { cor: 'amarelo', nome: 'Amarelo' },
  { cor: 'lima', nome: 'Lima' }, { cor: 'verde', nome: 'Verde' }, { cor: 'ciano', nome: 'Ciano' },
  { cor: 'azul', nome: 'Azul' }, { cor: 'roxo', nome: 'Roxo' }, { cor: 'magenta', nome: 'Magenta' },
  { cor: 'rosa', nome: 'Rosa' }, { cor: 'marrom', nome: 'Marrom' }, { cor: 'cinza', nome: 'Cinza' },
] as const
export type CorPropria = (typeof CORES_PROPRIAS)[number]['cor']
export const ehCorPropria = (x: unknown): x is CorPropria => CORES_PROPRIAS.some((c) => c.cor === x)
export const varDaCor = (c: CorPropria) => `var(--p-${c})`

export interface AreaPropria { slug: string; nome: string; cor: CorPropria; apagada: boolean }
/** O pedaço da configuração que as áreas usam. */
export interface ConfigAreas { areas: Record<AreaPronta, string>; areas_proprias: AreaPropria[] }

export interface AreaInfo { slug: AreaId; nome: string; cor: string; propria: boolean; apagada: boolean; desconhecida: boolean }

export const NOME_DESCONHECIDA = 'Área não encontrada'

/** Nome e cor de qualquer `slug`: pronta (com o nome renomeado), própria (inclusive apagada) ou desconhecida (RN342, RN347). */
export function infoArea(c: ConfigAreas, slug: AreaId): AreaInfo {
  if (ehPronta(slug)) return { slug, nome: c.areas[slug] ?? AREAS[slug].nome, cor: AREAS[slug].cor, propria: false, apagada: false, desconhecida: false }
  const p = c.areas_proprias.find((a) => a.slug === slug)
  if (p) return { slug, nome: p.nome, cor: varDaCor(p.cor), propria: true, apagada: p.apagada, desconhecida: false }
  return { slug, nome: NOME_DESCONHECIDA, cor: 'var(--mu)', propria: false, apagada: false, desconhecida: true }
}
export const nomeDaArea = (slug: AreaId, c: ConfigAreas) => infoArea(c, slug).nome
export const corDaArea = (slug: AreaId, c: ConfigAreas) => infoArea(c, slug).cor

/** As áreas que dá para escolher (RN336): prontas na ordem da tabela, depois as próprias não apagadas na ordem de criação. */
export function areasDisponiveis(c: ConfigAreas): AreaInfo[] {
  return [
    ...AREAS_PRONTAS.map((s) => infoArea(c, s)),
    ...c.areas_proprias.filter((a) => !a.apagada).map((a) => infoArea(c, a.slug)),
  ]
}
export const ehDisponivel = (c: ConfigAreas, slug: AreaId) => ehPronta(slug) || c.areas_proprias.some((a) => a.slug === slug && !a.apagada)

/** Comparação sem maiúsculas e sem acentos (RN337, RN344). */
export const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/** Busca por "contém", sem acentos e sem maiúsculas (RN344). */
export const filtrarAreas = (lista: AreaInfo[], busca: string): AreaInfo[] => {
  const b = semAcento(busca)
  return b ? lista.filter((a) => semAcento(a.nome).includes(b)) : lista
}

export const ordemAlfabetica = (lista: AreaInfo[]): AreaInfo[] => [...lista].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))

/**
 * "Mais usadas" (RN345): até 6 áreas disponíveis pela contagem de metas e de eventos (série conta uma vez) nos últimos 60 dias até hoje;
 * desempate pelo uso mais recente e depois pelo nome. Completa com as prontas na ordem da tabela. Nada é gravado.
 */
export function maisUsadas(c: ConfigAreas, goals: DayGoal[], events: AgendaEvent[], hoje: string): AreaInfo[] {
  const desde = somarDias(hoje, -(LIMITES_AREA.janelaDias - 1))
  const uso = new Map<string, { n: number; ultimo: string }>()
  const contar = (slug: string, dia: string) => {
    const u = uso.get(slug) ?? { n: 0, ultimo: '' }
    uso.set(slug, { n: u.n + 1, ultimo: dia > u.ultimo ? dia : u.ultimo })
  }
  for (const g of goals) if (g.day >= desde && g.day <= hoje) contar(g.area_slug, g.day)
  for (const e of events) {
    if (e.day > hoje) continue
    // a série vale enquanto tem ocorrência na janela; o uso mais recente é hoje ou o último dia dela
    const fim = e.weekdays.length ? (e.until && e.until < hoje ? e.until : hoje) : e.day
    if (fim >= desde) contar(e.area_slug, fim)
  }
  const usadas = [...uso.entries()]
    .filter(([s]) => ehDisponivel(c, s))
    .map(([s, u]) => ({ info: infoArea(c, s), ...u }))
    .sort((a, b) => b.n - a.n || b.ultimo.localeCompare(a.ultimo) || a.info.nome.localeCompare(b.info.nome, 'pt-BR'))
    .slice(0, LIMITES_AREA.maisUsadas)
    .map((x) => x.info)
  for (const s of AREAS_PRONTAS) {
    if (usadas.length >= LIMITES_AREA.maisUsadas) break
    if (!usadas.some((a) => a.slug === s)) usadas.push(infoArea(c, s))
  }
  return usadas
}

/** Quantas metas e eventos do aparelho usam a área (pergunta antes de apagar, RN342). */
export function contarUso(slug: AreaId, goals: DayGoal[], events: AgendaEvent[]): { metas: number; eventos: number } {
  return {
    metas: goals.filter((g) => g.area_slug === slug).length,
    eventos: events.filter((e) => e.area_slug === slug || Object.values(e.exceptions).some((x) => !x.deleted && x.area_slug === slug)).length,
  }
}

/** `slug` novo (RN338), sem repetir nenhum já guardado, nem os apagados. */
export function gerarSlugArea(c: ConfigAreas, aleatorio: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32): string {
  const letras = 'abcdefghijklmnopqrstuvwxyz0123456789'
  for (;;) {
    const slug = `minha-${Array.from({ length: 8 }, () => letras[Math.floor(aleatorio() * letras.length)]).join('')}`
    if (!c.areas_proprias.some((a) => a.slug === slug)) return slug
  }
}

/** Cor padrão ao criar (RN339): a primeira da paleta entre as menos usadas pelas próprias não apagadas. */
export function corPadraoPropria(c: ConfigAreas): CorPropria {
  const ativas = c.areas_proprias.filter((a) => !a.apagada)
  const usos = CORES_PROPRIAS.map((p) => ativas.filter((a) => a.cor === p.cor).length)
  return CORES_PROPRIAS[usos.indexOf(Math.min(...usos))].cor
}

export const ERRO_NOME_AREA = 'Dê um nome de 1 a 30 letras.'
export const ERRO_NOME_REPETIDO = 'Já existe uma área com este nome.'
export const ERRO_LIMITE_ATIVAS = 'Você já tem 30 áreas suas. Apague uma para criar outra.'
export const ERRO_LIMITE_GUARDADAS = 'Você chegou ao limite de áreas guardadas.'

export type ResultadoArea<T> = { ok: true; config: T; slug: string } | { ok: false; erro: string; apagada?: AreaPropria }

/**
 * Nome de área (RN337): de 1 a 30 caracteres depois de aparar, uma linha, sem repetir o nome atual de outra área disponível
 * (sem diferenciar maiúsculas nem acentos). Se bater com uma própria apagada, devolve ela, para oferecer "Trazer de volta".
 */
export function conferirNome(c: ConfigAreas, nome: string, exceto?: AreaId): { ok: true; nome: string } | { ok: false; erro: string; apagada?: AreaPropria } {
  const t = nome.trim()
  if (!t || [...t].length > LIMITES_AREA.nome || /[\r\n]/.test(t)) return { ok: false, erro: ERRO_NOME_AREA }
  const n = semAcento(t)
  if (areasDisponiveis(c).some((a) => a.slug !== exceto && semAcento(a.nome) === n)) return { ok: false, erro: ERRO_NOME_REPETIDO }
  const apagada = c.areas_proprias.find((a) => a.apagada && a.slug !== exceto && semAcento(a.nome) === n)
  if (apagada) return { ok: false, erro: ERRO_NOME_REPETIDO, apagada }
  return { ok: true, nome: t }
}

const ativas = (c: ConfigAreas) => c.areas_proprias.filter((a) => !a.apagada).length
const trocar = <T extends ConfigAreas>(c: T, slug: string, parte: Partial<AreaPropria>): T =>
  ({ ...c, areas_proprias: c.areas_proprias.map((a) => (a.slug === slug ? { ...a, ...parte } : a)) })

/** Cria a área própria (RN337 a RN340). `slug` vem de `gerarSlugArea`. */
export function criarArea<T extends ConfigAreas>(c: T, nome: string, cor: CorPropria, slug: string): ResultadoArea<T> {
  const n = conferirNome(c, nome)
  if (!n.ok) return n
  if (ativas(c) >= LIMITES_AREA.ativas) return { ok: false, erro: ERRO_LIMITE_ATIVAS }
  if (c.areas_proprias.length >= LIMITES_AREA.guardadas) return { ok: false, erro: ERRO_LIMITE_GUARDADAS }
  return { ok: true, slug, config: { ...c, areas_proprias: [...c.areas_proprias, { slug, nome: n.nome, cor, apagada: false }] } }
}

/** Renomeia pronta (guarda em `areas`) ou própria; o `slug` nunca muda (RN341). */
export function renomearArea<T extends ConfigAreas>(c: T, slug: AreaId, nome: string): ResultadoArea<T> {
  const n = conferirNome(c, nome, slug)
  if (!n.ok) return { ok: false, erro: n.erro }
  if (ehPronta(slug)) return { ok: true, slug, config: { ...c, areas: { ...c.areas, [slug]: n.nome } } }
  if (!c.areas_proprias.some((a) => a.slug === slug)) return { ok: false, erro: NOME_DESCONHECIDA }
  return { ok: true, slug, config: trocar(c, slug, { nome: n.nome }) }
}

export function mudarCorArea<T extends ConfigAreas>(c: T, slug: AreaId, cor: CorPropria): ResultadoArea<T> {
  if (!c.areas_proprias.some((a) => a.slug === slug)) return { ok: false, erro: NOME_DESCONHECIDA }
  return { ok: true, slug, config: trocar(c, slug, { cor }) }
}

/** Apagar só marca (RN342): nome e cor ficam para os registros antigos. Área pronta não se apaga. */
export function apagarArea<T extends ConfigAreas>(c: T, slug: AreaId): ResultadoArea<T> {
  if (!c.areas_proprias.some((a) => a.slug === slug && !a.apagada)) return { ok: false, erro: NOME_DESCONHECIDA }
  return { ok: true, slug, config: trocar(c, slug, { apagada: true }) }
}

/** "Trazer de volta" (RN343): mesmo `slug`, nome e cor, respeitando o limite e a unicidade do nome. */
export function trazerDeVolta<T extends ConfigAreas>(c: T, slug: AreaId): ResultadoArea<T> {
  const a = c.areas_proprias.find((x) => x.slug === slug && x.apagada)
  if (!a) return { ok: false, erro: NOME_DESCONHECIDA }
  if (ativas(c) >= LIMITES_AREA.ativas) return { ok: false, erro: ERRO_LIMITE_ATIVAS }
  if (areasDisponiveis(c).some((x) => semAcento(x.nome) === semAcento(a.nome))) return { ok: false, erro: `${ERRO_NOME_REPETIDO} Renomeie uma delas antes.` }
  return { ok: true, slug, config: trocar(c, slug, { apagada: false }) }
}

type Reg = Record<string, unknown>
const ehObj = (x: unknown): x is Reg => typeof x === 'object' && x !== null && !Array.isArray(x)

/** Valida `areas_proprias` da configuração (RN349). `nomesProntas`: os nomes atuais das prontas, para a unicidade. */
export function lerAreasProprias(bruto: unknown, nomesProntas: string[]): AreaPropria[] | string {
  if (!Array.isArray(bruto) || bruto.length > LIMITES_AREA.guardadas) return `"areas_proprias" precisa ser uma lista de até ${LIMITES_AREA.guardadas} áreas.`
  const saida: AreaPropria[] = []
  const vistos = new Set(nomesProntas.map(semAcento))
  for (const [i, a] of bruto.entries()) {
    const rotulo = `A área própria ${i + 1}`
    if (!ehObj(a) || !ehSlugProprio(a.slug) || saida.some((x) => x.slug === a.slug)) return `${rotulo} precisa de um "slug" único no formato minha- e 8 letras.`
    if (typeof a.nome !== 'string' || !a.nome.trim() || [...a.nome.trim()].length > LIMITES_AREA.nome || /[\r\n]/.test(a.nome)) return `${rotulo} precisa de um "nome" de 1 a ${LIMITES_AREA.nome} letras.`
    if (!ehCorPropria(a.cor)) return `${rotulo} precisa de uma "cor" entre ${CORES_PROPRIAS.map((c) => c.cor).join(', ')}.`
    if (a.apagada !== undefined && typeof a.apagada !== 'boolean') return `${rotulo}: "apagada" precisa ser verdadeiro ou falso.`
    const apagada = a.apagada === true
    if (!apagada) {
      if (vistos.has(semAcento(a.nome))) return `${rotulo}: já existe uma área com o nome "${a.nome.trim()}".`
      vistos.add(semAcento(a.nome))
    }
    saida.push({ slug: a.slug, nome: a.nome.trim(), cor: a.cor, apagada })
  }
  if (saida.filter((a) => !a.apagada).length > LIMITES_AREA.ativas) return `"areas_proprias" tem mais de ${LIMITES_AREA.ativas} áreas não apagadas.`
  return saida
}
