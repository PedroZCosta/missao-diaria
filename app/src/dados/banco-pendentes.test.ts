import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { describe, expect, it } from 'vitest'
import {
  abrirBanco, ajustarFixo, alternarFolga, alternarMeta, carregarTudo, desfazerAporte, gerarFixos, importarConfiguracao, importarTabelas,
  lerChaveIa, migrarParaV4, registrarAporte, registrarGastos, removerFixo, removerGastoAvulso, salvarAgua, salvarChaveIa, salvarConfig,
  salvarManha, salvarNoite, tabelasDe, type Banco,
} from './banco'
import { montarBackup, validarArquivoConfiguracao, validarBackup } from '../dominio/backup'
import { resumoDoMes } from '../dominio/bolso'
import { personalizacaoPadrao } from '../dominio/personalizacao'
import { idSync, TABELAS_SYNC, type Pendente } from '../dominio/sync'
import { somaXp } from '../dominio/xp'

// Tudo fictício: nomes, valores e a chave da IA.
const CHAVE = 'chave-ficticia-de-teste-7Qx1'
const DIA = '2026-12-07'
const CONFIG_ANA = {
  app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome: 'Ana',
  bolso: {
    renda_mensal_cents: 300000,
    itens: [{ id: 'streaming', nome: 'Streaming', categoria: 'assinaturas', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 10, calculo: { tipo: 'fixo', valor_cents: 2990 } }],
    metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 25000, aporte_mensal_cents: 15000, ativa: true }],
  },
}
const cfgAna = () => {
  const r = validarArquivoConfiguracao(CONFIG_ANA)
  if (!r.ok) throw new Error(r.erro)
  return r.config
}
const aguaVazia = { bottle1: false, bottle2: false, half_cups: 0 }
const semCarimbo = <T>(t: T): T => JSON.parse(JSON.stringify(t, (k, v) => (k === 'updated_at' ? undefined : v)))
const pendentes = (db: Banco) => db.getAll('sync_pendentes')
const chaves = (lista: Pendente[]) => lista.map((p) => `${p.tabela}|${p.id}|${p.excluido ? 'lapide' : 'ok'}`).sort()
const ehIso = (x: unknown) => typeof x === 'string' && new Date(x).toISOString() === x

/** Registros como o app publicado os gravava, sem `updated_at` fora de check-ins e metas do dia. */
const LEGADO = {
  checkins: [
    { id: '2026-12-06:morning', day: '2026-12-06', kind: 'morning', sleep_hours: 7.5, sleep_quality: null, energy: 3, workout_status: null, diet_score: null, created_at: '2026-12-06T10:00:00.000Z', updated_at: '2026-12-06T10:05:00.000Z' },
    { id: '2026-12-06:night', day: '2026-12-06', kind: 'night', sleep_hours: null, sleep_quality: null, energy: null, workout_status: 'done', diet_score: 3, created_at: '2026-12-07T01:00:00.000Z', updated_at: '2026-12-07T01:00:00.000Z' },
  ],
  goals: [
    { id: '2026-12-06:1', day: '2026-12-06', position: 1, title: 'Caminhar', area_slug: 'treino', done: true, updated_at: '2026-12-06T22:00:00.000Z' },
    { id: '2026-12-06:2', day: '2026-12-06', position: 2, title: 'Ler 20 páginas', area_slug: 'estudo', done: false, updated_at: '2026-12-06T10:00:00.000Z' },
  ],
  weights: [{ id: '2026-12-06:manual', day: '2026-12-06', weight_kg: 72.4, source: 'manual', measured_at: '2026-12-06T10:00:01.234Z' }],
  expenses: [
    { id: 'g1', day: '2026-12-06', category: 'Mercado', amount_cents: 4590, note: null, checkin_id: '2026-12-06:night' },
    { id: 'g2', day: '2026-11-20', category: 'Lazer', amount_cents: 1200, note: 'Cinema', checkin_id: null },
    { id: 'fixo:2026-12:streaming', day: '2026-12-10', category: 'Assinaturas', amount_cents: 3100, note: 'Streaming', checkin_id: null },
  ],
  water_logs: [{ day: '2026-12-06', bottle1: true, bottle2: true, half_cups: 0, total_ml: 3000, xp_granted: true }],
  xp_events: [
    { id: 'checkin_morning:2026-12-06', day: '2026-12-06', area_slug: null, points: 10, reason: 'checkin_morning', source_id: '2026-12-06' },
    { id: 'water:2026-12-06', day: '2026-12-06', area_slug: null, points: 20, reason: 'water', source_id: '2026-12-06' },
    { id: 'savings_deposit:2026-12-02', day: '2026-12-02', area_slug: null, points: 15, reason: 'savings_deposit', source_id: '2026-12-02' },
  ],
  rest_days: [{ day: '2026-12-05' }],
  savings_deposits: [{ id: 'aporte-1', meta_id: 'viagem', amount_cents: 10000, day: '2026-12-01', registered_day: '2026-12-02', created_at: '2026-12-02T13:00:00.000Z' }],
  fixed_removals: [{ mes: '2026-11', item_id: 'streaming', removed_at: '2026-11-10T09:00:00.000Z' }],
} as const
type NomeLegado = keyof typeof LEGADO
const STORES_V1: NomeLegado[] = ['checkins', 'goals', 'weights', 'expenses', 'water_logs', 'xp_events', 'rest_days']
const STORES_V3: NomeLegado[] = [...STORES_V1, 'savings_deposits', 'fixed_removals']
const META_LEGADO = [
  { key: 'configuracao', value: JSON.stringify(cfgAna()) },
  { key: 'ultimo_export', value: '2026-12-01T12:00:00.000Z' },
  { key: 'ia_chave_anthropic', value: CHAVE },
  { key: 'ia_estado', value: JSON.stringify({ estado: 'ativa', testada_em: '2026-12-03T12:00:00.000Z' }) },
  { key: 'ia_aviso_aceito', value: '2026-12-03T11:00:00.000Z' },
]
/** `updated_at` que a migração deve dar a cada registro do legado (seção 4.2 da arquitetura). */
const CARIMBO_ESPERADO: Record<string, string> = {
  'checkins|2026-12-06:morning': '2026-12-06T10:05:00.000Z', 'checkins|2026-12-06:night': '2026-12-07T01:00:00.000Z',
  'goals|2026-12-06:1': '2026-12-06T22:00:00.000Z', 'goals|2026-12-06:2': '2026-12-06T10:00:00.000Z',
  'weights|2026-12-06:manual': '2026-12-06T10:00:01.234Z',
  'expenses|g1': '2026-12-06T12:00:00.000Z', 'expenses|g2': '2026-11-20T12:00:00.000Z', 'expenses|fixo:2026-12:streaming': '2026-12-10T12:00:00.000Z',
  'water_logs|2026-12-06': '2026-12-06T12:00:00.000Z', 'rest_days|2026-12-05': '2026-12-05T12:00:00.000Z',
  'savings_deposits|aporte-1': '2026-12-02T13:00:00.000Z', 'fixed_removals|2026-11:streaming': '2026-11-10T09:00:00.000Z',
}

/** Recria o banco de uma versão publicada (1, 2 ou 3), com dados em todas as stores que ela tinha. */
async function criarBancoAntigo(nome: string, versao: 1 | 2 | 3, meta = META_LEGADO) {
  const antigo = await openDB(nome, versao, {
    upgrade(d) {
      d.createObjectStore('checkins', { keyPath: 'id' })
      d.createObjectStore('goals', { keyPath: 'id' }).createIndex('por_dia', 'day')
      d.createObjectStore('weights', { keyPath: 'id' })
      d.createObjectStore('expenses', { keyPath: 'id' }).createIndex('por_dia', 'day')
      d.createObjectStore('water_logs', { keyPath: 'day' })
      d.createObjectStore('xp_events', { keyPath: 'id' }).createIndex('por_dia', 'day')
      d.createObjectStore('rest_days', { keyPath: 'day' })
      d.createObjectStore('meta', { keyPath: 'key' })
      if (versao === 3) {
        const aportes = d.createObjectStore('savings_deposits', { keyPath: 'id' })
        aportes.createIndex('por_meta', 'meta_id')
        aportes.createIndex('por_registro', 'registered_day')
        d.createObjectStore('fixed_removals', { keyPath: ['mes', 'item_id'] })
      }
    },
  })
  const stores = versao === 3 ? STORES_V3 : STORES_V1
  const t = antigo.transaction([...stores, 'meta'], 'readwrite')
  for (const s of stores) for (const r of LEGADO[s]) await t.objectStore(s).put(r)
  for (const m of meta) await t.objectStore('meta').put(m)
  await t.done
  antigo.close()
  return stores
}

/** Confere que a versão 4 só acrescentou `updated_at`: mesmos registros, mesmos valores, uma pendência por registro. O banco abre na versão atual (5). */
async function conferirMigrado(db: Banco, stores: NomeLegado[], comConfig = true) {
  expect(db.version).toBe(5)
  const lista = await pendentes(db)
  const esperadas: string[] = comConfig ? ['config|configuracao|ok'] : []
  for (const s of STORES_V3) {
    const gravados = (await db.getAll(s)) as unknown as Record<string, unknown>[]
    const originais = stores.includes(s) ? LEGADO[s] : []
    expect(gravados).toHaveLength(originais.length)
    if (s === 'xp_events') {
      expect(gravados).toEqual(expect.arrayContaining([...originais])) // derivado: intocado e sem pendência
      continue
    }
    for (const o of originais) {
      const id = idSync(s, o)
      const g = gravados.find((x) => idSync(s, x) === id)
      expect(g).toEqual({ ...o, updated_at: CARIMBO_ESPERADO[`${s}|${id}`] })
      expect(lista.find((p) => p.tabela === s && p.id === id)).toEqual({ tabela: s, id, alterado_em: CARIMBO_ESPERADO[`${s}|${id}`], excluido: false })
      esperadas.push(`${s}|${id}|ok`)
    }
  }
  expect(chaves(lista)).toEqual(esperadas.sort())
  const meta = await db.getAll('meta')
  expect(meta).toEqual(expect.arrayContaining(comConfig ? META_LEGADO : []))
  expect(meta.filter((m) => !m.key.startsWith('sync_'))).toHaveLength(comConfig ? META_LEGADO.length : 0)
}

describe('migração para a versão 4 do IndexedDB', () => {
  for (const versao of [1, 2, 3] as const) {
    it(`abre um banco da versão ${versao} com dados em todas as stores: nada se perde nem muda, só entram updated_at e pendências`, async () => {
      const antes = Date.now()
      const stores = await criarBancoAntigo(`legado-sync-v${versao}`, versao)
      const db = await abrirBanco(`legado-sync-v${versao}`)
      await conferirMigrado(db, stores)
      const config = (await pendentes(db)).find((p) => p.tabela === 'config')!
      expect(ehIso(config.alterado_em)).toBe(true)
      expect(Date.parse(config.alterado_em)).toBeGreaterThanOrEqual(antes)
      // as telas leem o mesmo de antes: configuração, data do backup e estado do Falar
      const d = await carregarTudo(db)
      expect(d.config).toEqual(cfgAna())
      expect(d.ultimoExport).toBe('2026-12-01T12:00:00.000Z')
      expect(d.falar).toEqual({ estado: 'ativa', final: '7Qx1', testadaEm: '2026-12-03T12:00:00.000Z', avisoAceito: '2026-12-03T11:00:00.000Z', perguntarAceito: null, perguntarBolsoAceito: null, vozAceita: null })
      expect(somaXp(d.xp_events)).toBe(45)
      db.close()
      // reabrir na versão nova não refaz a migração nem mexe em nada
      const outraVez = await abrirBanco(`legado-sync-v${versao}`)
      await conferirMigrado(outraVez, stores)
      expect((await pendentes(outraVez)).find((p) => p.tabela === 'config')).toEqual(config)
      outraVez.close()
    })
  }

  it('banco antigo vazio e sem configuração não ganha nenhuma pendência', async () => {
    const vazio = await openDB('legado-sync-vazio', 3, { upgrade(d) {
      for (const s of STORES_V1) d.createObjectStore(s, { keyPath: s === 'water_logs' || s === 'rest_days' ? 'day' : 'id' })
      d.createObjectStore('meta', { keyPath: 'key' })
      d.createObjectStore('savings_deposits', { keyPath: 'id' })
      d.createObjectStore('fixed_removals', { keyPath: ['mes', 'item_id'] })
    } })
    vazio.close()
    const db = await abrirBanco('legado-sync-vazio')
    expect(db.version).toBe(5)
    expect(await pendentes(db)).toEqual([])
    db.close()
  })

  it('migração interrompida antes de concluir deixa o banco na versão 3, intacto, e a abertura seguinte migra tudo', async () => {
    const nome = 'legado-sync-interrompido'
    const stores = await criarBancoAntigo(nome, 3)
    // roda a migração inteira e derruba a transação de troca de versão, como um app fechado no meio
    await expect(openDB(nome, 4, {
      upgrade(d, _antiga, _nova, tx) {
        d.createObjectStore('sync_pendentes', { keyPath: ['tabela', 'id'] })
        tx.done.catch(() => { /* esperado: a troca de versão foi derrubada */ })
        migrarParaV4(tx as never, '2026-12-07T15:00:00.000Z').then(() => tx.abort())
      },
    })).rejects.toThrow()
    const ainda = await openDB(nome)
    expect(ainda.version).toBe(3)
    expect([...ainda.objectStoreNames]).not.toContain('sync_pendentes')
    for (const s of STORES_V3) expect(await ainda.getAll(s)).toEqual(expect.arrayContaining([...LEGADO[s]]))
    expect(await ainda.getAll('expenses')).toHaveLength(LEGADO.expenses.length)
    ainda.close()
    const db = await abrirBanco(nome)
    await conferirMigrado(db, stores)
    db.close()
  })

  it('falha no meio do degrau desfaz a troca de versão inteira: a abertura é recusada e o banco antigo fica como estava', async () => {
    const nome = 'legado-sync-falha'
    // banco fora do padrão (versão 3 sem a store de fixos removidos) só para provocar um erro dentro do degrau
    const torto = await openDB(nome, 3, { upgrade(d) {
      for (const s of STORES_V1) d.createObjectStore(s, { keyPath: s === 'water_logs' || s === 'rest_days' ? 'day' : 'id' })
      d.createObjectStore('meta', { keyPath: 'key' })
      d.createObjectStore('savings_deposits', { keyPath: 'id' })
    } })
    for (const r of LEGADO.expenses) await torto.put('expenses', r)
    torto.close()
    await expect(abrirBanco(nome)).rejects.toThrow()
    const ainda = await openDB(nome)
    expect(ainda.version).toBe(3)
    expect([...ainda.objectStoreNames]).not.toContain('sync_pendentes')
    expect(await ainda.getAll('expenses')).toEqual(expect.arrayContaining([...LEGADO.expenses])) // sem updated_at: nada foi gravado
    ainda.close()
  })

  it('repetir o degrau na mesma abertura dá o mesmo resultado (idempotente)', async () => {
    const nome = 'legado-sync-repetido'
    const stores = await criarBancoAntigo(nome, 3)
    const cru = await openDB(nome, 4, {
      upgrade(d, _antiga, _nova, tx) {
        d.createObjectStore('sync_pendentes', { keyPath: ['tabela', 'id'] })
        migrarParaV4(tx as never, '2026-12-07T15:00:00.000Z').then(() => migrarParaV4(tx as never, '2026-12-07T15:00:00.000Z'))
      },
    })
    cru.close()
    const db = await abrirBanco(nome)
    await conferirMigrado(db, stores)
    db.close()
  })

  it('registro antigo com data ilegível não derruba a migração: recebe a hora da migração e continua com os mesmos valores', async () => {
    const nome = 'legado-sync-estranho'
    const antigo = await openDB(nome, 3, { upgrade(d) {
      for (const s of STORES_V1) d.createObjectStore(s, { keyPath: s === 'water_logs' || s === 'rest_days' ? 'day' : 'id' })
      d.createObjectStore('meta', { keyPath: 'key' })
      d.createObjectStore('savings_deposits', { keyPath: 'id' })
      d.createObjectStore('fixed_removals', { keyPath: ['mes', 'item_id'] })
    } })
    await antigo.put('weights', { id: 'p1', day: '2026-12-06', weight_kg: 70, source: 'manual', measured_at: 'ontem' })
    await antigo.put('expenses', { id: 'e1', day: 'sem-dia', category: 'Outros', amount_cents: 100, note: null, checkin_id: null })
    await antigo.put('checkins', { id: 'c1', day: '2026-12-06', kind: 'morning' })
    antigo.close()
    const db = await abrirBanco(nome)
    const [peso, gasto, checkin] = await Promise.all([db.get('weights', 'p1'), db.get('expenses', 'e1'), db.get('checkins', 'c1')])
    expect(peso).toMatchObject({ weight_kg: 70, measured_at: 'ontem' })
    expect(gasto).toMatchObject({ day: 'sem-dia', amount_cents: 100 })
    for (const r of [peso, gasto, checkin]) expect(ehIso(r!.updated_at)).toBe(true)
    expect(await pendentes(db)).toHaveLength(3)
    db.close()
  })
})

/** Invariante do formato: todo registro sincronizado tem carimbo e a pendência dele bate; XP nunca vira pendência. */
async function conferirFormato(db: Banco) {
  const lista = await pendentes(db)
  let vivos = 0
  for (const s of TABELAS_SYNC) {
    for (const r of (await db.getAll(s)) as unknown as Record<string, unknown>[]) {
      vivos++
      expect(ehIso(r.updated_at), `${s} sem carimbo válido`).toBe(true)
      expect(lista.find((p) => p.tabela === s && p.id === idSync(s, r)), `${s} ${idSync(s, r)} sem pendência`)
        .toEqual({ tabela: s, id: idSync(s, r), alterado_em: r.updated_at, excluido: false })
    }
  }
  expect(lista.filter((p) => !p.excluido && p.tabela !== 'config')).toHaveLength(vivos)
  expect(lista.some((p) => (p.tabela as string) === 'xp_events' || (p.tabela as string) === 'meta')).toBe(false)
  return lista
}

let n = 0
const novoBanco = () => abrirBanco(`pendentes-${n++}`)
const vincular = (db: Banco) => db.put('meta', { key: 'sync_user_id', value: 'usuario-ficticio-0001' })

describe('toda gravação carimba e registra a pendência, na mesma transação', () => {
  it('banco novo nasce na versão atual (5), com a store de pendências vazia', async () => {
    const db = await novoBanco()
    expect(db.version).toBe(5)
    expect([...db.objectStoreNames]).toContain('sync_pendentes')
    expect(await pendentes(db)).toEqual([])
  })

  it('cada função de gravação de banco.ts deixa carimbo e pendência certos', async () => {
    const db = await novoBanco()
    await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [{ title: 'Treinar', area_slug: 'treino' }, { title: 'Estudar', area_slug: 'estudo' }] })
    expect(chaves(await conferirFormato(db))).toEqual([`checkins|${DIA}:morning|ok`, `goals|${DIA}:1|ok`, `goals|${DIA}:2|ok`, `weights|${DIA}:manual|ok`])

    await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [{ title: 'Treinar', area_slug: 'treino' }] }) // título vazio remove a meta 2
    expect(chaves(await conferirFormato(db))).not.toContain(`goals|${DIA}:2|ok`)

    await alternarMeta(db, `${DIA}:1`)
    await salvarAgua(db, DIA, { bottle1: true, bottle2: true, half_cups: 0 })
    await alternarFolga(db, '2026-12-06')
    await salvarNoite(db, { day: DIA, workout: 'done', diet: 3, water: { bottle1: true, bottle2: true, half_cups: 1 }, goalsDone: { [`${DIA}:1`]: false }, expenses: [{ category: 'Mercado', amount_cents: 2390 }] })
    await registrarGastos(db, DIA, [{ category: 'Transporte', amount_cents: 1500, note: 'Ônibus' }, { category: 'Restaurante', amount_cents: 3200, note: 'Almoço' }])
    let lista = await conferirFormato(db)
    expect(lista.filter((p) => p.tabela === 'expenses')).toHaveLength(3)
    expect(chaves(lista)).toEqual(expect.arrayContaining([`checkins|${DIA}:night|ok`, `water_logs|${DIA}|ok`, 'rest_days|2026-12-06|ok']))
    expect(lista.some((p) => p.tabela === 'config')).toBe(false)

    await importarConfiguracao(db, cfgAna(), '2026-12-10') // grava a configuração e lança o fixo do mês
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 10000, day: DIA, registered_day: DIA })
    await ajustarFixo(db, 'fixo:2026-12:streaming', 3100)
    lista = await conferirFormato(db)
    expect(chaves(lista)).toEqual(expect.arrayContaining(['config|configuracao|ok', 'expenses|fixo:2026-12:streaming|ok']))
    expect(lista.filter((p) => p.tabela === 'savings_deposits')).toHaveLength(1)

    await removerFixo(db, 'fixo:2026-12:streaming')
    lista = await conferirFormato(db)
    expect(chaves(lista)).toContain('fixed_removals|2026-12:streaming|ok')
    expect(chaves(lista)).not.toContain('expenses|fixo:2026-12:streaming|ok')

    // XP continua igual ao de sempre e não aparece em nenhuma pendência
    const d = await carregarTudo(db)
    expect(somaXp(d.xp_events)).toBeGreaterThan(0)
    expect(d.water_logs[0].xp_granted).toBe(true)
  })

  it('salvarConfig anota a pendência da configuração, e regravar substitui a mesma linha', async () => {
    const db = await novoBanco()
    await salvarConfig(db, { ...personalizacaoPadrao(), nome: 'Ana' })
    const [a] = await pendentes(db)
    await salvarConfig(db, { ...personalizacaoPadrao(), nome: 'Bia' })
    const depois = await pendentes(db)
    expect(depois).toHaveLength(1)
    expect(depois[0]).toMatchObject({ tabela: 'config', id: 'configuracao', excluido: false })
    expect(depois[0].alterado_em > a.alterado_em).toBe(true)
    expect((await carregarTudo(db)).config.nome).toBe('Bia')
  })

  it('fixo gerado sozinho leva carimbo fixo da meia-noite do vencimento; ajuste à mão usa o relógio e vence', async () => {
    const db = await novoBanco()
    await importarConfiguracao(db, cfgAna(), '2026-11-09')
    await gerarFixos(db, '2026-11-10')
    const fixo = (await carregarTudo(db)).expenses[0]
    expect(fixo).toMatchObject({ id: 'fixo:2026-11:streaming', updated_at: '2026-11-10T00:00:00.000Z' })
    await ajustarFixo(db, fixo.id, 3100)
    const ajustado = (await carregarTudo(db)).expenses[0]
    expect(ajustado.updated_at > fixo.updated_at).toBe(true)
    await gerarFixos(db, '2026-11-11') // não regrava nem rebaixa o carimbo do ajuste
    expect((await carregarTudo(db)).expenses[0]).toEqual(ajustado)
    await conferirFormato(db)
  })

  it('o relógio nunca anda para trás: com o último carimbo no futuro, o próximo é ele mais 1 ms', async () => {
    const db = await novoBanco()
    await db.put('meta', { key: 'sync_relogio', value: '2031-01-01T00:00:00.000Z' })
    await alternarFolga(db, DIA)
    expect((await db.get('rest_days', DIA))!.updated_at).toBe('2031-01-01T00:00:00.001Z')
    await salvarAgua(db, DIA, aguaVazia)
    expect((await db.get('water_logs', DIA))!.updated_at).toBe('2031-01-01T00:00:00.002Z')
    expect((await db.get('meta', 'sync_relogio'))!.value).toBe('2031-01-01T00:00:00.002Z')
  })

  it('aplica o desvio medido contra o servidor quando ele existir', async () => {
    const db = await novoBanco()
    await db.put('meta', { key: 'sync_desvio', value: String(3 * 3600_000) })
    const antes = Date.now()
    await alternarFolga(db, DIA)
    expect(Date.parse((await db.get('rest_days', DIA))!.updated_at)).toBeGreaterThanOrEqual(antes + 3 * 3600_000)
  })

  it('recalcular XP regrava xp_granted sem mexer no carimbo nem criar pendência de XP', async () => {
    const db = await novoBanco()
    await db.put('meta', { key: 'sync_relogio', value: '2031-01-01T00:00:00.000Z' })
    await salvarAgua(db, DIA, { bottle1: true, bottle2: true, half_cups: 0 })
    const agua = (await db.get('water_logs', DIA))!
    expect(agua).toMatchObject({ xp_granted: true, updated_at: '2031-01-01T00:00:00.001Z' })
    await salvarManha(db, { day: DIA, pesoKg: null, sleepHours: 8, energy: null, goals: [] }) // recalcula o XP do dia
    expect(await db.get('water_logs', DIA)).toEqual(agua)
    expect(chaves(await conferirFormato(db))).toEqual([`checkins|${DIA}:morning|ok`, `water_logs|${DIA}|ok`])
  })
})

describe('exclusão: lápide só com o aparelho vinculado, e nunca nas telas nem nos cálculos', () => {
  async function comDados(db: Banco) {
    await importarConfiguracao(db, cfgAna(), '2026-12-10')
    await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [{ title: 'Treinar', area_slug: 'treino' }] })
    await salvarNoite(db, { day: DIA, workout: 'done', diet: 3, water: aguaVazia, goalsDone: {}, expenses: [{ category: 'Mercado', amount_cents: 2390 }] })
    await registrarGastos(db, DIA, [{ category: 'Transporte', amount_cents: 1500, note: 'Ônibus' }])
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 10000, day: DIA, registered_day: DIA })
    await alternarFolga(db, '2026-12-06')
  }
  /** Apaga um de cada tipo, por todos os caminhos de exclusão do app. */
  async function apagarDeTudo(db: Banco) {
    const d = await carregarTudo(db)
    await removerGastoAvulso(db, d.expenses.find((e) => e.note === 'Ônibus')!.id)
    await desfazerAporte(db, d.savings_deposits[0].id)
    await alternarFolga(db, '2026-12-06')
    await removerFixo(db, 'fixo:2026-12:streaming')
    await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [] }) // remove a meta 1
    await salvarNoite(db, { day: DIA, workout: 'done', diet: 3, water: aguaVazia, goalsDone: {}, expenses: [] }) // remove o gasto do check-in
    return d
  }

  it('sem conta vinculada, apagar só remove a pendência: nenhuma lápide fica', async () => {
    const db = await novoBanco()
    await comDados(db)
    await apagarDeTudo(db)
    const lista = await conferirFormato(db)
    expect(lista.some((p) => p.excluido)).toBe(false)
    expect(chaves(lista)).toEqual([
      `checkins|${DIA}:morning|ok`, `checkins|${DIA}:night|ok`, 'config|configuracao|ok', 'fixed_removals|2026-12:streaming|ok',
      `water_logs|${DIA}|ok`, `weights|${DIA}:manual|ok`,
    ])
  })

  it('com conta vinculada, cada exclusão vira lápide em sync_pendentes e some das telas e das somas', async () => {
    const db = await novoBanco()
    const gemeo = await novoBanco() // mesmo roteiro, sem vínculo: as telas dos dois têm de mostrar o mesmo
    await comDados(db)
    await comDados(gemeo)
    await vincular(db)
    const antes = await apagarDeTudo(db)
    await apagarDeTudo(gemeo)
    const lista = await conferirFormato(db)
    const lapides = lista.filter((p) => p.excluido)
    expect(chaves(lapides)).toEqual([
      `expenses|${antes.expenses.find((e) => e.checkin_id)!.id}|lapide`, `expenses|${antes.expenses.find((e) => e.note === 'Ônibus')!.id}|lapide`,
      'expenses|fixo:2026-12:streaming|lapide', `goals|${DIA}:1|lapide`, 'rest_days|2026-12-06|lapide', `savings_deposits|${antes.savings_deposits[0].id}|lapide`,
    ].sort())
    for (const p of lapides) expect(ehIso(p.alterado_em)).toBe(true)

    // o que as telas e os cálculos recebem não tem rastro das lápides
    const d = await carregarTudo(db)
    const g = await carregarTudo(gemeo)
    expect(d.expenses).toEqual([])
    expect(d.goals).toEqual([])
    expect(d.rest_days).toEqual([])
    expect(d.savings_deposits).toEqual([])
    expect(JSON.stringify(d)).not.toMatch(/excluido|sync_|usuario-ficticio/)
    expect(somaXp(d.xp_events)).toBe(somaXp(g.xp_events))
    expect(d.xp_events.map((e) => e.id).sort()).toEqual(g.xp_events.map((e) => e.id).sort())
    expect(resumoDoMes(d.config.bolso!, d.expenses, d.savings_deposits, '2026-12').real).toBe(0)
    expect(resumoDoMes(d.config.bolso!, d.expenses, d.savings_deposits, '2026-12')).toEqual(resumoDoMes(g.config.bolso!, g.expenses, g.savings_deposits, '2026-12'))
    // o fixo removido não volta, e o backup não leva lápide nem estado da sincronização
    expect(await gerarFixos(db, '2026-12-20')).toBe(0)
    const json = JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))
    expect(json).not.toMatch(/excluido|sync_|usuario-ficticio/)
  })

  it('recriar o mesmo id depois de apagar é uma versão nova, sem lápide', async () => {
    const db = await novoBanco()
    await vincular(db)
    await alternarFolga(db, DIA)
    await alternarFolga(db, DIA)
    expect(chaves(await pendentes(db))).toEqual([`rest_days|${DIA}|lapide`])
    await alternarFolga(db, DIA)
    expect(chaves(await conferirFormato(db))).toEqual([`rest_days|${DIA}|ok`])
  })

  it('apagar o que não existe não cria lápide', async () => {
    const db = await novoBanco()
    await vincular(db)
    await removerGastoAvulso(db, 'nao-existe')
    await desfazerAporte(db, 'nao-existe')
    await salvarManha(db, { day: DIA, pesoKg: null, sleepHours: null, energy: null, goals: [] })
    expect((await pendentes(db)).filter((p) => p.excluido)).toEqual([])
  })
})

describe('backup versão 4 e arquivos das versões 1, 2 e 3', () => {
  const exportado = (tabelas: object, versao: number, configuracao?: object) =>
    ({ app: 'missao-diaria', schema_version: versao, exported_at: '2026-12-01T12:00:00.000Z', tabelas, ...(configuracao ? { configuracao } : {}) })
  const soV1 = Object.fromEntries(STORES_V1.map((s) => [s, LEGADO[s]]))
  const ARQUIVOS = {
    1: exportado(soV1, 1),
    2: exportado(soV1, 2, { nome: 'Bia', areas: {}, metas_sugeridas: [], agenda: { periodo: null, semana: {}, especiais: {} } }),
    3: exportado(LEGADO, 3, cfgAna()), // formato publicado hoje: registros sem updated_at
  }

  for (const versao of [1, 2, 3] as const) {
    it(`arquivo v${versao} continua importando: mesmos registros e valores, com carimbo novo e pendência`, async () => {
      const r = validarBackup(JSON.parse(JSON.stringify(ARQUIVOS[versao])))
      if (!r.ok) throw new Error(r.erro)
      const db = await novoBanco()
      const antes = Date.now()
      await importarTabelas(db, r.tabelas, r.configuracao, '2026-12-05') // dia 5: nenhum fixo vence ainda
      const d = await carregarTudo(db)
      const stores = versao === 3 ? STORES_V3 : STORES_V1
      for (const s of STORES_V3) {
        const esperado = stores.includes(s) ? LEGADO[s] : []
        expect(semCarimbo(d[s])).toEqual(expect.arrayContaining(semCarimbo([...esperado]) as never[]))
        expect(d[s]).toHaveLength(esperado.length)
      }
      const lista = await conferirFormato(db)
      for (const p of lista) expect(Date.parse(p.alterado_em)).toBeGreaterThanOrEqual(antes) // restaurar é ação de agora
      expect(lista.some((p) => p.tabela === 'config')).toBe(versao >= 2)
      expect(d.config.nome).toBe(versao === 1 ? '' : versao === 2 ? 'Bia' : 'Ana')
    })
  }

  it('exporta na versão atual (6) com updated_at nos registros, e o ciclo exportar e reimportar preserva tudo', async () => {
    await criarBancoAntigo('backup-v4-origem', 3)
    const origem = await abrirBanco('backup-v4-origem')
    await salvarManha(origem, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [{ title: 'Treinar', area_slug: 'treino' }] })
    const d = await carregarTudo(origem)
    const arquivo = JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date('2026-12-07T15:00:00Z'), d.config)))
    expect(arquivo.schema_version).toBe(6)
    expect(Object.keys(arquivo).sort()).toEqual(['app', 'configuracao', 'exported_at', 'schema_version', 'tabelas'])
    expect(Object.keys(arquivo.tabelas).sort()).toEqual([...STORES_V3, 'events'].sort())
    for (const s of TABELAS_SYNC) for (const reg of arquivo.tabelas[s]) expect(ehIso(reg.updated_at)).toBe(true)
    for (const reg of arquivo.tabelas.xp_events) expect(reg).not.toHaveProperty('updated_at')
    expect(JSON.stringify(arquivo)).not.toMatch(/sync_|excluido|alterado_em|ia_chave|7Qx1/)

    const r = validarBackup(arquivo)
    if (!r.ok) throw new Error(r.erro)
    const destino = await novoBanco()
    await importarTabelas(destino, r.tabelas, r.configuracao, '2026-12-05')
    const lido = await carregarTudo(destino)
    expect(semCarimbo(tabelasDe(lido))).toEqual(semCarimbo(tabelasDe(d)))
    expect(lido.config).toEqual(d.config)
    await conferirFormato(destino)
  })

  it('restaurar por cima: o que sai some sem lápide quando não há vínculo, e vira lápide quando há', async () => {
    for (const vinculado of [false, true]) {
      const db = await novoBanco()
      if (vinculado) await vincular(db)
      await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [{ title: 'Treinar', area_slug: 'treino' }] })
      await alternarFolga(db, '2026-12-05') // também está no arquivo: fica
      const r = validarBackup(JSON.parse(JSON.stringify(ARQUIVOS[3])))
      if (!r.ok) throw new Error(r.erro)
      await importarTabelas(db, r.tabelas, r.configuracao, '2026-12-05')
      const d = await carregarTudo(db)
      expect(d.checkins.map((c) => c.id).sort()).toEqual(['2026-12-06:morning', '2026-12-06:night'])
      expect(d.rest_days.map((x) => x.day)).toEqual(['2026-12-05'])
      const lapides = chaves((await conferirFormato(db)).filter((p) => p.excluido))
      expect(lapides).toEqual(vinculado ? [`checkins|${DIA}:morning|lapide`, `goals|${DIA}:1|lapide`, `weights|${DIA}:manual|lapide`] : [])
    }
  })

  it('TRAVA: a chave da IA fica fora de sync_pendentes, do estado da sincronização e do backup, e restaurar não a apaga', async () => {
    const db = await novoBanco()
    await salvarChaveIa(db, CHAVE)
    await salvarManha(db, { day: DIA, pesoKg: 80, sleepHours: 8, energy: 4, goals: [] })
    await salvarConfig(db, { ...personalizacaoPadrao(), nome: 'Ana' })
    const d = await carregarTudo(db)
    const r = validarBackup(JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))))
    if (!r.ok) throw new Error(r.erro)
    await importarTabelas(db, r.tabelas, r.configuracao, DIA)
    const lista = await pendentes(db)
    expect(JSON.stringify(lista)).not.toMatch(/7Qx1|chave-ficticia|ia_chave|ia_estado|ia_aviso/)
    expect(lista.every((p) => p.tabela === 'config' || (TABELAS_SYNC as readonly string[]).includes(p.tabela))).toBe(true)
    const sync = (await db.getAll('meta')).filter((m) => m.key.startsWith('sync_'))
    expect(sync.map((m) => m.key)).toEqual(['sync_relogio'])
    expect(JSON.stringify(sync)).not.toContain('7Qx1')
    expect(await lerChaveIa(db)).toBe(CHAVE)
  })
})
