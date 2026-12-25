import { ehDiaValido } from '../datas'
import { CHAVES_NUTRIENTES, ESTADOS_REFEICAO, FONTES_ALIMENTO, MOTIVOS_DESVIO, type AjustesDieta, type Alimento, type PlanoAlimentar, type RegistroRefeicao } from './tipos'

// Arquivo JSON com TUDO da dieta (planos, registros, alimentos próprios e ajustes). Os dados da dieta ficam só neste
// aparelho, fora do backup e da sincronização do app; este arquivo é a cópia de segurança deles.

export const APP_DIETA = 'missao-diaria-dieta'
export const VERSAO_ARQUIVO_DIETA = 1

/** Plano guardado no banco. O em uso tem `arquivadoEm` null; os anteriores ficam com a data em que saíram de uso. */
export interface PlanoSalvo {
  id: string
  titulo: string
  /** Data escrita no plano ('AAAA-MM-DD'), se houver. */
  data: string | null
  /** ISO 8601 */
  importadoEm: string
  arquivadoEm: string | null
  plano: PlanoAlimentar
}

export interface ConteudoDieta {
  planos: PlanoSalvo[]
  registros: RegistroRefeicao[]
  alimentos: Alimento[]
  ajustes: AjustesDieta
}

export interface ArquivoDieta extends ConteudoDieta { app: typeof APP_DIETA; versao: number; exportadoEm: string }

export const montarArquivoDieta = (c: ConteudoDieta, agora: Date): ArquivoDieta => ({ app: APP_DIETA, versao: VERSAO_ARQUIVO_DIETA, exportadoEm: agora.toISOString(), ...c })
export const serializarArquivoDieta = (a: ArquivoDieta): string => JSON.stringify(a)
export const nomeArquivoDieta = (dia: string) => `missao-diaria-dieta-${dia}.json`

// ---------- validação ----------

type Obj = Record<string, unknown>
const ehObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)
const ehTexto = (x: unknown): x is string => typeof x === 'string'
const ehNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const ehTextoOuNulo = (x: unknown) => x === null || ehTexto(x)
const ehNumOuNulo = (x: unknown) => x === null || ehNum(x)
const ehInstante = (x: unknown) => ehTexto(x) && !Number.isNaN(Date.parse(x))
const lista = <T>(x: unknown, f: (y: unknown) => y is T): x is T[] => Array.isArray(x) && x.every(f)
const mapaDe = (x: unknown, f: (y: unknown) => boolean) => ehObj(x) && Object.values(x).every(f)
const indices = (x: unknown) => mapaDe(x, (v) => ehNum(v) || typeof v === 'boolean')

const opcaoValida = (o: unknown): boolean => ehObj(o) && ehTexto(o.texto) && ehTexto(o.nome) && ehNum(o.quantidade) && ehTexto(o.medida)
  && ehNumOuNulo(o.gramasNaMedida) && ehTextoOuNulo(o.descricao) && typeof o.quantidadeCompartilhada === 'boolean'
  && ehTextoOuNulo(o.alimentoId) && ehNum(o.confianca) && ehTextoOuNulo(o.notaLigacao)
const itemValido = (i: unknown): boolean => ehObj(i) && Array.isArray(i.opcoes) && i.opcoes.length > 0 && i.opcoes.every(opcaoValida)
  && (i.grupo === null || i.grupo === 'frutas') && typeof i.carboidrato === 'boolean'
const varianteValida = (v: unknown): boolean => ehObj(v) && ehTexto(v.nome) && Array.isArray(v.itens) && v.itens.every(itemValido) && typeof v.regraAssado === 'boolean'
const refeicaoValida = (r: unknown): boolean => ehObj(r) && ehTexto(r.id) && ehTexto(r.hora) && /^\d{2}:\d{2}$/.test(r.hora) && ehTexto(r.nome)
  && lista(r.observacoes, ehTexto) && Array.isArray(r.variantes) && r.variantes.length > 0 && r.variantes.every(varianteValida)
export const planoValido = (p: unknown): p is PlanoAlimentar => ehObj(p) && ehTexto(p.titulo) && (p.data === null || ehDiaValido(p.data))
  && ehTextoOuNulo(p.frequencia) && Array.isArray(p.refeicoes) && p.refeicoes.every(refeicaoValida)
const planoSalvoValido = (s: unknown): s is PlanoSalvo => ehObj(s) && ehTexto(s.id) && ehTexto(s.titulo) && (s.data === null || ehDiaValido(s.data))
  && ehInstante(s.importadoEm) && (s.arquivadoEm === null || ehInstante(s.arquivadoEm)) && planoValido(s.plano)

const extraValido = (e: unknown): boolean => ehObj(e) && (
  (e.tipo === 'alimento' && ehTexto(e.alimentoId) && ehNum(e.quantidade) && ehTexto(e.medida))
  || (e.tipo === 'livre' && ehTexto(e.descricao) && ehNum(e.kcal)))
export const registroValido = (r: unknown): r is RegistroRefeicao => ehObj(r) && ehTexto(r.id) && ehDiaValido(r.dia) && ehTexto(r.refeicaoId)
  && r.id === `${r.dia}:${r.refeicaoId}` && ehTexto(r.planoId)
  && (r.estado === null || ESTADOS_REFEICAO.includes(r.estado as never))
  && ehObj(r.escolhas) && ehNum(r.escolhas.variante) && indices(r.escolhas.opcoes) && indices(r.escolhas.assado)
  && lista(r.desmarcados, ehNum) && Array.isArray(r.extras) && r.extras.every(extraValido)
  && (r.motivo === null || MOTIVOS_DESVIO.includes(r.motivo as never)) && ehInstante(r.atualizadoEm)
export const alimentoValido = (a: unknown): a is Alimento => ehObj(a) && ehTexto(a.id) && ehTexto(a.nome) && ehTexto(a.fonte) && ehTexto(a.referencia)
  && ehTextoOuNulo(a.categoria) && (a.unidade === 'g' || a.unidade === 'ml') && ehObj(a.por100)
  && CHAVES_NUTRIENTES.every((k) => ehNumOuNulo((a.por100 as Obj)[k]))
/**
 * Leitura tolerante da fonte de um alimento próprio (banco e arquivo importado): fonte desconhecida, de uma versão
 * mais nova ou mais velha do app, vira 'rótulo', que continua editável e apagável.
 */
export const comFonteConhecida = (a: Alimento): Alimento => (FONTES_ALIMENTO.includes(a.fonte) ? a : { ...a, fonte: 'rótulo' })
export const ajustesValidos = (a: unknown): a is AjustesDieta => ehObj(a) && mapaDe(a.pesosMedida, ehNum) && mapaDe(a.alimentoPorTexto, ehTexto)
  && mapaDe(a.medidaNoTotal, (v) => typeof v === 'boolean') && lista(a.confirmadas, ehTexto) && ehNumOuNulo(a.metaKg) && ehNumOuNulo(a.gastoFormulaKcal)
  && (a.contarSuspeitos === undefined || typeof a.contarSuspeitos === 'boolean')

export type ResultadoArquivoDieta = { ok: true; arquivo: ArquivoDieta } | { ok: false; erro: string }

/** Confere um arquivo lido (já passado por JSON.parse). Recusa o arquivo inteiro se algo estiver fora do formato. */
export function validarArquivoDieta(bruto: unknown): ResultadoArquivoDieta {
  if (!ehObj(bruto) || bruto.app !== APP_DIETA) return { ok: false, erro: 'Este arquivo não é uma cópia da Dieta do Missão Diária.' }
  if (!ehNum(bruto.versao) || bruto.versao > VERSAO_ARQUIVO_DIETA) return { ok: false, erro: 'Arquivo de uma versão mais nova do app. Atualize o app e tente de novo.' }
  if (!ehInstante(bruto.exportadoEm)) return { ok: false, erro: 'Arquivo sem a data da cópia.' }
  if (!lista(bruto.planos, planoSalvoValido)) return { ok: false, erro: 'Algum plano do arquivo está incompleto.' }
  if (bruto.planos.filter((p) => p.arquivadoEm === null).length > 1) return { ok: false, erro: 'O arquivo tem mais de um plano em uso.' }
  if (!lista(bruto.registros, registroValido)) return { ok: false, erro: 'Algum registro de refeição do arquivo está incompleto.' }
  if (!lista(bruto.alimentos, alimentoValido)) return { ok: false, erro: 'Algum alimento cadastrado do arquivo está incompleto.' }
  if (!ajustesValidos(bruto.ajustes)) return { ok: false, erro: 'Os ajustes do arquivo estão incompletos.' }
  const arquivo = bruto as unknown as ArquivoDieta
  return { ok: true, arquivo: { ...arquivo, alimentos: arquivo.alimentos.map(comFonteConhecida) } }
}

/** Lê o texto do arquivo: JSON.parse mais validação, com erro em palavras comuns. */
export function lerArquivoDieta(texto: string): ResultadoArquivoDieta {
  try {
    return validarArquivoDieta(JSON.parse(texto))
  } catch {
    return { ok: false, erro: 'Não consegui ler o arquivo: ele não é um JSON válido.' }
  }
}
