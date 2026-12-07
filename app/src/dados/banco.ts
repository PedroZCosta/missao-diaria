import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { eventosXpDoDia } from '../dominio/xp'
import { totalAgua, type EstadoAgua } from '../dominio/agua'
import { validarChave } from '../dominio/falar'
import { ehFixo, fixosDoMes, itemDoFixo, metasConcluidasNoDia, type Bolso } from '../dominio/bolso'
import { personalizacaoPadrao, validarPersonalizacao, type Personalizacao } from '../dominio/personalizacao'
import type {
  AreaSlug, Checkin, DayGoal, Expense, FixedRemoval, RestDay, SavingsDeposit, TabelasApp, WaterLog, WeightEntry, WorkoutStatus, XpEvent,
} from '../dominio/tipos'

// IndexedDB puro via "idb" (sem ORM). Uma object store por entidade da arquitetura.
interface Esquema extends DBSchema {
  checkins: { key: string; value: Checkin }
  goals: { key: string; value: DayGoal; indexes: { por_dia: string } }
  weights: { key: string; value: WeightEntry }
  expenses: { key: string; value: Expense; indexes: { por_dia: string } }
  water_logs: { key: string; value: WaterLog }
  xp_events: { key: string; value: XpEvent; indexes: { por_dia: string } }
  rest_days: { key: string; value: RestDay }
  meta: { key: string; value: { key: string; value: string } }
  savings_deposits: { key: string; value: SavingsDeposit; indexes: { por_meta: string; por_registro: string } }
  fixed_removals: { key: [string, string]; value: FixedRemoval }
}
export type Banco = IDBPDatabase<Esquema>
const TABELAS = ['checkins', 'goals', 'weights', 'expenses', 'water_logs', 'xp_events', 'rest_days', 'savings_deposits', 'fixed_removals'] as const
const TODAS = [...TABELAS, 'meta'] as const

/**
 * Versão do IndexedDB, independente da versão do arquivo de backup (CONFIG.schemaVersion).
 * Nunca pode ser menor que a já instalada nos aparelhos (2), senão o navegador recusa abrir (VersionError).
 * Cada degrau cria só o que falta, para quem vem de qualquer versão anterior (RN58).
 */
export const VERSAO_BANCO = 3

export function abrirBanco(nome = 'missao-diaria'): Promise<Banco> {
  return openDB<Esquema>(nome, VERSAO_BANCO, {
    upgrade(db, antiga) {
      if (antiga < 1) {
        db.createObjectStore('checkins', { keyPath: 'id' })
        db.createObjectStore('goals', { keyPath: 'id' }).createIndex('por_dia', 'day')
        db.createObjectStore('weights', { keyPath: 'id' })
        db.createObjectStore('expenses', { keyPath: 'id' }).createIndex('por_dia', 'day')
        db.createObjectStore('water_logs', { keyPath: 'day' })
        db.createObjectStore('xp_events', { keyPath: 'id' }).createIndex('por_dia', 'day')
        db.createObjectStore('rest_days', { keyPath: 'day' })
        db.createObjectStore('meta', { keyPath: 'key' })
      }
      // v1 -> v2 não mudou stores (a configuração pessoal vive em meta). v2 -> v3: aportes e marcas de fixo removido.
      if (antiga < 3) {
        const aportes = db.createObjectStore('savings_deposits', { keyPath: 'id' })
        aportes.createIndex('por_meta', 'meta_id')
        aportes.createIndex('por_registro', 'registered_day')
        db.createObjectStore('fixed_removals', { keyPath: ['mes', 'item_id'] })
      }
    },
  })
}

/** Estado da chave do Falar (RN65). */
export type EstadoChave = 'ativa' | 'nao_testada' | 'recusada'
/** O que as telas sabem do Falar: nunca a chave, só o estado e os 4 últimos caracteres para mostrar mascarada (RN66). */
export interface ResumoFalar { estado: EstadoChave | 'sem_chave'; final: string; testadaEm: string | null; avisoAceito: string | null }

export interface Dados extends TabelasApp {
  ultimoExport: string | null
  config: Personalizacao
  falar: ResumoFalar
}

/** Configuração guardada (JSON em meta); inválida ou ausente volta ao padrão genérico. */
function lerConfig(json?: string): Personalizacao {
  if (!json) return personalizacaoPadrao()
  try {
    const r = validarPersonalizacao(JSON.parse(json))
    return r.ok ? r.config : personalizacaoPadrao()
  } catch {
    return personalizacaoPadrao()
  }
}

export async function salvarConfig(db: Banco, c: Personalizacao): Promise<void> {
  await db.put('meta', { key: 'configuracao', value: JSON.stringify(c) })
}

export async function carregarTudo(db: Banco): Promise<Dados> {
  const [checkins, goals, weights, expenses, water_logs, xp_events, rest_days, savings_deposits, fixed_removals, ult, cfg, falar] = await Promise.all([
    db.getAll('checkins'), db.getAll('goals'), db.getAll('weights'), db.getAll('expenses'),
    db.getAll('water_logs'), db.getAll('xp_events'), db.getAll('rest_days'), db.getAll('savings_deposits'), db.getAll('fixed_removals'),
    db.get('meta', 'ultimo_export'), db.get('meta', 'configuracao'), lerResumoFalar(db),
  ])
  return {
    checkins, goals, weights, expenses, water_logs, xp_events, rest_days, savings_deposits, fixed_removals,
    ultimoExport: ult?.value ?? null, config: lerConfig(cfg?.value), falar,
  }
}

// ---------- Falar: chave da IA (RN64 a RN68, RN72) ----------
// Mora em registros próprios da store "meta", fora de "configuracao" e das TABELAS, que são o que o backup leva.
// Por isso exportar não a inclui, e restaurar backup ou importar configuração não a apagam.

// O nome do registro vem do provedor anterior e fica como está: trocar criaria um registro novo e deixaria a chave antiga órfã no aparelho.
const META_CHAVE = 'ia_chave_anthropic'
const META_ESTADO = 'ia_estado'
const META_AVISO = 'ia_aviso_aceito'
const ESTADOS_CHAVE: readonly string[] = ['ativa', 'nao_testada', 'recusada']

/** A chave é lida sob demanda, só na hora da chamada; não entra em `Dados` nem em estado de tela. */
export async function lerChaveIa(db: Banco): Promise<string | null> {
  return (await db.get('meta', META_CHAVE))?.value ?? null
}

async function lerResumoFalar(db: Banco): Promise<ResumoFalar> {
  const [chave, estado, aviso] = await Promise.all([db.get('meta', META_CHAVE), db.get('meta', META_ESTADO), db.get('meta', META_AVISO)])
  const avisoAceito = aviso?.value ?? null
  if (!chave?.value) return { estado: 'sem_chave', final: '', testadaEm: null, avisoAceito }
  let lido: { estado?: unknown; testada_em?: unknown } = {}
  try {
    lido = JSON.parse(estado?.value ?? '{}')
  } catch { /* estado ilegível vale como não testada */ }
  // chave guardada que não passa no formato atual (a do provedor anterior, por exemplo) vale como recusada, sem chamada
  if (!validarChave(chave.value).ok) lido = { estado: 'recusada' }
  return {
    estado: ESTADOS_CHAVE.includes(lido.estado as string) ? (lido.estado as EstadoChave) : 'nao_testada',
    final: chave.value.slice(-4), testadaEm: typeof lido.testada_em === 'string' ? lido.testada_em : null, avisoAceito,
  }
}

/** Guarda a chave (já validada) como "não testada" e registra o aceite do aviso na primeira vez (RN72). */
export async function salvarChaveIa(db: Banco, chave: string): Promise<void> {
  const tx = db.transaction('meta', 'readwrite')
  await tx.store.put({ key: META_CHAVE, value: chave })
  await tx.store.put({ key: META_ESTADO, value: JSON.stringify({ estado: 'nao_testada', testada_em: null }) })
  if (!(await tx.store.get(META_AVISO))) await tx.store.put({ key: META_AVISO, value: agora() })
  await tx.done
}

/** Resultado do teste ou recusa durante o uso (RN65, RN87). Sem chave guardada, não faz nada. */
export async function marcarChaveIa(db: Banco, estado: EstadoChave): Promise<void> {
  const tx = db.transaction('meta', 'readwrite')
  if (await tx.store.get(META_CHAVE)) {
    await tx.store.put({ key: META_ESTADO, value: JSON.stringify({ estado, testada_em: estado === 'nao_testada' ? null : agora() }) })
  }
  await tx.done
}

/** Apaga a chave e o estado dela; o aceite do aviso e todos os registros ficam (RN67). */
export async function apagarChaveIa(db: Banco): Promise<void> {
  const tx = db.transaction('meta', 'readwrite')
  await tx.store.delete(META_CHAVE)
  await tx.store.delete(META_ESTADO)
  await tx.done
}

const agora = () => new Date().toISOString()
const abrirTx = (db: Banco) => db.transaction([...TODAS], 'readwrite')
type Tx = ReturnType<typeof abrirTx>
const configDaTx = async (tx: Tx) => lerConfig((await tx.objectStore('meta').get('configuracao'))?.value)

/** Grava a configuração; sem "bolso" (arquivo v1, v2 sem bolso ou backup antigo), mantém o bolso já salvo (RN30). */
async function gravarConfig(tx: Tx, c: Personalizacao) {
  const bolso = c.bolso ?? (await configDaTx(tx)).bolso
  await tx.objectStore('meta').put({ key: 'configuracao', value: JSON.stringify({ ...c, bolso }) })
  return bolso
}

/** Recalcula os eventos de XP de um dia a partir do estado gravado (idempotente, RN28). */
async function recalcularXp(tx: Tx, day: string) {
  const [morning, night, water, pesoM, pesoA] = await Promise.all([
    tx.objectStore('checkins').get(`${day}:morning`),
    tx.objectStore('checkins').get(`${day}:night`),
    tx.objectStore('water_logs').get(day),
    tx.objectStore('weights').get(`${day}:manual`),
    tx.objectStore('weights').get(`${day}:shortcuts`),
  ])
  const goals = await tx.objectStore('goals').index('por_dia').getAll(day)
  // aportes registrados no dia e metas que eles concluíram entram aqui, senão sumiriam no próximo check-in (RN55, risco R2)
  const aportesDia = await tx.objectStore('savings_deposits').index('por_registro').getAll(day)
  let metasConcluidas: string[] = []
  if (aportesDia.length) {
    const ids = new Set(aportesDia.map((a) => a.meta_id))
    const metas = ((await configDaTx(tx)).bolso?.metas ?? []).filter((m) => ids.has(m.id))
    const daMeta = (await Promise.all([...ids].map((id) => tx.objectStore('savings_deposits').index('por_meta').getAll(id)))).flat()
    metasConcluidas = metasConcluidasNoDia(metas, daMeta, day)
  }
  const eventos = eventosXpDoDia({
    day, morning: morning ?? null, night: night ?? null, goals: goals.sort((a, b) => a.position - b.position),
    hasWeight: Boolean(pesoM ?? pesoA), water: water ?? null, aportes: aportesDia.length, metasConcluidas,
  })
  const antigos = await tx.objectStore('xp_events').index('por_dia').getAllKeys(day)
  await Promise.all(antigos.map((k) => tx.objectStore('xp_events').delete(k)))
  await Promise.all(eventos.map((e) => tx.objectStore('xp_events').put(e)))
  if (water) {
    const concedido = eventos.some((e) => e.reason === 'water')
    if (water.xp_granted !== concedido) await tx.objectStore('water_logs').put({ ...water, xp_granted: concedido })
  }
}

const novoCheckin = (day: string, kind: Checkin['kind'], antigo?: Checkin): Checkin => ({
  id: `${day}:${kind}`, day, kind,
  sleep_hours: null, sleep_quality: null, energy: null, workout_status: null, diet_score: null,
  created_at: antigo?.created_at ?? agora(), updated_at: agora(),
})

export interface EntradaManha {
  day: string
  pesoKg: number | null
  sleepHours: number | null
  energy: number | null
  goals: { title: string; area_slug: AreaSlug }[] // 3 posições; título vazio remove a meta
}

/** Reenvio atualiza o mesmo registro (RN1). Salvar parcial é permitido (RN2). */
export async function salvarManha(db: Banco, e: EntradaManha): Promise<void> {
  const tx = abrirTx(db)
  const antigo = await tx.objectStore('checkins').get(`${e.day}:morning`)
  await tx.objectStore('checkins').put({ ...novoCheckin(e.day, 'morning', antigo), sleep_hours: e.sleepHours, energy: e.energy })
  if (e.pesoKg !== null) {
    await tx.objectStore('weights').put({
      id: `${e.day}:manual`, day: e.day, weight_kg: e.pesoKg, source: 'manual', measured_at: agora(),
    })
  }
  for (let i = 0; i < 3; i++) {
    const pos = (i + 1) as 1 | 2 | 3
    const id = `${e.day}:${pos}`
    const g = e.goals[i]
    const titulo = g?.title.trim() ?? ''
    if (!titulo) {
      await tx.objectStore('goals').delete(id)
      continue
    }
    const atual = await tx.objectStore('goals').get(id)
    await tx.objectStore('goals').put({
      id, day: e.day, position: pos, title: titulo, area_slug: g.area_slug,
      done: atual && atual.title === titulo ? atual.done : false, updated_at: agora(),
    })
  }
  await recalcularXp(tx, e.day)
  await tx.done
}

export interface EntradaNoite {
  day: string
  workout: WorkoutStatus | null
  diet: 1 | 2 | 3 | null
  water: EstadoAgua
  goalsDone: Record<string, boolean>
  expenses: { category: string; amount_cents: number }[]
}

export async function salvarNoite(db: Banco, e: EntradaNoite): Promise<void> {
  const tx = abrirTx(db)
  const antigo = await tx.objectStore('checkins').get(`${e.day}:night`)
  await tx.objectStore('checkins').put({ ...novoCheckin(e.day, 'night', antigo), workout_status: e.workout, diet_score: e.diet })
  for (const g of await tx.objectStore('goals').index('por_dia').getAll(e.day)) {
    if (g.id in e.goalsDone && e.goalsDone[g.id] !== g.done) await tx.objectStore('goals').put({ ...g, done: e.goalsDone[g.id], updated_at: agora() })
  }
  await gravarAgua(tx, e.day, e.water)
  // reenvio substitui os gastos do check-in (idempotente)
  const checkinId = `${e.day}:night`
  for (const x of await tx.objectStore('expenses').index('por_dia').getAll(e.day)) {
    if (x.checkin_id === checkinId) await tx.objectStore('expenses').delete(x.id)
  }
  for (const x of e.expenses) {
    await tx.objectStore('expenses').put({
      id: crypto.randomUUID(), day: e.day, category: x.category, amount_cents: x.amount_cents, note: null, checkin_id: checkinId,
    })
  }
  await recalcularXp(tx, e.day)
  await tx.done
}

async function gravarAgua(tx: Tx, day: string, w: EstadoAgua) {
  const atual = await tx.objectStore('water_logs').get(day)
  await tx.objectStore('water_logs').put({
    day, bottle1: w.bottle1, bottle2: w.bottle2, half_cups: w.half_cups, total_ml: totalAgua(w), xp_granted: atual?.xp_granted ?? false,
  })
}

export async function salvarAgua(db: Banco, day: string, w: EstadoAgua): Promise<void> {
  const tx = abrirTx(db)
  await gravarAgua(tx, day, w)
  await recalcularXp(tx, day)
  await tx.done
}

export async function alternarMeta(db: Banco, id: string): Promise<void> {
  const tx = abrirTx(db)
  const g = await tx.objectStore('goals').get(id)
  if (g) {
    await tx.objectStore('goals').put({ ...g, done: !g.done, updated_at: agora() })
    await recalcularXp(tx, g.day)
  }
  await tx.done
}

export async function alternarFolga(db: Banco, day: string): Promise<void> {
  const tx = abrirTx(db)
  if (await tx.objectStore('rest_days').get(day)) await tx.objectStore('rest_days').delete(day)
  else await tx.objectStore('rest_days').put({ day })
  await tx.done
}

// ---------- gastos lançados pelo Bolso, sem check-in (RN100 a RN103) ----------

export interface EntradaGasto { category: string; amount_cents: number; note: string | null }

/** Grava todos de uma vez (tudo ou nada), com `checkin_id` nulo. Não cria check-in, não gera XP e não passa pelo `salvarNoite`. */
export async function registrarGastos(db: Banco, day: string, lista: EntradaGasto[]): Promise<void> {
  const tx = db.transaction('expenses', 'readwrite')
  for (const g of lista) {
    await tx.store.put({ id: crypto.randomUUID(), day, category: g.category, amount_cents: g.amount_cents, note: g.note, checkin_id: null })
  }
  await tx.done
}

/** Remove um gasto lançado pelo Bolso. Fixo automático e gasto de check-in não saem por aqui. */
export async function removerGastoAvulso(db: Banco, id: string): Promise<void> {
  const tx = db.transaction('expenses', 'readwrite')
  const e = await tx.store.get(id)
  if (e && e.checkin_id === null && !ehFixo(e)) await tx.store.delete(id)
  await tx.done
}

export async function registrarExport(db: Banco, iso: string): Promise<void> {
  await db.put('meta', { key: 'ultimo_export', value: iso })
}

/**
 * Substitui pelo conteúdo do backup, numa só transação (já validado). Só limpa as tabelas que o backup traz:
 * backups v1 e v2 não apagam aportes nem marcas de fixo removido (RN57). Sem `config` (backup v1), mantém a atual.
 * Com `hoje`, recalcula o XP dos dias com aportes e lança os fixos do mês, na mesma operação.
 */
export async function importarTabelas(db: Banco, t: Partial<TabelasApp>, config?: Personalizacao | null, hoje?: string): Promise<void> {
  const tx = abrirTx(db)
  if (config) await gravarConfig(tx, config)
  for (const nome of TABELAS) {
    const lista = t[nome]
    if (!lista) continue
    await tx.objectStore(nome).clear()
    for (const r of lista) await tx.objectStore(nome).put(r as never)
  }
  if (hoje) {
    const dias = new Set((await tx.objectStore('savings_deposits').getAll()).map((a) => a.registered_day))
    for (const d of dias) await recalcularXp(tx, d)
    await gerarFixosTx(tx, (await configDaTx(tx)).bolso, hoje)
  }
  await tx.done
}

export const tabelasDe = (d: Dados): TabelasApp => ({
  checkins: d.checkins, goals: d.goals, weights: d.weights, expenses: d.expenses,
  water_logs: d.water_logs, xp_events: d.xp_events, rest_days: d.rest_days,
  savings_deposits: d.savings_deposits, fixed_removals: d.fixed_removals,
})

/** Importa o arquivo de configuração e já lança os fixos devidos do mês (fluxo F1). */
export async function importarConfiguracao(db: Banco, c: Personalizacao, hoje: string): Promise<void> {
  const tx = abrirTx(db)
  const bolso = await gravarConfig(tx, c)
  await gerarFixosTx(tx, bolso, hoje)
  await tx.done
}

// ---------- fixos automáticos (RN41 a RN46) ----------

async function gerarFixosTx(tx: Tx, bolso: Bolso | null, hoje: string): Promise<number> {
  let criados = 0
  for (const f of fixosDoMes(bolso, hoje)) {
    if (!f.devido) continue
    const [existe, removido] = await Promise.all([
      tx.objectStore('expenses').get(f.id), tx.objectStore('fixed_removals').get([hoje.slice(0, 7), f.item.id]),
    ])
    if (existe || removido) continue
    await tx.objectStore('expenses').put({ id: f.id, day: f.dia, category: f.categoria, amount_cents: f.valor, note: f.item.nome, checkin_id: null })
    criados++
  }
  return criados
}

/** Lança os fixos devidos do mês do dia lógico, numa transação (idempotente: id fixo:AAAA-MM:item). Devolve quantos criou. */
export async function gerarFixos(db: Banco, hoje: string): Promise<number> {
  const tx = abrirTx(db)
  const n = await gerarFixosTx(tx, (await configDaTx(tx)).bolso, hoje)
  await tx.done
  return n
}

/** "Ajustar valor deste mês": regrava o mesmo id com o novo valor (RN44). */
export async function ajustarFixo(db: Banco, id: string, cents: number): Promise<void> {
  const tx = abrirTx(db)
  const e = await tx.objectStore('expenses').get(id)
  if (e && ehFixo(e)) await tx.objectStore('expenses').put({ ...e, amount_cents: cents })
  await tx.done
}

/** "Remover deste mês": apaga o gasto e marca o par mês e item para o fixo não voltar (RN44). */
export async function removerFixo(db: Banco, id: string): Promise<void> {
  if (!id.startsWith('fixo:')) return
  const tx = abrirTx(db)
  await tx.objectStore('expenses').delete(id)
  await tx.objectStore('fixed_removals').put({ mes: id.slice(5, 12), item_id: itemDoFixo(id), removed_at: agora() })
  await tx.done
}

// ---------- metas de poupança (RN50 a RN55) ----------

/** Recalcula o XP de todos os dias de registro da meta: um aporte pode mudar qual deles concluiu a meta. */
async function recalcularDiasDaMeta(tx: Tx, metaId: string, extra: string[]) {
  const dias = new Set([...extra, ...(await tx.objectStore('savings_deposits').index('por_meta').getAll(metaId)).map((a) => a.registered_day)])
  for (const d of dias) await recalcularXp(tx, d)
}

export interface EntradaAporte { meta_id: string; amount_cents: number; day: string; registered_day: string }

export async function registrarAporte(db: Banco, e: EntradaAporte): Promise<void> {
  const tx = abrirTx(db)
  await tx.objectStore('savings_deposits').put({ id: crypto.randomUUID(), ...e, created_at: agora() })
  await recalcularDiasDaMeta(tx, e.meta_id, [e.registered_day])
  await tx.done
}

/** Desfaz o aporte e recalcula progresso e XP dos dias afetados na mesma transação (RN54). */
export async function desfazerAporte(db: Banco, id: string): Promise<void> {
  const tx = abrirTx(db)
  const a = await tx.objectStore('savings_deposits').get(id)
  if (a) {
    await tx.objectStore('savings_deposits').delete(id)
    await recalcularDiasDaMeta(tx, a.meta_id, [a.registered_day])
  }
  await tx.done
}
