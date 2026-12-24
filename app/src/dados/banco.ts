import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb'
import { eventosXpDoDia } from '../dominio/xp'
import { aguaDoTotal, aguaVazia, totalAgua, type EstadoAgua } from '../dominio/agua'
import { CONFIG } from '../dominio/config'
import { lerPeso } from '../dominio/peso'
import { validarChave } from '../dominio/falar'
import { ehDiaValido } from '../dominio/datas'
import { carimboDoDia, idSync, ID_CONFIG, proximoCarimbo, TABELA_CONFIG, TABELAS_SYNC, type Pendente, type TabelaSync } from '../dominio/sync'
import {
  carimbarExtras, comExtrasDe, comVinculo, descricaoDoRecebi, efeitoNaMeta, ehDoExtrato, ehFixo, entradasDe, fixosDoMes, gastoEditavelNaTela, idDeMeta, ignorarPar, itemDoFixo,
  janelaDoGasto, lerBolso, LIMITES_EXTRAS, MAX_METAS, meDevemDe, mesmaMeta, metasConcluidasNoDia, origemDoArquivo, validarEntrada, validarGasto, validarMeDevem, validarMeta,
  type Bolso, type CamposEntrada, type CamposGasto, type CamposMeDevem, type CamposMeta, type DadosExtrato, type DobroIgnorado, type EfeitoMeta, type EntradaExtra,
  type ErrosEntrada, type ErrosGasto, type ErrosMeDevem, type ErrosMeta, type ItemBolso, type MeDevem, type MetaPoupanca, type OrigemBolso,
} from '../dominio/bolso'
import { juntarIgnorados, type PlanoImportacao } from '../dominio/extrato'
import { personalizacaoPadrao, validarPersonalizacao, type Personalizacao } from '../dominio/personalizacao'
import type { ResultadoArea } from '../dominio/areas'
import { lerResumoSync, META_SYNC, type ResumoSync } from './sync-estado'
import {
  comOcorrenciaAlterada, comOcorrenciaApagada, editarEvento, novoEvento, type CamposEvento,
} from '../dominio/agenda'
import type {
  AgendaEvent, AreaId, Checkin, DayGoal, ExcecaoAlterada, Expense, FixedRemoval, RestDay, SavingsDeposit, TabelasApp, WaterLog, WeightEntry, WorkoutStatus, XpEvent,
} from '../dominio/tipos'
import { MAX_METAS_DIA } from '../dominio/tipos'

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
  events: { key: string; value: AgendaEvent }
  // o que falta enviar na sincronização (uma linha por registro alterado ou apagado); não entra em backup nem em `Dados`
  sync_pendentes: { key: [string, string]; value: Pendente }
}
export type Banco = IDBPDatabase<Esquema>
const TABELAS = ['checkins', 'goals', 'weights', 'expenses', 'water_logs', 'xp_events', 'rest_days', 'savings_deposits', 'fixed_removals', 'events'] as const
const TODAS = [...TABELAS, 'meta', 'sync_pendentes'] as const

/**
 * Versão do IndexedDB, independente da versão do arquivo de backup (CONFIG.schemaVersion).
 * Nunca pode ser menor que a já instalada nos aparelhos (3), senão o navegador recusa abrir (VersionError).
 * Cada degrau cria só o que falta, para quem vem de qualquer versão anterior (RN58).
 * A versão 4 não tem volta: depois dela o código antigo não abre mais o banco do aparelho. A 5 também não.
 */
export const VERSAO_BANCO = 5

type TxMigracao = IDBPTransaction<Esquema, ArrayLike<StoreNames<Esquema>>, 'versionchange'>

/** Data de alteração de um registro gravado antes da versão 4. Nunca lança: valor ilegível cai na hora da migração. */
function carimboLegado(tabela: TabelaSync, r: Record<string, unknown>, agoraIso: string): string {
  if (typeof r.updated_at === 'string' && !Number.isNaN(Date.parse(r.updated_at))) return r.updated_at
  const data = (x: unknown) => (typeof x === 'string' && !Number.isNaN(Date.parse(x)) ? new Date(x).toISOString() : null)
  if (tabela === 'weights') return data(r.measured_at) ?? agoraIso
  if (tabela === 'savings_deposits') return data(r.created_at) ?? agoraIso
  if (tabela === 'fixed_removals') return data(r.removed_at) ?? agoraIso
  // gastos, água e folgas não tinham data: meio-dia do dia do registro, igual em qualquer aparelho e acima do
  // carimbo de fixo automático (meia-noite), para um fixo ajustado antes da migração não ser sobrescrito depois
  if (tabela === 'expenses' || tabela === 'water_logs' || tabela === 'rest_days') return ehDiaValido(r.day) ? carimboDoDia(r.day, '12') : agoraIso
  return agoraIso
}

/**
 * Degrau da versão 4: carimba (`updated_at`) quem ainda não tem e marca todo registro existente como pendente de envio.
 * Não muda nem apaga nenhum outro campo. Roda dentro da transação de troca de versão, que é atômica: se for
 * interrompida, o banco continua na versão anterior, intacto, e a próxima abertura refaz tudo. Repetir dá o mesmo resultado.
 */
export async function migrarParaV4(tx: TxMigracao, agoraIso: string): Promise<void> {
  const pendentes = tx.objectStore('sync_pendentes')
  // só as stores que existiam na versão 4: `events` nasce vazia no degrau seguinte
  for (const tabela of TABELAS_SYNC) {
    if (tabela === 'events') continue
    const store = tx.objectStore(tabela)
    for (const r of await store.getAll()) {
      const reg = r as unknown as Record<string, unknown>
      const carimbo = carimboLegado(tabela, reg, agoraIso)
      if (reg.updated_at !== carimbo) await store.put({ ...r, updated_at: carimbo } as never)
      await pendentes.put({ tabela, id: idSync(tabela, reg), alterado_em: carimbo, excluido: false })
    }
  }
  if (await tx.objectStore('meta').get(ID_CONFIG)) {
    await pendentes.put({ tabela: TABELA_CONFIG, id: ID_CONFIG, alterado_em: agoraIso, excluido: false })
  }
}

export function abrirBanco(nome = 'missao-diaria'): Promise<Banco> {
  return openDB<Esquema>(nome, VERSAO_BANCO, {
    upgrade(db, antiga, _nova, tx) {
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
      // v3 -> v4: formato da sincronização (pendências e `updated_at` em todo registro sincronizado)
      if (antiga < 4) {
        db.createObjectStore('sync_pendentes', { keyPath: ['tabela', 'id'] })
        // qualquer falha desfaz a troca de versão inteira, para nunca sobrar um banco na versão 4 migrado pela metade
        migrarParaV4(tx, new Date().toISOString()).catch(() => {
          tx.done.catch(() => { /* quem recebe a falha é o openDB, que rejeita a abertura */ })
          try { tx.abort() } catch { /* a transação já tinha sido desfeita */ }
        })
      }
      // v4 -> v5: eventos da agenda. Só cria a store, sem tocar em nenhum outro dado (RN224).
      if (antiga < 5) db.createObjectStore('events', { keyPath: 'id' })
    },
    // outra aba pediu uma versão mais nova do banco: solta a conexão para não travar a atualização dela e recarrega
    blocking(_atual, _pedida, evento) {
      (evento.target as IDBDatabase).close()
      if (typeof location !== 'undefined') location.reload()
    },
  })
}

/** Estado da chave do Falar (RN65). */
export type EstadoChave = 'ativa' | 'nao_testada' | 'recusada'
/** O que as telas sabem do Falar: nunca a chave, só o estado e os 4 últimos caracteres para mostrar mascarada (RN66). */
export interface ResumoFalar {
  estado: EstadoChave | 'sem_chave'
  final: string
  testadaEm: string | null
  avisoAceito: string | null
  /** Data do aceite do aviso do Perguntar neste aparelho, ou nulo (RN271). */
  perguntarAceito: string | null
  /** Data do aceite do aviso que cobre a descrição dos gastos e o mês anterior, exigido só no assunto Bolso, ou nulo (RN325). */
  perguntarBolsoAceito: string | null
  /** Data do aceite do aviso da voz (o áudio vai ao Google para virar texto), exigido antes da primeira gravação, ou nulo. */
  vozAceita: string | null
}

export interface Dados extends TabelasApp {
  ultimoExport: string | null
  config: Personalizacao
  falar: ResumoFalar
  /** Estado da sincronização para as telas (conta, pendências, último ciclo). Nunca a sessão. */
  sync: ResumoSync
}

/** Configuração guardada (JSON em meta); inválida ou ausente volta ao padrão genérico. */
export function lerConfig(json?: string): Personalizacao {
  if (!json) return personalizacaoPadrao()
  try {
    const r = validarPersonalizacao(JSON.parse(json))
    return r.ok ? r.config : personalizacaoPadrao()
  } catch {
    return personalizacaoPadrao()
  }
}

export async function salvarConfig(db: Banco, c: Personalizacao): Promise<void> {
  const tx = abrirTx(db)
  await tx.objectStore('meta').put({ key: ID_CONFIG, value: JSON.stringify(c) })
  await pendenciaDaConfig(tx)
  await tx.done
}

export async function carregarTudo(db: Banco): Promise<Dados> {
  const [checkins, goals, weights, expenses, water_logs, xp_events, rest_days, savings_deposits, fixed_removals, events, ult, cfg, falar, sync] = await Promise.all([
    db.getAll('checkins'), db.getAll('goals'), db.getAll('weights'), db.getAll('expenses'),
    db.getAll('water_logs'), db.getAll('xp_events'), db.getAll('rest_days'), db.getAll('savings_deposits'), db.getAll('fixed_removals'), db.getAll('events'),
    db.get('meta', 'ultimo_export'), db.get('meta', 'configuracao'), lerResumoFalar(db), lerResumoSync(db),
  ])
  return {
    checkins, goals, weights, expenses, water_logs, xp_events, rest_days, savings_deposits, fixed_removals,
    // registro gravado antes da marca de principal não tem `featured`: na leitura vale falso, sem migração (RN239)
    events: events.map((e) => (e.featured === true ? e : { ...e, featured: false })),
    ultimoExport: ult?.value ?? null, config: lerConfig(cfg?.value), falar, sync,
  }
}

// ---------- Falar: chave da IA (RN64 a RN68, RN72) ----------
// Mora em registros próprios da store "meta", fora de "configuracao" e das TABELAS, que são o que o backup leva.
// Por isso exportar não a inclui, e restaurar backup ou importar configuração não a apagam.

// O nome do registro vem do provedor anterior e fica como está: trocar criaria um registro novo e deixaria a chave antiga órfã no aparelho.
const META_CHAVE = 'ia_chave_anthropic'
const META_ESTADO = 'ia_estado'
const META_AVISO = 'ia_aviso_aceito'
const META_PERGUNTAR = 'ia_perguntar_aceito'
// versionado: o Adendo 3 manda também entradas extras e quem te deve, e o aceite é pedido de novo uma vez (RN394)
const META_PERGUNTAR_BOLSO = 'ia_perguntar_bolso_aceito_v2'
// versionado: um texto novo do aviso da voz troca a chave, e o aceite antigo deixa de valer
const META_VOZ = 'ia_voz_aceito_v1'
const ESTADOS_CHAVE: readonly string[] = ['ativa', 'nao_testada', 'recusada']

/** A chave é lida sob demanda, só na hora da chamada; não entra em `Dados` nem em estado de tela. */
export async function lerChaveIa(db: Banco): Promise<string | null> {
  return (await db.get('meta', META_CHAVE))?.value ?? null
}

async function lerResumoFalar(db: Banco): Promise<ResumoFalar> {
  const [chave, estado, aviso, perguntar, doBolso, voz] = await Promise.all([
    db.get('meta', META_CHAVE), db.get('meta', META_ESTADO), db.get('meta', META_AVISO), db.get('meta', META_PERGUNTAR), db.get('meta', META_PERGUNTAR_BOLSO), db.get('meta', META_VOZ),
  ])
  const avisoAceito = aviso?.value ?? null
  const perguntarAceito = perguntar?.value ?? null
  const perguntarBolsoAceito = doBolso?.value ?? null
  const vozAceita = voz?.value ?? null
  if (!chave?.value) return { estado: 'sem_chave', final: '', testadaEm: null, avisoAceito, perguntarAceito, perguntarBolsoAceito, vozAceita }
  let lido: { estado?: unknown; testada_em?: unknown } = {}
  try {
    lido = JSON.parse(estado?.value ?? '{}')
  } catch { /* estado ilegível vale como não testada */ }
  // chave guardada que não passa no formato atual (a do provedor anterior, por exemplo) vale como recusada, sem chamada
  if (!validarChave(chave.value).ok) lido = { estado: 'recusada' }
  return {
    estado: ESTADOS_CHAVE.includes(lido.estado as string) ? (lido.estado as EstadoChave) : 'nao_testada',
    final: chave.value.slice(-4), testadaEm: typeof lido.testada_em === 'string' ? lido.testada_em : null, avisoAceito, perguntarAceito, perguntarBolsoAceito, vozAceita,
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

/** Apaga a chave, o estado dela e os aceites do Perguntar e da voz (com chave nova, o aviso completo volta, RN271 e RN325); o aceite do Falar e todos os registros ficam (RN67). */
export async function apagarChaveIa(db: Banco): Promise<void> {
  const tx = db.transaction('meta', 'readwrite')
  await tx.store.delete(META_CHAVE)
  await tx.store.delete(META_ESTADO)
  await tx.store.delete(META_PERGUNTAR)
  await tx.store.delete(META_PERGUNTAR_BOLSO)
  await tx.store.delete(META_VOZ)
  await tx.done
}

/** Aceite do aviso "O que vai para a IA" do Perguntar (RN271): só neste aparelho, fora de `configuracao`, das tabelas, do backup e da sincronização. */
export async function aceitarPerguntar(db: Banco): Promise<void> {
  // o aviso completo já fala da descrição dos gastos e do mês anterior: quem o aceita não vê "O que mudou no Perguntar" (RN325)
  const tx = db.transaction('meta', 'readwrite')
  await tx.store.put({ key: META_PERGUNTAR, value: agora() })
  await tx.store.put({ key: META_PERGUNTAR_BOLSO, value: agora() })
  await tx.done
}

/**
 * Aceite de "O que mudou no Perguntar" (RN325), para quem tinha aceitado o aviso antigo: sem ele, nenhuma chamada sai no assunto Bolso.
 * Só neste aparelho, com a data, fora do backup e da sincronização, e apagado junto com a chave.
 */
export async function aceitarPerguntarBolso(db: Banco): Promise<void> {
  await db.put('meta', { key: META_PERGUNTAR_BOLSO, value: agora() })
}

/** Aceite do aviso da voz, antes da primeira gravação no Perguntar ou no Falar: só neste aparelho, fora do backup e da sincronização. */
export async function aceitarVoz(db: Banco): Promise<void> {
  await db.put('meta', { key: META_VOZ, value: agora() })
}

const agora = () => new Date().toISOString()
// `abrirTx`, `gravar`, `estadoSync`, `recalcularXp` e `gerarFixosTx` são exportados só para `banco-sync.ts`, que aplica o que chega do servidor.
export const abrirTx = (db: Banco) => db.transaction([...TODAS], 'readwrite')
export type Tx = ReturnType<typeof abrirTx>
export const configDaTx = async (tx: Tx) => lerConfig((await tx.objectStore('meta').get('configuracao'))?.value)

// ---------- formato da sincronização: carimbo e pendência em toda gravação ----------
// Toda gravação e exclusão nas stores sincronizadas passa por `gravar` e `apagar`, na mesma transação do dado.
// Estado do aparelho em `meta` (chaves `sync_*`): fora de `Dados`, do backup e de `importarTabelas`.

const META_RELOGIO = META_SYNC.relogio // último carimbo emitido ou visto
const META_DESVIO = META_SYNC.desvio // diferença medida contra a hora do servidor, em ms
const META_USUARIO = META_SYNC.usuario // conta a que o aparelho está vinculado; vazio enquanto não houver sincronização

interface EstadoSyncTx { carimbo: string; vinculado: boolean }
const estadoDasTx = new WeakMap<Tx, Promise<EstadoSyncTx>>()

/** Um carimbo do relógio híbrido por transação (uma ação do usuário), já guardado como o último emitido. */
export function estadoSync(tx: Tx): Promise<EstadoSyncTx> {
  let estado = estadoDasTx.get(tx)
  if (!estado) {
    estado = (async () => {
      const meta = tx.objectStore('meta')
      const [relogio, desvio, usuario] = await Promise.all([meta.get(META_RELOGIO), meta.get(META_DESVIO), meta.get(META_USUARIO)])
      const carimbo = proximoCarimbo(Date.now(), Number(desvio?.value ?? 0), relogio?.value ?? null)
      await meta.put({ key: META_RELOGIO, value: carimbo })
      return { carimbo, vinculado: Boolean(usuario?.value) }
    })()
    estadoDasTx.set(tx, estado)
  }
  return estado
}

/** Grava o registro com `updated_at` e anota a pendência. `carimboFixo` é só para geração automática (fixos do mês). */
export async function gravar<T extends TabelaSync>(tx: Tx, tabela: T, registro: Omit<Esquema[T]['value'], 'updated_at'>, carimboFixo?: string): Promise<void> {
  const updated_at = carimboFixo ?? (await estadoSync(tx)).carimbo
  await tx.objectStore(tabela).put({ ...registro, updated_at } as never)
  await tx.objectStore('sync_pendentes').put({ tabela, id: idSync(tabela, registro as Record<string, unknown>), alterado_em: updated_at, excluido: false })
}

/**
 * Apaga o registro. Com o aparelho vinculado a uma conta, a pendência vira lápide (`excluido`), para a exclusão viajar.
 * Sem vínculo, só some a pendência: assim a primeira sincronização nunca apaga nada em outro aparelho.
 * A lápide mora só em `sync_pendentes`, então nenhuma leitura das telas ou dos cálculos a enxerga.
 */
async function apagar(tx: Tx, tabela: TabelaSync, chave: string | [string, string]): Promise<void> {
  const store = tx.objectStore(tabela)
  if (!(await store.get(chave as never))) return
  await store.delete(chave as never)
  const id = typeof chave === 'string' ? chave : chave.join(':')
  const { carimbo, vinculado } = await estadoSync(tx)
  if (vinculado) await tx.objectStore('sync_pendentes').put({ tabela, id, alterado_em: carimbo, excluido: true })
  else await tx.objectStore('sync_pendentes').delete([tabela, id])
}

export async function pendenciaDaConfig(tx: Tx) {
  await tx.objectStore('sync_pendentes').put({ tabela: TABELA_CONFIG, id: ID_CONFIG, alterado_em: (await estadoSync(tx)).carimbo, excluido: false })
}

/** Grava a configuração; sem "bolso" (arquivo v1, v2 sem bolso ou backup antigo), mantém o bolso já salvo (RN30). */
async function gravarConfig(tx: Tx, c: Personalizacao) {
  const bolso = c.bolso ?? (await configDaTx(tx)).bolso
  await tx.objectStore('meta').put({ key: 'configuracao', value: JSON.stringify({ ...c, bolso }) })
  await pendenciaDaConfig(tx)
  return bolso
}

/**
 * Recalcula os eventos de XP de um dia a partir do estado gravado (idempotente, RN28).
 * XP é derivado e não sincroniza: `xp_events` e `xp_granted` são gravados direto, sem carimbo novo nem pendência.
 */
export async function recalcularXp(tx: Tx, day: string) {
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

const novoCheckin = (day: string, kind: Checkin['kind'], antigo?: Checkin): Omit<Checkin, 'updated_at'> => ({
  id: `${day}:${kind}`, day, kind,
  sleep_hours: null, sleep_quality: null, energy: null, workout_status: null, diet_score: null,
  created_at: antigo?.created_at ?? agora(),
})

export interface EntradaManha {
  day: string
  pesoKg: number | null
  sleepHours: number | null
  energy: number | null
  goals: { title: string; area_slug: AreaId }[] // posições 1 a 6, na ordem das linhas; título vazio remove a meta (RN331)
}

/** Reenvio atualiza o mesmo registro (RN1). Salvar parcial é permitido (RN2). */
export async function salvarManha(db: Banco, e: EntradaManha): Promise<void> {
  const tx = abrirTx(db)
  const antigo = await tx.objectStore('checkins').get(`${e.day}:morning`)
  await gravar(tx, 'checkins', { ...novoCheckin(e.day, 'morning', antigo), sleep_hours: e.sleepHours, energy: e.energy })
  if (e.pesoKg !== null) {
    await gravar(tx, 'weights', {
      id: `${e.day}:manual`, day: e.day, weight_kg: e.pesoKg, source: 'manual', measured_at: agora(),
    })
  }
  // a posição é a vaga da linha: limpar a do meio não renumera as outras, e o `id`, o `done` e o XP delas ficam (RN331)
  for (let i = 0; i < MAX_METAS_DIA; i++) {
    const pos = (i + 1) as DayGoal['position']
    const id = `${e.day}:${pos}`
    const g = e.goals[i]
    const titulo = g?.title.trim() ?? ''
    if (!titulo) {
      await apagar(tx, 'goals', id)
      continue
    }
    const atual = await tx.objectStore('goals').get(id)
    await gravar(tx, 'goals', {
      id, day: e.day, position: pos, title: titulo, area_slug: g.area_slug,
      done: atual && atual.title === titulo ? atual.done : false,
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
  await gravar(tx, 'checkins', { ...novoCheckin(e.day, 'night', antigo), workout_status: e.workout, diet_score: e.diet })
  for (const g of await tx.objectStore('goals').index('por_dia').getAll(e.day)) {
    if (g.id in e.goalsDone && e.goalsDone[g.id] !== g.done) await gravar(tx, 'goals', { ...g, done: e.goalsDone[g.id] })
  }
  await gravarAgua(tx, e.day, e.water)
  // reenvio substitui os gastos do check-in (idempotente)
  const checkinId = `${e.day}:night`
  for (const x of await tx.objectStore('expenses').index('por_dia').getAll(e.day)) {
    if (x.checkin_id === checkinId) await apagar(tx, 'expenses', x.id)
  }
  for (const x of e.expenses) {
    await gravar(tx, 'expenses', {
      id: crypto.randomUUID(), day: e.day, category: x.category, amount_cents: x.amount_cents, note: null, checkin_id: checkinId,
    })
  }
  await recalcularXp(tx, e.day)
  await tx.done
}

async function gravarAgua(tx: Tx, day: string, w: EstadoAgua) {
  const atual = await tx.objectStore('water_logs').get(day)
  await gravar(tx, 'water_logs', {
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
    await gravar(tx, 'goals', { ...g, done: !g.done })
    await recalcularXp(tx, g.day)
  }
  await tx.done
}

// ---------- água, meta do dia e peso pela conversa (contrato "Perguntar no Hoje com ajustes", seção 2.2) ----------
// Mesmo modelo de `lancarGasto` e `desfazerGasto`: relê na transação, confere o carimbo esperado, grava, relê o "depois", recalcula
// o XP e devolve tudo para o Desfazer. A tela continua com `salvarAgua` e `alternarMeta`.

/**
 * `mudou`: o carimbo não é o esperado, ou o registro apareceu ou sumiu (traz o atual). `invalido`: acréscimo fora da regra, total acima
 * de 6.000 ml ou peso fora de 30 a 300 kg. Em `ok`, `antes` e `depois` servem ao desfazer.
 */
export type ResultadoHoje<T> =
  | { estado: 'ok'; antes: T | null; depois: T }
  | { estado: 'mudou'; atual: T | null }
  | { estado: 'invalido' }

/** Soma `acrescimoMl` ao total gravado do dia, sem nunca substituir. `esperado`: `updated_at` do registro na cópia, ou null se não havia. */
export async function somarAgua(db: Banco, day: string, acrescimoMl: number, esperado: string | null): Promise<ResultadoHoje<WaterLog>> {
  if (!Number.isInteger(acrescimoMl) || acrescimoMl <= 0) return { estado: 'invalido' }
  const tx = abrirTx(db)
  const atual = (await tx.objectStore('water_logs').get(day)) ?? null
  if ((atual?.updated_at ?? null) !== esperado) {
    await tx.done
    return { estado: 'mudou', atual }
  }
  const antes = totalAgua(atual ?? aguaVazia())
  const novo = aguaDoTotal(antes + acrescimoMl)
  // o arredondamento a 250 ml não pode zerar o acréscimo nem passar do máximo do dia
  if (totalAgua(novo) <= antes || totalAgua(novo) > CONFIG.waterMaxMl) {
    await tx.done
    return { estado: 'invalido' }
  }
  await gravarAgua(tx, day, novo)
  await recalcularXp(tx, day)
  const depois = (await tx.objectStore('water_logs').get(day)) as WaterLog
  await tx.done
  return { estado: 'ok', antes: atual, depois }
}

/**
 * Devolve a água a `antes`, só se o registro ainda é o `depois`. Sem registro antes, grava o dia vazio em vez de apagar: a tela trata
 * ausência e zero do mesmo jeito, e o registro volta a ser usado no mesmo dia. Recalcula o XP.
 */
export async function desfazerAgua(db: Banco, antes: WaterLog | null, depois: WaterLog): Promise<boolean> {
  const tx = abrirTx(db)
  const atual = await tx.objectStore('water_logs').get(depois.day)
  const intacto = atual?.updated_at === depois.updated_at
  if (intacto) {
    await gravarAgua(tx, depois.day, antes ?? aguaVazia())
    await recalcularXp(tx, depois.day)
  }
  await tx.done
  return intacto
}

/** Define `done` da meta, sem alternar e sem mexer em título, área ou posição. Carimbo diferente, meta sumida ou já no estado pedido: `mudou`. */
export async function definirMetaDoDia(db: Banco, id: string, done: boolean, esperado: string): Promise<ResultadoHoje<DayGoal>> {
  const tx = abrirTx(db)
  const atual = (await tx.objectStore('goals').get(id)) ?? null
  if (!atual || atual.updated_at !== esperado || atual.done === done) {
    await tx.done
    return { estado: 'mudou', atual }
  }
  await gravar(tx, 'goals', { ...atual, done })
  await recalcularXp(tx, atual.day)
  const depois = (await tx.objectStore('goals').get(id)) as DayGoal
  await tx.done
  return { estado: 'ok', antes: atual, depois }
}

/** Devolve o `done` de `antes`, só se a meta ainda é o `depois`. Recalcula o XP. */
export async function desfazerMetaDoDia(db: Banco, antes: DayGoal, depois: DayGoal): Promise<boolean> {
  const tx = abrirTx(db)
  const atual = await tx.objectStore('goals').get(depois.id)
  const intacto = atual?.updated_at === depois.updated_at
  if (atual && intacto) {
    await gravar(tx, 'goals', { ...atual, done: antes.done })
    await recalcularXp(tx, atual.day)
  }
  await tx.done
  return intacto
}

/**
 * Grava o peso manual do dia (`${day}:manual`) sem tocar no check-in. `esperado`: carimbo do registro manual do dia, ou null se não havia;
 * `esperadoAtalhos`: carimbo do peso de Atalhos do dia (`${day}:shortcuts`), ou null. Qualquer um diferente na transação: `mudou`.
 * Valida de novo com `lerPeso`; a confirmação de peso fora da faixa de 3 kg fica na tela, como no check-in.
 */
export async function registrarPeso(db: Banco, day: string, kg: number, esperado: string | null, esperadoAtalhos: string | null): Promise<ResultadoHoje<WeightEntry>> {
  const lido = lerPeso(String(kg))
  if (!lido.ok) return { estado: 'invalido' }
  const id = `${day}:manual`
  const tx = abrirTx(db)
  const atual = (await tx.objectStore('weights').get(id)) ?? null
  const atalhos = (await tx.objectStore('weights').get(`${day}:shortcuts`)) ?? null
  if ((atual?.updated_at ?? null) !== esperado || (atalhos?.updated_at ?? null) !== esperadoAtalhos) {
    await tx.done
    return { estado: 'mudou', atual }
  }
  await gravar(tx, 'weights', { id, day, weight_kg: lido.kg, source: 'manual', measured_at: agora() })
  await recalcularXp(tx, day)
  const depois = (await tx.objectStore('weights').get(id)) as WeightEntry
  await tx.done
  return { estado: 'ok', antes: atual, depois }
}

/** Regrava o manual de `antes`, ou apaga o manual do dia quando `antes` é null (volta a valer o de Atalhos, se houver). Recalcula o XP. */
export async function desfazerPeso(db: Banco, antes: WeightEntry | null, depois: WeightEntry): Promise<boolean> {
  const tx = abrirTx(db)
  const atual = await tx.objectStore('weights').get(depois.id)
  const intacto = atual?.updated_at === depois.updated_at
  if (intacto) {
    if (antes) await gravar(tx, 'weights', antes)
    else await apagar(tx, 'weights', depois.id)
    await recalcularXp(tx, depois.day)
  }
  await tx.done
  return intacto
}

export async function alternarFolga(db: Banco, day: string): Promise<void> {
  const tx = abrirTx(db)
  if (await tx.objectStore('rest_days').get(day)) await apagar(tx, 'rest_days', day)
  else await gravar(tx, 'rest_days', { day })
  await tx.done
}

// ---------- gastos lançados pelo Bolso, sem check-in (RN100 a RN103) ----------

export interface EntradaGasto { category: string; amount_cents: number; note: string | null }

/** Grava todos de uma vez (tudo ou nada), com `checkin_id` nulo. Não cria check-in, não gera XP e não passa pelo `salvarNoite`. */
export async function registrarGastos(db: Banco, day: string, lista: EntradaGasto[]): Promise<void> {
  const tx = abrirTx(db)
  for (const g of lista) {
    await gravar(tx, 'expenses', { id: crypto.randomUUID(), day, category: g.category, amount_cents: g.amount_cents, note: g.note, checkin_id: null })
  }
  await tx.done
}

/** Remove um gasto lançado pelo Bolso. Fixo automático e gasto de check-in não saem por aqui. */
export async function removerGastoAvulso(db: Banco, id: string): Promise<void> {
  const tx = abrirTx(db)
  const e = await tx.objectStore('expenses').get(id)
  if (e && e.checkin_id === null && !ehFixo(e)) await apagar(tx, 'expenses', id)
  await tx.done
}

// ---------- editar e apagar gasto na tela (Adendo 1, RN290 a RN296) ----------
// As mesmas funções servem à tela e à conversa com a IA: cada uma valida, relê o registro e grava numa transação só.
// Nenhuma chama `recalcularXp`: gasto não gera XP (RN295).

/**
 * `mudou`: o registro não é mais o que a folha abriu (traz o atual). `sumiu`: não existe mais.
 * `fora`: é fixo ou saiu da janela editável. `invalido`: os erros por campo. Em `ok`, `antes` e `depois` servem ao desfazer.
 */
export type ResultadoAcaoGasto =
  | { estado: 'ok'; antes: Expense | null; depois: Expense | null }
  | { estado: 'mudou'; atual: Expense }
  | { estado: 'sumiu' }
  | { estado: 'fora' }
  | { estado: 'invalido'; erros: ErrosGasto }

/** Lança um gasto pelo Bolso (sem check-in), com as validações da RN291, inclusive o dia dentro da janela. */
export async function lancarGasto(db: Banco, campos: CamposGasto, hoje: string): Promise<ResultadoAcaoGasto> {
  const v = validarGasto(campos, hoje)
  if (!v.ok) return { estado: 'invalido', erros: v.erros }
  const tx = abrirTx(db)
  const id = crypto.randomUUID()
  await gravar(tx, 'expenses', { id, ...v.gasto, checkin_id: null })
  const depois = (await tx.objectStore('expenses').get(id)) ?? null
  await tx.done
  return { estado: 'ok', antes: null, depois }
}

/** Relê o gasto na transação e confere se ainda é o que a folha abriu e se continua editável (RN290, RN296). */
async function gastoParaAlterar(tx: Tx, original: Expense, hoje: string): Promise<Expense | Exclude<ResultadoAcaoGasto, { estado: 'ok' }>> {
  const atual = await tx.objectStore('expenses').get(original.id)
  if (!atual) return { estado: 'sumiu' }
  if (atual.updated_at !== original.updated_at) return { estado: 'mudou', atual }
  if (!gastoEditavelNaTela(atual, hoje)) return { estado: 'fora' }
  return atual
}

/**
 * Regrava o mesmo registro com valor, categoria, descrição e dia novos (RN292). Gasto de check-in editado perde o
 * vínculo (`checkin_id` nulo), para o próximo salvar do check-in não desfazer a edição. Sem mudança, nada é gravado.
 */
export async function editarGasto(db: Banco, original: Expense, campos: CamposGasto, hoje: string): Promise<ResultadoAcaoGasto> {
  const tx = abrirTx(db)
  const atual = await gastoParaAlterar(tx, original, hoje)
  if ('estado' in atual) {
    await tx.done
    return atual
  }
  const v = validarGasto(campos, hoje, atual.category, janelaDoGasto(atual, hoje))
  if (!v.ok) {
    await tx.done
    return { estado: 'invalido', erros: v.erros }
  }
  const g = v.gasto
  let depois: Expense | null = atual
  if (g.amount_cents !== atual.amount_cents || g.category !== atual.category || g.note !== atual.note || g.day !== atual.day) {
    await gravar(tx, 'expenses', { ...atual, ...g, checkin_id: null })
    depois = (await tx.objectStore('expenses').get(atual.id)) ?? null
  }
  await tx.done
  return { estado: 'ok', antes: atual, depois }
}

/** Apaga o gasto variável, do Bolso ou de check-in, sem mexer no check-in (RN293). Vinculado, a exclusão viaja como lápide. */
export async function apagarGasto(db: Banco, original: Expense, hoje: string): Promise<ResultadoAcaoGasto> {
  const tx = abrirTx(db)
  const atual = await gastoParaAlterar(tx, original, hoje)
  if ('estado' in atual) {
    await tx.done
    return atual
  }
  await apagar(tx, 'expenses', atual.id)
  // RN376: gasto do extrato apagado não volta ao reimportar
  if (ehDoExtrato(atual)) await mudarIgnorados(tx, [atual.id], [])
  await tx.done
  return { estado: 'ok', antes: atual, depois: null }
}

/**
 * "Desfazer" de lançar, editar ou apagar (RN294): devolve o registro a `antes` (inclusive o `checkin_id`), com carimbo novo.
 * Devolve falso, sem gravar, se o registro já não é o `depois` da ação (mudou ou voltou por outro aparelho).
 */
export async function desfazerGasto(db: Banco, antes: Expense | null, depois: Expense | null): Promise<boolean> {
  const id = antes?.id ?? depois?.id
  if (!id) return false
  const tx = abrirTx(db)
  const atual = (await tx.objectStore('expenses').get(id)) ?? null
  const intacto = depois ? atual?.updated_at === depois.updated_at : atual === null
  if (intacto) {
    if (antes) await gravar(tx, 'expenses', antes)
    else await apagar(tx, 'expenses', id)
    if (antes && !depois && ehDoExtrato(antes)) await mudarIgnorados(tx, [], [antes.id])
  }
  await tx.done
  return intacto
}

export async function registrarExport(db: Banco, iso: string): Promise<void> {
  await db.put('meta', { key: 'ultimo_export', value: iso })
}

/**
 * Substitui pelo conteúdo do backup, numa só transação (já validado). Só limpa as tabelas que o backup traz:
 * backups v1 e v2 não apagam aportes nem marcas de fixo removido (RN57). Sem `config` (backup v1), mantém a atual.
 * Com `hoje`, recalcula o XP dos dias com aportes e lança os fixos do mês, na mesma operação.
 * Restaurar é uma ação de agora: todo registro que entra ganha carimbo novo e pendência (o `updated_at` do arquivo,
 * quando existe, não é usado), e o que sai passa por `apagar`, que deixa lápide se o aparelho estiver vinculado.
 * `naMesmaTx` roda no fim, dentro da mesma transação: é como a restauração com conta acerta a fila e a época junto com os dados.
 */
export async function importarTabelas(db: Banco, t: Partial<TabelasApp>, config?: Personalizacao | null, hoje?: string, naMesmaTx?: (tx: Tx) => Promise<void>): Promise<void> {
  const tx = abrirTx(db)
  if (config) await gravarConfig(tx, config)
  // depois de restaurar, desfazer a última importação voltaria listas de antes da restauração
  await tx.objectStore('meta').delete(META_ULTIMA_IMPORTACAO)
  for (const nome of TABELAS) {
    const lista = t[nome]
    if (!lista) continue
    if (nome === 'xp_events') {
      await tx.objectStore(nome).clear()
      for (const r of lista) await tx.objectStore(nome).put(r as never)
      continue
    }
    const chegam = new Set((lista as object[]).map((r) => idSync(nome, r)))
    for (const antigo of (await tx.objectStore(nome).getAll()) as object[]) {
      const id = idSync(nome, antigo)
      if (!chegam.has(id)) await apagar(tx, nome, nome === 'fixed_removals' ? [(antigo as FixedRemoval).mes, (antigo as FixedRemoval).item_id] : id)
    }
    // evento de backup sem data de criação legível ganha a de agora
    for (const r of lista) await gravar(tx, nome, (nome === 'events' && !(r as AgendaEvent).created_at ? { ...r, created_at: agora() } : r) as never)
  }
  if (hoje) {
    const dias = new Set((await tx.objectStore('savings_deposits').getAll()).map((a) => a.registered_day))
    for (const d of dias) await recalcularXp(tx, d)
    await gerarFixosTx(tx, (await configDaTx(tx)).bolso, hoje)
  }
  if (naMesmaTx) await naMesmaTx(tx)
  await tx.done
}

export const tabelasDe = (d: Dados): TabelasApp => ({
  checkins: d.checkins, goals: d.goals, weights: d.weights, expenses: d.expenses,
  water_logs: d.water_logs, xp_events: d.xp_events, rest_days: d.rest_days,
  savings_deposits: d.savings_deposits, fixed_removals: d.fixed_removals, events: d.events,
})

/**
 * Importa o arquivo de configuração e já lança os fixos devidos do mês (fluxo F1). Com orçamento no aparelho, as metas dele ficam (RN306).
 * Com `arquivo` e orçamento no arquivo, grava em `bolso.origem` o nome do arquivo e o momento da importação (RN363);
 * arquivo sem orçamento mantém o bolso atual, com a origem dele.
 */
export async function importarConfiguracao(db: Banco, c: Personalizacao, hoje: string, arquivo?: string): Promise<void> {
  const tx = abrirTx(db)
  // RN306: depois da primeira importação as metas são do aparelho (editadas no Bolso); o arquivo troca só renda e itens
  const guardada = await configDaTx(tx)
  const atual = guardada.bolso
  // RN349: com áreas próprias no aparelho, elas ficam e as do arquivo são ignoradas (mesma lógica das metas)
  const comAreas = guardada.areas_proprias.length ? { ...c, areas_proprias: guardada.areas_proprias } : c
  const doArquivo = comAreas.bolso && arquivo !== undefined ? { ...comAreas.bolso, origem: origemDoArquivo(arquivo, agora()) } : comAreas.bolso
  // RN393: entradas extras, me devem e dados de extrato são do aparelho; os do arquivo são ignorados
  const novo = doArquivo ? comExtrasDe(doArquivo, atual) : doArquivo
  const bolso = await gravarConfig(tx, novo && atual ? { ...comAreas, bolso: { ...novo, metas: atual.metas } } : { ...comAreas, bolso: novo })
  await gerarFixosTx(tx, bolso, hoje)
  await tx.done
}

// ---------- criar e editar o orçamento na tela (avaliação heurística, H7.1) ----------
// O orçamento inteiro mora em `bolso`, dentro da configuração: salvar troca só renda e itens (e soma as metas novas da tela),
// e metas, entradas extras, me devem, extrato e apagados ficam como estão.

/** Renda e itens como a tela os abriu, para conferir se mudaram em outro aparelho. */
const planoDo = (b: Bolso | null | undefined) => (b ? JSON.stringify([b.renda_mensal_cents, b.itens]) : null)

/** O bastante para o "Desfazer": renda, itens e origem de antes (nulo quando não havia orçamento), o que foi gravado, as metas e os fixos criados. */
export interface DesfazerOrcamento {
  antes: { renda_mensal_cents: number; itens: ItemBolso[]; origem: OrigemBolso | null } | null
  depois: string
  metas: string[]
  fixos: string[]
}
/** `mudou`: renda ou itens mudaram desde que a tela abriu (traz o orçamento atual). `invalido`: a mensagem do primeiro erro. */
export type ResultadoOrcamento =
  | { estado: 'ok'; bolso: Bolso; fixos: number; desfazer: DesfazerOrcamento }
  | { estado: 'mudou'; atual: Bolso | null }
  | { estado: 'invalido'; erro: string }

/**
 * Cria ou edita o orçamento pela tela. Relê a configuração na transação e, se renda ou itens não são mais os do `original`,
 * devolve `mudou` sem gravar. Troca renda e itens, põe as `metasNovas` no fim da lista, zera a origem (não veio de arquivo),
 * valida tudo como no arquivo, grava com a pendência de sincronização e lança os fixos devidos do mês.
 */
export function salvarOrcamento(db: Banco, renda: number, itens: ItemBolso[], original: Bolso | null, hoje: string, metasNovas: CamposMeta[] = []): Promise<ResultadoOrcamento> {
  return naTx(db, async (tx) => {
    const c = await configDaTx(tx)
    const atual = c.bolso
    if (planoDo(atual) !== planoDo(original)) return { estado: 'mudou', atual }
    const metas = [...(atual?.metas ?? [])]
    const usados = new Set([...metas.map((m) => m.id), ...(await tx.objectStore('savings_deposits').getAll()).map((a) => a.meta_id)])
    for (const campos of metasNovas) {
      if (metas.length >= MAX_METAS) return { estado: 'invalido', erro: `Você já tem ${MAX_METAS} metas. Tire uma meta nova para salvar.` }
      const v = validarMeta(campos, metas)
      if (!v.ok) return { estado: 'invalido', erro: `Meta ${campos.nome.trim() || 'sem nome'}: ${Object.values(v.erros)[0]}` }
      let id = idDeMeta(v.meta.nome, crypto.randomUUID())
      while (usados.has(id)) id = idDeMeta(v.meta.nome, crypto.randomUUID())
      usados.add(id)
      metas.push({ id, ...v.meta, ativa: true })
    }
    const lido = lerBolso(JSON.parse(JSON.stringify({ ...(atual ?? {}), renda_mensal_cents: renda, itens, metas, origem: null })))
    if (typeof lido === 'string') return { estado: 'invalido', erro: lido }
    await tx.objectStore('meta').put({ key: ID_CONFIG, value: JSON.stringify({ ...c, bolso: lido }) })
    await pendenciaDaConfig(tx)
    const devidos = fixosDoMes(lido, hoje).filter((f) => f.devido).map((f) => f.id)
    const jaHavia = new Set((await Promise.all(devidos.map((id) => tx.objectStore('expenses').get(id)))).flatMap((e) => (e ? [e.id] : [])))
    const fixos = await gerarFixosTx(tx, lido, hoje)
    const criados = (await Promise.all(devidos.filter((id) => !jaHavia.has(id)).map((id) => tx.objectStore('expenses').get(id)))).flatMap((e) => (e ? [e.id] : []))
    const antes = atual ? { renda_mensal_cents: atual.renda_mensal_cents, itens: atual.itens, origem: atual.origem ?? null } : null
    return { estado: 'ok', bolso: lido, fixos, desfazer: { antes, depois: planoDo(lido)!, metas: metasNovas.length ? metas.slice(-metasNovas.length).map((m) => m.id) : [], fixos: criados } }
  })
}

/**
 * Volta renda, itens e origem ao que eram, tira as metas novas e os fixos lançados pelo salvar. Não mexe se renda ou itens
 * mudaram depois, se uma meta nova já tem valor guardado ou se o orçamento criado agora já ganhou outros registros. Devolve se desfez.
 */
export function desfazerOrcamento(db: Banco, d: DesfazerOrcamento): Promise<boolean> {
  return naTx(db, async (tx) => {
    const c = await configDaTx(tx)
    const b = c.bolso
    if (!b || planoDo(b) !== d.depois || !d.metas.every((id) => b.metas.some((m) => m.id === id))) return false
    const aportes = await Promise.all(d.metas.map((id) => tx.objectStore('savings_deposits').index('por_meta').count(id)))
    if (aportes.some((n) => n > 0)) return false
    const metas = b.metas.filter((m) => !d.metas.includes(m.id))
    if (!d.antes && (metas.length || entradasDe(b).length || meDevemDe(b).length)) return false
    const bolso: Bolso | null = d.antes ? { ...b, ...d.antes, metas } : null
    await tx.objectStore('meta').put({ key: ID_CONFIG, value: JSON.stringify({ ...c, bolso }) })
    await pendenciaDaConfig(tx)
    for (const id of d.fixos) await apagar(tx, 'expenses', id)
    return true
  })
}

// ---------- áreas: criar, renomear, cor, apagar e trazer de volta (Adendo 1, RN337 a RN346) ----------

/**
 * Aplica uma ação de área sobre a configuração relida dentro da transação, para nada do resto (renda, itens, metas) se perder (RN349).
 * Grava a configuração inteira com a pendência de sincronização; com erro, nada é gravado.
 */
export async function mudarAreas(db: Banco, acao: (c: Personalizacao) => ResultadoArea<Personalizacao>): Promise<ResultadoArea<Personalizacao>> {
  const tx = abrirTx(db)
  const r = acao(await configDaTx(tx))
  if (r.ok) {
    await tx.objectStore('meta').put({ key: ID_CONFIG, value: JSON.stringify(r.config) })
    await pendenciaDaConfig(tx)
  }
  await tx.done
  return r
}

// ---------- fixos automáticos (RN41 a RN46) ----------

/**
 * Fixo gerado sozinho leva carimbo fixo, a meia-noite do dia de vencimento, e não a hora atual: dois aparelhos geram
 * o mesmo registro, e um ajuste ou remoção feitos à mão (relógio normal) sempre vencem a geração automática.
 */
export async function gerarFixosTx(tx: Tx, bolso: Bolso | null, hoje: string): Promise<number> {
  let criados = 0
  for (const f of fixosDoMes(bolso, hoje)) {
    if (!f.devido) continue
    const [existe, removido] = await Promise.all([
      tx.objectStore('expenses').get(f.id), tx.objectStore('fixed_removals').get([hoje.slice(0, 7), f.item.id]),
    ])
    if (existe || removido) continue
    await gravar(tx, 'expenses', { id: f.id, day: f.dia, category: f.categoria, amount_cents: f.valor, note: f.item.nome, checkin_id: null }, carimboDoDia(f.dia, '00'))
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
  if (e && ehFixo(e)) await gravar(tx, 'expenses', { ...e, amount_cents: cents })
  await tx.done
}

/** "Remover deste mês": apaga o gasto e marca o par mês e item para o fixo não voltar (RN44). */
export async function removerFixo(db: Banco, id: string): Promise<void> {
  if (!id.startsWith('fixo:')) return
  const tx = abrirTx(db)
  await apagar(tx, 'expenses', id)
  await gravar(tx, 'fixed_removals', { mes: id.slice(5, 12), item_id: itemDoFixo(id), removed_at: agora() })
  await tx.done
}

// ---------- metas de poupança (RN50 a RN55) ----------

/** Recalcula o XP de todos os dias de registro da meta: um aporte pode mudar qual deles concluiu a meta. */
async function recalcularDiasDaMeta(tx: Tx, metaId: string, extra: string[]) {
  const dias = new Set([...extra, ...(await tx.objectStore('savings_deposits').index('por_meta').getAll(metaId)).map((a) => a.registered_day)])
  for (const d of dias) await recalcularXp(tx, d)
}

export interface EntradaAporte { meta_id: string; amount_cents: number; day: string; registered_day: string; from_savings?: boolean }

export async function registrarAporte(db: Banco, e: EntradaAporte): Promise<void> {
  const tx = abrirTx(db)
  await gravar(tx, 'savings_deposits', { id: crypto.randomUUID(), ...e, created_at: agora() })
  await recalcularDiasDaMeta(tx, e.meta_id, [e.registered_day])
  await tx.done
}

/** Troca a origem de um valor guardado: "já estava guardado" ou "deste mês". Valor, data e XP não mudam. Falso se ele sumiu. */
export async function mudarOrigemDoAporte(db: Banco, id: string, jaEstavaGuardado: boolean): Promise<boolean> {
  const tx = abrirTx(db)
  const a = await tx.objectStore('savings_deposits').get(id)
  if (a) await gravar(tx, 'savings_deposits', { ...a, from_savings: jaEstavaGuardado })
  await tx.done
  return !!a
}

/** Desfaz o aporte e recalcula progresso e XP dos dias afetados na mesma transação (RN54). */
export async function desfazerAporte(db: Banco, id: string): Promise<void> {
  const tx = abrirTx(db)
  const a = await tx.objectStore('savings_deposits').get(id)
  if (a) {
    await apagar(tx, 'savings_deposits', id)
    await recalcularDiasDaMeta(tx, a.meta_id, [a.registered_day])
  }
  await tx.done
}

// ---------- criar, editar, encerrar e apagar meta na tela (Adendo 1, RN298 a RN307) ----------
// As metas moram em `bolso.metas`, dentro da configuração: cada ação relê a configuração na transação, troca só a lista
// de metas (renda, itens e o resto ficam como estão) e anota a pendência da configuração, que é o que sincroniza.

/** O bastante para o "Desfazer" (RN305): a meta antes e depois, a posição na lista e os aportes apagados junto. */
export interface DesfazerMeta { antes: MetaPoupanca | null; depois: MetaPoupanca | null; posicao: number; aportes: SavingsDeposit[] }

/**
 * `mudou`: a meta foi alterada desde que a folha abriu (traz a atual). `sumiu`: não existe mais. `limite`: já há 20 metas.
 * `sem_orcamento`: o aparelho não tem `bolso`. `invalido`: os erros por campo. Em `ok`, `efeito` diz se a edição concluiu ou reabriu a meta.
 */
export type ResultadoAcaoMeta =
  | { estado: 'ok'; meta: MetaPoupanca; efeito: EfeitoMeta; desfazer: DesfazerMeta }
  | { estado: 'mudou'; atual: MetaPoupanca }
  | { estado: 'sumiu' }
  | { estado: 'limite' }
  | { estado: 'sem_orcamento' }
  | { estado: 'invalido'; erros: ErrosMeta }
type FalhaMeta = Exclude<ResultadoAcaoMeta, { estado: 'ok' }>

async function gravarMetas(tx: Tx, metas: MetaPoupanca[]) {
  const c = await configDaTx(tx)
  if (!c.bolso) return
  await tx.objectStore('meta').put({ key: 'configuracao', value: JSON.stringify({ ...c, bolso: { ...c.bolso, metas } }) })
  await pendenciaDaConfig(tx)
}

/** Relê as metas na transação e acha a que a folha abriu, conferindo se continua igual (RN307). */
async function metaParaAlterar(tx: Tx, original: MetaPoupanca): Promise<{ metas: MetaPoupanca[]; posicao: number; atual: MetaPoupanca } | FalhaMeta> {
  const bolso = (await configDaTx(tx)).bolso
  if (!bolso) return { estado: 'sem_orcamento' }
  const posicao = bolso.metas.findIndex((m) => m.id === original.id)
  if (posicao < 0) return { estado: 'sumiu' }
  const atual = bolso.metas[posicao]
  if (!mesmaMeta(atual, original)) return { estado: 'mudou', atual }
  return { metas: bolso.metas, posicao, atual }
}

/** Roda a ação numa transação só; qualquer falha no meio desfaz tudo (meta, aportes e XP), e segue para quem chamou. */
async function naTxDeMeta(db: Banco, acao: (tx: Tx) => Promise<ResultadoAcaoMeta>): Promise<ResultadoAcaoMeta> {
  const tx = abrirTx(db)
  try {
    const r = await acao(tx)
    await tx.done
    return r
  } catch (e) {
    tx.done.catch(() => { /* a falha já segue para quem chamou */ })
    try { tx.abort() } catch { /* a transação já tinha sido desfeita */ }
    throw e
  }
}

/** RN300: a meta nasce ativa, no fim da lista, com `id` novo (diferente das metas e dos aportes que já existem). */
export function criarMeta(db: Banco, campos: CamposMeta): Promise<ResultadoAcaoMeta> {
  return naTxDeMeta(db, async (tx) => {
    const bolso = (await configDaTx(tx)).bolso
    if (!bolso) return { estado: 'sem_orcamento' }
    if (bolso.metas.length >= MAX_METAS) return { estado: 'limite' }
    const v = validarMeta(campos, bolso.metas)
    if (!v.ok) return { estado: 'invalido', erros: v.erros }
    const usados = new Set([...bolso.metas.map((m) => m.id), ...(await tx.objectStore('savings_deposits').getAll()).map((a) => a.meta_id)])
    let id = idDeMeta(v.meta.nome, crypto.randomUUID())
    while (usados.has(id)) id = idDeMeta(v.meta.nome, crypto.randomUUID())
    const meta: MetaPoupanca = { id, ...v.meta, ativa: true }
    await gravarMetas(tx, [...bolso.metas, meta])
    return { estado: 'ok', meta, efeito: null, desfazer: { antes: null, depois: meta, posicao: bolso.metas.length, aportes: [] } }
  })
}

/** RN301 e RN302: troca nome, alvo, já guardado e guardar por mês (o `id` fica) e recalcula o XP dos dias com aporte dela. */
export function editarMeta(db: Banco, original: MetaPoupanca, campos: CamposMeta): Promise<ResultadoAcaoMeta> {
  return naTxDeMeta(db, async (tx) => {
    const r = await metaParaAlterar(tx, original)
    if ('estado' in r) return r
    const v = validarMeta(campos, r.metas, r.atual.id)
    if (!v.ok) return { estado: 'invalido', erros: v.erros }
    const meta: MetaPoupanca = { ...r.atual, ...v.meta }
    const desfazer: DesfazerMeta = { antes: r.atual, depois: meta, posicao: r.posicao, aportes: [] }
    if (mesmaMeta(meta, r.atual)) return { estado: 'ok', meta, efeito: null, desfazer }
    await gravarMetas(tx, r.metas.map((m, i) => (i === r.posicao ? meta : m)))
    await recalcularDiasDaMeta(tx, meta.id, [])
    const aportes = await tx.objectStore('savings_deposits').index('por_meta').getAll(meta.id)
    return { estado: 'ok', meta, efeito: efeitoNaMeta(r.atual, meta, aportes), desfazer }
  })
}

/** RN303: encerrar e reabrir só trocam `ativa`; aportes e XP ficam como estão. */
function definirAtiva(db: Banco, original: MetaPoupanca, ativa: boolean): Promise<ResultadoAcaoMeta> {
  return naTxDeMeta(db, async (tx) => {
    const r = await metaParaAlterar(tx, original)
    if ('estado' in r) return r
    const meta: MetaPoupanca = { ...r.atual, ativa }
    if (r.atual.ativa !== ativa) await gravarMetas(tx, r.metas.map((m, i) => (i === r.posicao ? meta : m)))
    return { estado: 'ok', meta, efeito: null, desfazer: { antes: r.atual, depois: meta, posicao: r.posicao, aportes: [] } }
  })
}
export const encerrarMeta = (db: Banco, original: MetaPoupanca) => definirAtiva(db, original, false)
export const reabrirMeta = (db: Banco, original: MetaPoupanca) => definirAtiva(db, original, true)

/** RN304: tira a meta da configuração e apaga os aportes dela (lápides, se vinculado), recalculando o XP dos dias de registro. */
export function apagarMeta(db: Banco, original: MetaPoupanca): Promise<ResultadoAcaoMeta> {
  return naTxDeMeta(db, async (tx) => {
    const r = await metaParaAlterar(tx, original)
    if ('estado' in r) return r
    const aportes = await tx.objectStore('savings_deposits').index('por_meta').getAll(r.atual.id)
    await gravarMetas(tx, r.metas.filter((_, i) => i !== r.posicao))
    for (const a of aportes) await apagar(tx, 'savings_deposits', a.id)
    for (const d of new Set(aportes.map((a) => a.registered_day))) await recalcularXp(tx, d)
    return { estado: 'ok', meta: r.atual, efeito: null, desfazer: { antes: r.atual, depois: null, posicao: r.posicao, aportes } }
  })
}

/**
 * "Desfazer" de criar, editar, encerrar, reabrir ou apagar (RN305): devolve a meta a `antes`, na mesma posição, regrava
 * os aportes apagados com os mesmos `id` e recalcula o XP. Devolve falso, sem gravar, se a meta já não é o `depois` da ação
 * ou se a meta criada já recebeu aporte (apagar a meta deixaria os aportes sem dono).
 */
export async function desfazerMeta(db: Banco, d: DesfazerMeta): Promise<boolean> {
  const id = d.antes?.id ?? d.depois?.id
  if (!id) return false
  const tx = abrirTx(db)
  try {
    const bolso = (await configDaTx(tx)).bolso
    const atual = bolso?.metas.find((m) => m.id === id) ?? null
    const igual = Boolean(bolso) && (d.depois ? atual !== null && mesmaMeta(atual, d.depois) : atual === null)
    // desfazer o criar tira a meta da lista: com aporte nela, recusa
    const comAporte = igual && d.antes === null && (await tx.objectStore('savings_deposits').index('por_meta').count(id)) > 0
    const intacta = igual && !comAporte
    if (bolso && intacta) {
      const semEla = bolso.metas.filter((m) => m.id !== id)
      const { antes } = d
      await gravarMetas(tx, antes ? (d.depois ? bolso.metas.map((m) => (m.id === id ? antes : m)) : [...semEla.slice(0, d.posicao), antes, ...semEla.slice(d.posicao)]) : semEla)
      for (const a of d.aportes) await gravar(tx, 'savings_deposits', a)
      await recalcularDiasDaMeta(tx, id, d.aportes.map((a) => a.registered_day))
    }
    await tx.done
    return intacta
  } catch (e) {
    tx.done.catch(() => { /* a falha já segue para quem chamou */ })
    try { tx.abort() } catch { /* a transação já tinha sido desfeita */ }
    throw e
  }
}

// ---------- "Não é repetido" (Adendo 2, RN362) ----------

/** Pares marcados como "Não é repetido": só neste aparelho, fora de `Dados`, do backup e da sincronização (como `agenda_ultima_area`). */
const META_DOBROS = 'dobros_ignorados'
export async function lerDobrosIgnorados(db: Banco): Promise<DobroIgnorado[]> {
  return lerMarcas(await db.get('meta', META_DOBROS))
}
/** Grava a marca do par e descarta as de meses anteriores ao mês passado. */
export async function ignorarDobro(db: Banco, marca: DobroIgnorado, hoje: string): Promise<void> {
  const tx = db.transaction('meta', 'readwrite')
  const atual = lerMarcas(await tx.store.get(META_DOBROS))
  await tx.store.put({ key: META_DOBROS, value: JSON.stringify(ignorarPar(atual, marca, hoje)) })
  await tx.done
}
/** "Desfazer" do "Não é repetido": tira a marca do par. */
export async function desfazerIgnorarDobro(db: Banco, marca: DobroIgnorado): Promise<void> {
  const tx = db.transaction('meta', 'readwrite')
  const atual = lerMarcas(await tx.store.get(META_DOBROS))
  await tx.store.put({ key: META_DOBROS, value: JSON.stringify(atual.filter((m) => !(m.fixo_id === marca.fixo_id && m.gasto_id === marca.gasto_id))) })
  await tx.done
}
function lerMarcas(r: { value: string } | undefined): DobroIgnorado[] {
  try {
    const lido: unknown = JSON.parse(r?.value ?? '[]')
    return Array.isArray(lido) ? (lido as DobroIgnorado[]) : []
  } catch {
    return []
  }
}

// ---------- extrato do banco (Adendo 3, RN376 a RN378) ----------

/** RN376: `id` de linhas do extrato deixadas de fora: só neste aparelho, fora de `Dados`, do backup e da sincronização. */
const META_EXTRATO_IGNORADOS = 'extrato_ignorados'
function lerLista(r: { value: string } | undefined): string[] {
  try {
    const lido: unknown = JSON.parse(r?.value ?? '[]')
    return Array.isArray(lido) ? lido.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
export async function lerExtratoIgnorados(db: Banco): Promise<string[]> {
  return lerLista(await db.get('meta', META_EXTRATO_IGNORADOS))
}
async function mudarIgnorados(tx: Tx, ignorar: string[], reativar: string[]): Promise<string[]> {
  const meta = tx.objectStore('meta')
  const antes = lerLista(await meta.get(META_EXTRATO_IGNORADOS))
  await meta.put({ key: META_EXTRATO_IGNORADOS, value: JSON.stringify(juntarIgnorados(antes, ignorar, reativar)) })
  return antes
}

/** O bastante para o "Desfazer" da importação: os gastos como gravados, as entradas e os me devem criados e as listas de antes. */
export interface DesfazerImportacao {
  gastos: Expense[]
  entradas: Pick<EntradaExtra, 'id' | 'atualizado_em'>[]
  meDevem: Pick<MeDevem, 'id' | 'atualizado_em'>[]
  extratoAntes: DadosExtrato | null | undefined
  ignoradosAntes: string[]
}
export interface ResultadoImportacao { gastos: number; entradas: number; meDevem: number; jaEstavam: number; desfazer: DesfazerImportacao }

/**
 * A última importação, para o "Desfazer a última importação" sobreviver a fechar a tela e o app. Fica em `meta`, só neste aparelho,
 * fora de `Dados`, do backup e da sincronização (como os deixados de fora). Só existe a última: importar de novo substitui, desfazer
 * ou restaurar um backup apaga.
 */
const META_ULTIMA_IMPORTACAO = 'extrato_ultima_importacao'
export interface UltimaImportacao { em: string; gastos: number; entradas: number; meDevem: number; desfazer: DesfazerImportacao }

export async function lerUltimaImportacao(db: Banco): Promise<UltimaImportacao | null> {
  try {
    const u = JSON.parse((await db.get('meta', META_ULTIMA_IMPORTACAO))?.value ?? 'null') as UltimaImportacao | null
    const d = u?.desfazer
    if (!u || typeof u.em !== 'string' || !d || !Array.isArray(d.gastos) || !Array.isArray(d.entradas) || !Array.isArray(d.meDevem) || !Array.isArray(d.ignoradosAntes)) return null
    return u
  } catch {
    return null
  }
}

/** Roda numa transação só; qualquer falha no meio desfaz tudo e segue para quem chamou (RN378: "Nada foi alterado."). */
async function naTx<R>(db: Banco, acao: (tx: Tx) => Promise<R>): Promise<R> {
  const tx = abrirTx(db)
  try {
    const r = await acao(tx)
    await tx.done
    return r
  } catch (e) {
    tx.done.catch(() => { /* a falha já segue para quem chamou */ })
    try { tx.abort() } catch { /* a transação já tinha sido desfeita */ }
    throw e
  }
}

/** Grava o Bolso com lápide do que saiu e carimbo novo no que mudou, para a junção entre aparelhos (`juntarExtras`). */
async function gravarBolso(tx: Tx, bolso: Bolso) {
  const c = await configDaTx(tx)
  await tx.objectStore('meta').put({ key: ID_CONFIG, value: JSON.stringify({ ...c, bolso: carimbarExtras(c.bolso, bolso, agora()) }) })
  await pendenciaDaConfig(tx)
}

/**
 * RN378: grava a prévia numa transação. Relê cada `id` antes de gravar: o que chegou pela sincronização com a prévia aberta é pulado.
 * Não chama `recalcularXp`, não cria aporte nem fixo e não mexe em metas nem em check-in (gasto importado não dá XP, RN295).
 */
export function importarExtrato(db: Banco, plano: PlanoImportacao): Promise<ResultadoImportacao> {
  return naTx(db, async (tx) => {
    const store = tx.objectStore('expenses')
    const gastos: Expense[] = []
    let jaEstavam = 0
    for (const g of plano.gastos) {
      if (await store.get(g.id)) {
        jaEstavam++
        continue
      }
      await gravar(tx, 'expenses', g)
      const gravado = await store.get(g.id)
      if (gravado) gastos.push(gravado)
    }
    const bolso = (await configDaTx(tx)).bolso
    let entradas: EntradaExtra[] = []
    let meDevem: MeDevem[] = []
    const extratoAntes = bolso?.extrato
    if (bolso) {
      const atuais = entradasDe(bolso)
      const devedores = meDevemDe(bolso)
      entradas = plano.entradas.filter((e) => !atuais.some((x) => x.id === e.id)).slice(0, Math.max(0, LIMITES_EXTRAS.entradas - atuais.length))
      jaEstavam += plano.entradas.length - entradas.length
      meDevem = plano.meDevem.filter((m) => !devedores.some((x) => x.id === m.id)).slice(0, Math.max(0, LIMITES_EXTRAS.meDevem - devedores.length))
      await gravarBolso(tx, { ...bolso, entradas_extras: [...atuais, ...entradas], me_devem: [...devedores, ...meDevem], extrato: plano.extrato })
    }
    const ignoradosAntes = await mudarIgnorados(tx, plano.ignorar, plano.reativar)
    const r: ResultadoImportacao = {
      gastos: gastos.length, entradas: entradas.length, meDevem: meDevem.length, jaEstavam,
      desfazer: {
        gastos, entradas: entradas.map(({ id, atualizado_em }) => ({ id, atualizado_em })), meDevem: meDevem.map(({ id, atualizado_em }) => ({ id, atualizado_em })),
        extratoAntes, ignoradosAntes,
      },
    }
    // a nova substitui a anterior; sem nada gravado, não há o que desfazer (e a anterior já não é a última)
    const meta = tx.objectStore('meta')
    if (r.gastos + r.entradas + r.meDevem) {
      const u: UltimaImportacao = { em: agora(), gastos: r.gastos, entradas: r.entradas, meDevem: r.meDevem, desfazer: r.desfazer }
      await meta.put({ key: META_ULTIMA_IMPORTACAO, value: JSON.stringify(u) })
    } else await meta.delete(META_ULTIMA_IMPORTACAO)
    return r
  })
}

/**
 * RN378: desfaz a importação, numa transação. O que mudou depois fica; devolve quantos gastos voltaram e quantos ficaram.
 * Apaga a última importação guardada: o botão "Desfazer a última importação" some.
 */
export function desfazerImportacao(db: Banco, d: DesfazerImportacao): Promise<{ desfeitos: number; mudaram: number }> {
  return naTx(db, async (tx) => {
    let mudaram = 0
    for (const g of d.gastos) {
      const atual = await tx.objectStore('expenses').get(g.id)
      if (atual && atual.updated_at === g.updated_at) await apagar(tx, 'expenses', g.id)
      else if (atual) mudaram++
    }
    const bolso = (await configDaTx(tx)).bolso
    if (bolso) {
      const intacta = (lista: { id: string; atualizado_em: string }[], x: { id: string; atualizado_em: string }) => lista.some((y) => y.id === x.id && y.atualizado_em === x.atualizado_em)
      const novo: Bolso = {
        ...bolso,
        entradas_extras: entradasDe(bolso).filter((e) => !intacta(d.entradas, e)),
        me_devem: meDevemDe(bolso).filter((m) => !intacta(d.meDevem, m)),
      }
      // o extrato volta ao de antes, mas fica com a chave das impressões; sumir com ele não chegaria aos outros aparelhos (a junção soma)
      const chave = bolso.extrato?.chave
      novo.extrato = { ...(d.extratoAntes ?? { contas_proprias: [], fontes_salario: [], periodos: [] }), ...(chave ? { chave } : {}) }
      await gravarBolso(tx, novo)
    }
    await tx.objectStore('meta').put({ key: META_EXTRATO_IGNORADOS, value: JSON.stringify(d.ignoradosAntes) })
    await tx.objectStore('meta').delete(META_ULTIMA_IMPORTACAO)
    return { desfeitos: d.gastos.length - mudaram, mudaram }
  })
}

// ---------- entradas extras e "me devem" na tela (Adendo 3, RN381 a RN392) ----------
// Moram em `bolso`, na configuração: cada ação relê a configuração na transação, troca só a lista e anota a pendência dela.

export type ResultadoEntrada =
  | { estado: 'ok'; antes: EntradaExtra | null; depois: EntradaExtra | null }
  | { estado: 'mudou'; atual: EntradaExtra }
  | { estado: 'sumiu' }
  | { estado: 'limite' }
  | { estado: 'sem_orcamento' }
  | { estado: 'invalido'; erros: ErrosEntrada }

/** Relê a entrada e confere se ainda é a que a folha abriu (RN384: "mudou em outro aparelho"). */
function entradaParaAlterar(bolso: Bolso, original: EntradaExtra): EntradaExtra | Exclude<ResultadoEntrada, { estado: 'ok' }> {
  const atual = entradasDe(bolso).find((e) => e.id === original.id)
  if (!atual) return { estado: 'sumiu' }
  if (atual.atualizado_em !== original.atualizado_em) return { estado: 'mudou', atual }
  return atual
}

/** RN381 e RN384: cria (`original` nulo) ou edita a entrada. Editar mantém `id`, tipo de recebimento, `me_devem_id` e "pago com". */
export function salvarEntrada(db: Banco, campos: CamposEntrada, original: EntradaExtra | null, hoje: string): Promise<ResultadoEntrada> {
  return naTx(db, async (tx) => {
    const bolso = (await configDaTx(tx)).bolso
    if (!bolso) return { estado: 'sem_orcamento' }
    const lista = entradasDe(bolso)
    const atual = original ? entradaParaAlterar(bolso, original) : null
    if (atual && 'estado' in atual) return atual
    if (!atual && lista.length >= LIMITES_EXTRAS.entradas) return { estado: 'limite' }
    const v = validarEntrada(campos, hoje, atual?.tipo)
    if (!v.ok) return { estado: 'invalido', erros: v.erros }
    const depois: EntradaExtra = atual
      ? { ...atual, ...v.entrada, atualizado_em: agora() }
      : { id: crypto.randomUUID(), ...v.entrada, me_devem_id: null, paga: [], atualizado_em: agora() }
    await gravarBolso(tx, { ...bolso, entradas_extras: atual ? lista.map((e) => (e.id === atual.id ? depois : e)) : [...lista, depois] })
    return { estado: 'ok', antes: atual, depois }
  })
}

/** RN384: apaga sem perguntar (a tela confirma antes só quando a entrada paga um item). */
export function apagarEntrada(db: Banco, original: EntradaExtra): Promise<ResultadoEntrada> {
  return naTx(db, async (tx) => {
    const bolso = (await configDaTx(tx)).bolso
    if (!bolso) return { estado: 'sem_orcamento' }
    const atual = entradaParaAlterar(bolso, original)
    if ('estado' in atual) return atual
    await gravarBolso(tx, { ...bolso, entradas_extras: entradasDe(bolso).filter((e) => e.id !== atual.id) })
    return { estado: 'ok', antes: atual, depois: null }
  })
}

/** "Desfazer" de criar, editar, apagar ou receber (um nível): volta a `antes` se a entrada ainda é o `depois` da ação. */
export function desfazerEntrada(db: Banco, antes: EntradaExtra | null, depois: EntradaExtra | null): Promise<boolean> {
  const id = antes?.id ?? depois?.id
  return naTx(db, async (tx) => {
    const bolso = (await configDaTx(tx)).bolso
    if (!bolso || !id) return false
    const lista = entradasDe(bolso)
    const atual = lista.find((e) => e.id === id) ?? null
    const intacta = depois ? atual?.atualizado_em === depois.atualizado_em : atual === null
    if (!intacta) return false
    const sem = lista.filter((e) => e.id !== id)
    await gravarBolso(tx, { ...bolso, entradas_extras: antes ? (atual ? lista.map((e) => (e.id === id ? antes : e)) : [...sem, antes]) : sem })
    return true
  })
}

/**
 * RN385: liga o item do mês à entrada (ou desliga, com `alvo` nulo). Devolve o vínculo que o item tinha, para o "Desfazer".
 * Sem orçamento ou sem a entrada, devolve `undefined` e não grava.
 */
export function vincularItem(db: Banco, itemId: string, mes: string, alvo: { entradaId: string; gastos: string[] } | null): Promise<{ entradaId: string; gastos: string[] } | null | undefined> {
  return naTx(db, async (tx) => {
    const bolso = (await configDaTx(tx)).bolso
    if (!bolso) return undefined
    const lista = entradasDe(bolso)
    if (alvo && !lista.some((e) => e.id === alvo.entradaId)) return undefined
    const anterior = lista.flatMap((e) => e.paga.filter((v) => v.item_id === itemId && v.mes === mes).map((v) => ({ entradaId: e.id, gastos: v.gastos })))[0] ?? null
    await gravarBolso(tx, { ...bolso, entradas_extras: comVinculo(lista, itemId, mes, alvo, agora()) })
    return anterior
  })
}

export type ResultadoMeDevem =
  | { estado: 'ok'; antes: MeDevem | null; depois: MeDevem | null; ligadas: string[] }
  | { estado: 'mudou'; atual: MeDevem }
  | { estado: 'sumiu' }
  | { estado: 'limite' }
  | { estado: 'sem_orcamento' }
  | { estado: 'invalido'; erros: ErrosMeDevem }

function meDevemParaAlterar(bolso: Bolso, original: MeDevem): MeDevem | Exclude<ResultadoMeDevem, { estado: 'ok' }> {
  const atual = meDevemDe(bolso).find((m) => m.id === original.id)
  if (!atual) return { estado: 'sumiu' }
  if (atual.atualizado_em !== original.atualizado_em) return { estado: 'mudou', atual }
  return atual
}

/** RN390 e RN392: cria ou edita; quanto não fica menor que o já recebido. */
export function salvarMeDevem(db: Banco, campos: CamposMeDevem, original: MeDevem | null, hoje: string): Promise<ResultadoMeDevem> {
  return naTx(db, async (tx) => {
    const bolso = (await configDaTx(tx)).bolso
    if (!bolso) return { estado: 'sem_orcamento' }
    const lista = meDevemDe(bolso)
    const atual = original ? meDevemParaAlterar(bolso, original) : null
    if (atual && 'estado' in atual) return atual
    if (!atual && lista.length >= LIMITES_EXTRAS.meDevem) return { estado: 'limite' }
    const recebido = atual ? entradasDe(bolso).filter((e) => e.me_devem_id === atual.id).reduce((s, e) => s + e.valor_cents, 0) : 0
    const v = validarMeDevem(campos, hoje, recebido)
    if (!v.ok) return { estado: 'invalido', erros: v.erros }
    const depois: MeDevem = atual ? { ...atual, ...v.meDevem, atualizado_em: agora() } : { id: crypto.randomUUID(), ...v.meDevem, atualizado_em: agora() }
    await gravarBolso(tx, { ...bolso, me_devem: atual ? lista.map((m) => (m.id === atual.id ? depois : m)) : [...lista, depois] })
    return { estado: 'ok', antes: atual, depois, ligadas: [] }
  })
}

/** RN392: apaga sem perguntar; as entradas de recebimentos já feitos ficam, sem `me_devem_id` (`ligadas` serve ao "Desfazer"). */
export function apagarMeDevem(db: Banco, original: MeDevem): Promise<ResultadoMeDevem> {
  return naTx(db, async (tx) => {
    const bolso = (await configDaTx(tx)).bolso
    if (!bolso) return { estado: 'sem_orcamento' }
    const atual = meDevemParaAlterar(bolso, original)
    if ('estado' in atual) return atual
    const ligadas = entradasDe(bolso).filter((e) => e.me_devem_id === atual.id).map((e) => e.id)
    await gravarBolso(tx, {
      ...bolso,
      me_devem: meDevemDe(bolso).filter((m) => m.id !== atual.id),
      entradas_extras: entradasDe(bolso).map((e) => (e.me_devem_id === atual.id ? { ...e, me_devem_id: null } : e)),
    })
    return { estado: 'ok', antes: atual, depois: null, ligadas }
  })
}

/** "Desfazer" do criar, editar ou apagar um me devem; o apagar volta a ligar os recebimentos. */
export function desfazerMeDevem(db: Banco, antes: MeDevem | null, depois: MeDevem | null, ligadas: string[]): Promise<boolean> {
  const id = antes?.id ?? depois?.id
  return naTx(db, async (tx) => {
    const bolso = (await configDaTx(tx)).bolso
    if (!bolso || !id) return false
    const lista = meDevemDe(bolso)
    const atual = lista.find((m) => m.id === id) ?? null
    const intacto = depois ? atual?.atualizado_em === depois.atualizado_em : atual === null
    if (!intacto) return false
    const sem = lista.filter((m) => m.id !== id)
    await gravarBolso(tx, {
      ...bolso,
      me_devem: antes ? (atual ? lista.map((m) => (m.id === id ? antes : m)) : [...sem, antes]) : sem,
      entradas_extras: entradasDe(bolso).map((e) => (antes && ligadas.includes(e.id) && e.me_devem_id === null ? { ...e, me_devem_id: antes.id } : e)),
    })
    return true
  })
}

/** RN391: "Recebi" cria a entrada "Irmão (me devia)" com o `me_devem_id`; o valor já vem conferido contra o que falta. */
export function receberMeDevem(db: Banco, original: MeDevem, cents: number, dia: string): Promise<ResultadoEntrada> {
  return naTx(db, async (tx) => {
    const bolso = (await configDaTx(tx)).bolso
    if (!bolso) return { estado: 'sem_orcamento' }
    const m = meDevemDe(bolso).find((x) => x.id === original.id)
    if (!m) return { estado: 'sumiu' }
    const lista = entradasDe(bolso)
    if (lista.length >= LIMITES_EXTRAS.entradas) return { estado: 'limite' }
    const depois: EntradaExtra = { id: crypto.randomUUID(), dia, valor_cents: cents, descricao: descricaoDoRecebi(m), tipo: 'me_devem', me_devem_id: m.id, paga: [], atualizado_em: agora() }
    await gravarBolso(tx, { ...bolso, entradas_extras: [...lista, depois] })
    return { estado: 'ok', antes: null, depois }
  })
}

// ---------- agenda: eventos, séries e exceções (RN184 a RN186, RN194 a RN197, RN225, RN230) ----------
// Eventos não geram XP nem contam para sequência (RN231): nenhuma função daqui chama `recalcularXp`.

/** Última área usada num evento novo: preferência deste aparelho, fora de `Dados`, do backup e da sincronização (RN183). */
const META_ULTIMA_AREA = 'agenda_ultima_area'
export async function lerUltimaAreaAgenda(db: Banco): Promise<AreaId | null> {
  return (await db.get('meta', META_ULTIMA_AREA))?.value ?? null
}

/**
 * Resultado das gravações de agenda. `apagado`: o registro não existe mais (apagado em outro aparelho). `teto`: a série já tem 400
 * exceções (RN197). `mudou`: com `esperado`, o carimbo atual não é o da cópia; nada foi gravado. `antes` é o registro relido na
 * transação e `depois` o registro relido depois de gravar (nulo quando saiu): os dois servem ao `desfazerEvento`.
 */
export interface ResultadoEvento { estado: 'ok' | 'apagado' | 'teto' | 'mudou'; antes: AgendaEvent | null; depois: AgendaEvent | null }
export type ResultadoOcorrencia = ResultadoEvento

/** Relê o registro na transação. Com `esperado` (o `updated_at` da cópia), confere o carimbo: sumiu ou mudou não grava. */
async function eventoParaAlterar(tx: Tx, id: string, esperado?: string): Promise<AgendaEvent | null | ResultadoEvento> {
  const lido = (await tx.objectStore('events').get(id)) ?? null
  if (esperado === undefined) return lido
  if (!lido) return { estado: 'apagado', antes: null, depois: null }
  if (lido.updated_at !== esperado) return { estado: 'mudou', antes: lido, depois: null }
  return lido
}
const ehResultado = (x: AgendaEvent | null | ResultadoEvento): x is ResultadoEvento => x !== null && 'estado' in x

/**
 * Cria ou edita um evento inteiro ("Novo evento", "Editar" e "Editar todos"). O registro é relido dentro da transação:
 * vale o que está na folha, mantendo `id`, `created_at` e as exceções atuais. Se ele foi apagado em outro aparelho com a
 * folha aberta, é recriado a partir de `original` (RN230). Sem `original` e sem registro, é um evento novo (RN184).
 * Com `esperado` (a conversa com a IA), nada é recriado: sumiu ou mudou devolve o estado sem gravar.
 */
export async function salvarEvento(db: Banco, id: string, campos: CamposEvento, original: AgendaEvent | null = null, esperado?: string): Promise<ResultadoEvento> {
  const tx = abrirTx(db)
  const lido = await eventoParaAlterar(tx, id, esperado)
  if (ehResultado(lido)) {
    await tx.done
    return lido
  }
  const atual = lido ?? original
  await gravar(tx, 'events', atual ? editarEvento(atual, campos) : novoEvento(id, campos, agora()))
  if (!atual) await tx.objectStore('meta').put({ key: META_ULTIMA_AREA, value: campos.area_slug })
  const depois = (await tx.objectStore('events').get(id)) ?? null
  await tx.done
  return { estado: 'ok', antes: lido, depois }
}

/**
 * Estrela do detalhe (RN242): relê o registro na transação e troca só `featured`, sem mexer em `ics_edited` (RN240).
 * Devolve falso, sem gravar, quando o registro não existe mais (apagado em outro aparelho).
 */
export async function marcarPrincipal(db: Banco, id: string, featured: boolean): Promise<boolean> {
  const tx = abrirTx(db)
  const atual = await tx.objectStore('events').get(id)
  if (atual) await gravar(tx, 'events', { ...atual, featured })
  await tx.done
  return Boolean(atual)
}

/** Apaga o evento ou a série inteira. Devolve o registro como estava em `antes`, para o "Desfazer" (RN186). */
export async function apagarEvento(db: Banco, id: string, esperado?: string): Promise<ResultadoEvento> {
  const tx = abrirTx(db)
  const antes = await eventoParaAlterar(tx, id, esperado)
  if (ehResultado(antes)) {
    await tx.done
    return antes
  }
  if (antes) await apagar(tx, 'events', id)
  await tx.done
  return { estado: antes ? 'ok' : 'apagado', antes, depois: null }
}

/**
 * "Desfazer" de criar, editar, apagar, mover ou apagar um dia (conversa com a IA e tela): devolve o registro a `antes`, com carimbo
 * novo, ou apaga quando `antes` é nulo (desfazer uma criação). Devolve falso, sem gravar, se o registro já não é o `depois` da ação
 * (mudou ou voltou por outro aparelho).
 */
export async function desfazerEvento(db: Banco, antes: AgendaEvent | null, depois: AgendaEvent | null): Promise<boolean> {
  const id = antes?.id ?? depois?.id
  if (!id) return false
  const tx = abrirTx(db)
  const atual = (await tx.objectStore('events').get(id)) ?? null
  const intacto = depois ? atual?.updated_at === depois.updated_at : atual === null
  if (intacto) {
    if (antes) await gravar(tx, 'events', antes)
    else await apagar(tx, 'events', id)
  }
  await tx.done
  return intacto
}

/** "Desfazer": regrava o registro como estava, com data de alteração nova (RN186, RN196). */
export async function restaurarEvento(db: Banco, registro: AgendaEvent): Promise<void> {
  const tx = abrirTx(db)
  await gravar(tx, 'events', registro)
  await tx.done
}

/** "Editar só este": a exceção é aplicada sobre o registro atual, relido na transação, e a série inteira é regravada (RN194, RN225, RN230). */
export async function salvarExcecao(db: Banco, id: string, chave: string, x: Omit<ExcecaoAlterada, 'deleted'>, esperado?: string): Promise<ResultadoOcorrencia> {
  const tx = abrirTx(db)
  const antes = await eventoParaAlterar(tx, id, esperado)
  if (ehResultado(antes)) {
    await tx.done
    return antes
  }
  const r = antes ? comOcorrenciaAlterada(antes, chave, x) : null
  if (r?.ok && r.evento) await gravar(tx, 'events', r.evento)
  const depois = r?.ok ? (await tx.objectStore('events').get(id)) ?? null : null
  await tx.done
  return { estado: !r ? 'apagado' : r.ok ? 'ok' : 'teto', antes, depois }
}

/** "Apagar só este dia": exceção apagada na chave; se não sobra nenhuma ocorrência, o registro inteiro sai (RN196). */
export async function apagarOcorrencia(db: Banco, id: string, chave: string, esperado?: string): Promise<ResultadoOcorrencia> {
  const tx = abrirTx(db)
  const antes = await eventoParaAlterar(tx, id, esperado)
  if (ehResultado(antes)) {
    await tx.done
    return antes
  }
  const r = antes ? comOcorrenciaApagada(antes, chave) : null
  if (r?.ok) {
    if (r.evento) await gravar(tx, 'events', r.evento)
    else await apagar(tx, 'events', id)
  }
  const depois = r?.ok ? (await tx.objectStore('events').get(id)) ?? null : null
  await tx.done
  return { estado: !r ? 'apagado' : r.ok ? 'ok' : 'teto', antes, depois }
}

/**
 * Grava os eventos novos e atualizados de uma importação de `.ics`, todos numa transação só: ou entra tudo ou não entra nada (RN221).
 * Quem já existia mantém o `created_at` e a marca de principal (RN240); importar nunca apaga (RN223).
 */
export async function importarEventos(db: Banco, registros: Omit<AgendaEvent, 'updated_at'>[]): Promise<void> {
  const tx = abrirTx(db)
  try {
    for (const r of registros) {
      const atual = await tx.objectStore('events').get(r.id)
      await gravar(tx, 'events', { ...r, featured: atual?.featured === true, created_at: atual?.created_at ?? r.created_at })
    }
    await tx.done
  } catch (e) {
    // um registro que não grava desfaz os que já tinham entrado nesta importação
    tx.done.catch(() => { /* a falha já segue para quem chamou */ })
    try { tx.abort() } catch { /* a transação já tinha sido desfeita */ }
    throw e
  }
}
