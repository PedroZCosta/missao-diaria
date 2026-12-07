import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { eventosXpDoDia } from '../dominio/xp'
import { totalAgua, type EstadoAgua } from '../dominio/agua'
import { CONFIG } from '../dominio/config'
import { personalizacaoPadrao, validarPersonalizacao, type Personalizacao } from '../dominio/personalizacao'
import type {
  AreaSlug, Checkin, DayGoal, Expense, RestDay, TabelasApp, WaterLog, WeightEntry, WorkoutStatus, XpEvent,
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
}
export type Banco = IDBPDatabase<Esquema>
const TABELAS = ['checkins', 'goals', 'weights', 'expenses', 'water_logs', 'xp_events', 'rest_days'] as const
const TODAS = [...TABELAS, 'meta'] as const

export function abrirBanco(nome = 'missao-diaria'): Promise<Banco> {
  return openDB<Esquema>(nome, CONFIG.schemaVersion, {
    upgrade(db, antiga) {
      // v1 -> v2 não muda stores: a configuração pessoal vive em meta ("configuracao")
      if (antiga >= 1) return
      db.createObjectStore('checkins', { keyPath: 'id' })
      db.createObjectStore('goals', { keyPath: 'id' }).createIndex('por_dia', 'day')
      db.createObjectStore('weights', { keyPath: 'id' })
      db.createObjectStore('expenses', { keyPath: 'id' }).createIndex('por_dia', 'day')
      db.createObjectStore('water_logs', { keyPath: 'day' })
      db.createObjectStore('xp_events', { keyPath: 'id' }).createIndex('por_dia', 'day')
      db.createObjectStore('rest_days', { keyPath: 'day' })
      db.createObjectStore('meta', { keyPath: 'key' })
    },
  })
}

export interface Dados extends TabelasApp {
  ultimoExport: string | null
  config: Personalizacao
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
  const [checkins, goals, weights, expenses, water_logs, xp_events, rest_days, ult, cfg] = await Promise.all([
    db.getAll('checkins'), db.getAll('goals'), db.getAll('weights'), db.getAll('expenses'),
    db.getAll('water_logs'), db.getAll('xp_events'), db.getAll('rest_days'), db.get('meta', 'ultimo_export'), db.get('meta', 'configuracao'),
  ])
  return { checkins, goals, weights, expenses, water_logs, xp_events, rest_days, ultimoExport: ult?.value ?? null, config: lerConfig(cfg?.value) }
}

const agora = () => new Date().toISOString()
const abrirTx = (db: Banco) => db.transaction([...TODAS], 'readwrite')

/** Recalcula os eventos de XP de um dia a partir do estado gravado (idempotente, RN28). */
async function recalcularXp(tx: ReturnType<typeof abrirTx>, day: string) {
  const [morning, night, water, pesoM, pesoA] = await Promise.all([
    tx.objectStore('checkins').get(`${day}:morning`),
    tx.objectStore('checkins').get(`${day}:night`),
    tx.objectStore('water_logs').get(day),
    tx.objectStore('weights').get(`${day}:manual`),
    tx.objectStore('weights').get(`${day}:shortcuts`),
  ])
  const goals = await tx.objectStore('goals').index('por_dia').getAll(day)
  const eventos = eventosXpDoDia({
    day, morning: morning ?? null, night: night ?? null, goals: goals.sort((a, b) => a.position - b.position),
    hasWeight: Boolean(pesoM ?? pesoA), water: water ?? null,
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

async function gravarAgua(tx: ReturnType<typeof abrirTx>, day: string, w: EstadoAgua) {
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

export async function registrarExport(db: Banco, iso: string): Promise<void> {
  await db.put('meta', { key: 'ultimo_export', value: iso })
}

/** Substitui tudo pelo conteúdo do backup, numa só transação (já validado). Sem `config` (backup v1), mantém a atual. */
export async function importarTabelas(db: Banco, t: TabelasApp, config?: Personalizacao | null): Promise<void> {
  const tx = abrirTx(db)
  if (config) await tx.objectStore('meta').put({ key: 'configuracao', value: JSON.stringify(config) })
  for (const nome of TABELAS) {
    await tx.objectStore(nome).clear()
    for (const r of t[nome]) await tx.objectStore(nome).put(r as never)
  }
  await tx.done
}

export const tabelasDe = (d: Dados): TabelasApp => ({
  checkins: d.checkins, goals: d.goals, weights: d.weights, expenses: d.expenses,
  water_logs: d.water_logs, xp_events: d.xp_events, rest_days: d.rest_days,
})
