import { lerEvento } from './agenda'
import { ehAreaId } from './areas'
import { CONFIG } from './config'
import { diasEntre, ehDiaValido } from './datas'
import { personalizacaoPadrao, validarPersonalizacao, type Personalizacao, type ResultadoPersonalizacao } from './personalizacao'
import { MAX_METAS_DIA, type TabelasApp } from './tipos'

export const APP_ID = 'missao-diaria'
/** `configuracao` existe a partir da v2; backups v1 não a trazem. */
export interface ArquivoBackup { app: typeof APP_ID; schema_version: number; exported_at: string; tabelas: TabelasApp; configuracao?: Personalizacao }

export function montarBackup(tabelas: TabelasApp, agora: Date, configuracao: Personalizacao = personalizacaoPadrao()): ArquivoBackup {
  return { app: APP_ID, schema_version: CONFIG.schemaVersion, exported_at: agora.toISOString(), tabelas, configuracao }
}

/**
 * Arquivo de configuração pessoal: { app, tipo: "configuracao", versao, nome, areas, metas_sugeridas, agenda, bolso }.
 * Versão 1 ou 2; só a 2 traz "bolso" (RN30). Sem "bolso", quem grava mantém o orçamento já salvo.
 */
export function validarArquivoConfiguracao(bruto: unknown): ResultadoPersonalizacao {
  if (!ehObj(bruto) || bruto.app !== APP_ID || bruto.tipo !== 'configuracao') {
    return { ok: false, erro: 'Este arquivo não é uma configuração do Missão Diária (falta "app" e "tipo": "configuracao").' }
  }
  if (bruto.versao !== 1 && bruto.versao !== 2) return { ok: false, erro: 'A configuração precisa ter "versao": 1 ou 2.' }
  if (bruto.versao === 1 && bruto.bolso != null) return { ok: false, erro: 'O bloco "bolso" só vale com "versao": 2.' }
  return validarPersonalizacao(bruto, true)
}

type Reg = Record<string, unknown>
const ehObj = (x: unknown): x is Reg => typeof x === 'object' && x !== null && !Array.isArray(x)
const str = (x: unknown) => typeof x === 'string' && x.length > 0
const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
const nuloOu = (x: unknown, f: (v: unknown) => boolean) => x === null || f(x)

const VALIDADORES: Record<keyof TabelasApp, (r: Reg) => boolean> = {
  checkins: (r) => str(r.id) && ehDiaValido(r.day) && (r.kind === 'morning' || r.kind === 'night') &&
    nuloOu(r.sleep_hours, num) && nuloOu(r.energy, num) && nuloOu(r.diet_score, num),
  // posição inteira de 1 a 6 e área no formato da RN347: área que o aparelho ainda não conhece é guardada como veio
  goals: (r) => str(r.id) && ehDiaValido(r.day) && Number.isInteger(r.position) && (r.position as number) >= 1 && (r.position as number) <= MAX_METAS_DIA &&
    typeof r.title === 'string' && ehAreaId(r.area_slug) && typeof r.done === 'boolean',
  weights: (r) => str(r.id) && ehDiaValido(r.day) && num(r.weight_kg) &&
    (r.weight_kg as number) >= CONFIG.weightMin && (r.weight_kg as number) <= CONFIG.weightMax,
  expenses: (r) => str(r.id) && ehDiaValido(r.day) && str(r.category) && Number.isInteger(r.amount_cents) &&
    (r.amount_cents as number) > 0,
  water_logs: (r) => ehDiaValido(r.day) && typeof r.bottle1 === 'boolean' && typeof r.bottle2 === 'boolean' &&
    Number.isInteger(r.half_cups) && (r.half_cups as number) >= 0,
  xp_events: (r) => str(r.id) && ehDiaValido(r.day) && num(r.points) && str(r.reason),
  rest_days: (r) => ehDiaValido(r.day),
  savings_deposits: (r) => str(r.id) && str(r.meta_id) && Number.isInteger(r.amount_cents) && (r.amount_cents as number) > 0 &&
    (r.amount_cents as number) <= CONFIG.expenseMaxCents && ehDiaValido(r.day) && ehDiaValido(r.registered_day) && str(r.created_at) &&
    (r.from_savings === undefined || typeof r.from_savings === 'boolean'),
  fixed_removals: (r) => typeof r.mes === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.mes) && str(r.item_id) && str(r.removed_at),
  // a única validação de evento é `lerEvento`, a mesma do recebimento da sincronização (seção 6.2 da spec da agenda)
  events: (r) => lerEvento(r) !== null,
}
export const NOMES_TABELAS = Object.keys(VALIDADORES) as (keyof TabelasApp)[]
/** Mesma validação do backup, para um registro só (usada ao receber da sincronização). */
export const registroValido = (nome: keyof TabelasApp, r: unknown): boolean => ehObj(r) && VALIDADORES[nome](r)
/** Tabelas que cada versão do backup traz. v1 e v2 não conhecem aportes nem marcas de fixo removido (RN57). */
// A v4 é a v3 com `updated_at` nos registros. Os validadores não exigem o campo: quem importa carimba tudo de novo.
// Só a v5 traz os eventos da agenda: restaurar um backup mais antigo não mexe nos eventos do aparelho (RN227).
const TABELAS_V2: (keyof TabelasApp)[] = ['checkins', 'goals', 'weights', 'expenses', 'water_logs', 'xp_events', 'rest_days']
const TABELAS_V3: (keyof TabelasApp)[] = [...TABELAS_V2, 'savings_deposits', 'fixed_removals']
export const tabelasDaVersao = (v: number): (keyof TabelasApp)[] => (v >= 5 ? NOMES_TABELAS : v >= 3 ? TABELAS_V3 : TABELAS_V2)

export type ResultadoBackup =
  // configuracao é null quando o backup é v1 (migração: o aparelho mantém a configuração atual).
  // tabelas traz só as que a versão do backup conhece; as outras ficam como estão no aparelho.
  | { ok: true; backup: ArquivoBackup; tabelas: Partial<TabelasApp>; contagem: Partial<Record<keyof TabelasApp, number>>; configuracao: Personalizacao | null }
  | { ok: false; erro: string }

/** Valida o arquivo antes de qualquer gravação; nada é sobrescrito se houver erro. */
export function validarBackup(bruto: unknown): ResultadoBackup {
  if (!ehObj(bruto) || bruto.app !== APP_ID) return { ok: false, erro: 'Este arquivo não é um backup do Missão Diária.' }
  const v = bruto.schema_version
  if (!Number.isInteger(v) || (v as number) < 1) return { ok: false, erro: 'O backup não informa a versão do formato.' }
  if ((v as number) > CONFIG.schemaVersion) {
    return { ok: false, erro: `O backup é de uma versão mais nova (${v}). Atualize o app antes de importar.` }
  }
  if (typeof bruto.exported_at !== 'string' || Number.isNaN(Date.parse(bruto.exported_at))) {
    return { ok: false, erro: 'O backup não tem a data de exportação.' }
  }
  if (!ehObj(bruto.tabelas)) return { ok: false, erro: 'O backup está sem as tabelas de dados.' }
  const contagem: Partial<Record<keyof TabelasApp, number>> = {}
  const tabelas: Partial<TabelasApp> = {}
  for (const nome of tabelasDaVersao(v as number)) {
    const lista = bruto.tabelas[nome]
    if (!Array.isArray(lista)) return { ok: false, erro: `Tabela "${nome}" ausente ou inválida.` }
    const ruim = lista.findIndex((r) => !ehObj(r) || !VALIDADORES[nome](r))
    if (ruim >= 0) return { ok: false, erro: `Registro ${ruim + 1} da tabela "${nome}" é inválido.` }
    contagem[nome] = lista.length
    // evento entra só com os campos conhecidos, também dentro das exceções
    Object.assign(tabelas, { [nome]: nome === 'events' ? lista.map(lerEvento) : lista })
  }
  let configuracao: Personalizacao | null = null
  if ((v as number) >= 2) {
    const c = validarPersonalizacao(bruto.configuracao)
    if (!c.ok) return { ok: false, erro: `Configuração do backup inválida. ${c.erro}` }
    configuracao = c.config
  }
  return { ok: true, backup: bruto as unknown as ArquivoBackup, tabelas, contagem, configuracao }
}

/** Aviso se o último export tem mais de 7 dias (ou nunca houve e já existem dados antigos). */
export function backupAtrasado(ultimoExport: string | null, primeiroDiaComDados: string | null, hoje: string): boolean {
  const ref = ultimoExport ? ultimoExport.slice(0, 10) : primeiroDiaComDados
  if (!ref) return false
  const base = ultimoExport ? new Date(ultimoExport).toISOString().slice(0, 10) : ref
  return diasEntre(base, hoje) > CONFIG.backupWarnDays
}
