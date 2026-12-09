import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirBanco, apagarEvento, apagarOcorrencia, carregarTudo, importarEventos, importarTabelas, lerUltimaAreaAgenda, marcarPrincipal, restaurarEvento, salvarEvento, salvarExcecao,
  salvarManha, tabelasDe, type Banco,
} from './banco'
import { lerArquivosIcs, MENSAGEM_MUITOS_ARQUIVOS, type ArquivoIcs } from './ics-arquivos'
import { S1, S2 } from './teste/ics-sinteticos'
import { ocorrencias, type CamposEvento } from '../dominio/agenda'
import { montarBackup, validarBackup } from '../dominio/backup'
import { LIMITES_ICS, registroDoIcs, situacaoDe, type SituacaoIcs } from '../dominio/ics'
import { personalizacaoPadrao } from '../dominio/personalizacao'
import type { AgendaEvent, AreaId } from '../dominio/tipos'
import { mensagemDaImportacao } from '../telas/AgendaImportar'

// Tudo fictício: títulos genéricos e os arquivos sintéticos da spec.
let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`agenda-${n++}`)
})
const NOMES = personalizacaoPadrao()
const campos = (c: Partial<CamposEvento> = {}): CamposEvento =>
  ({ title: 'Reunião', area_slug: 'trabalho', day: '2026-12-07', start: '09:00', duration_min: 60, note: null, weekdays: [], until: null, ...c })
const SERIE = { title: 'Treino', area_slug: 'treino' as const, start: '20:00', duration_min: 105, weekdays: [1, 3, 5], until: '2027-03-02' }
const eventos = async (b: Banco = db) => (await carregarTudo(b)).events
const pendentes = async (b: Banco = db) => (await b.getAll('sync_pendentes')).filter((p) => p.tabela === 'events').map((p) => `${p.id}|${p.excluido ? 'lapide' : 'ok'}`)
const vincular = (b: Banco) => b.put('meta', { key: 'sync_user_id', value: 'usuario-ficticio-0001' })
const espera = () => new Promise((ok) => setTimeout(ok, 5))
const base = (day: string) => ({ day, start: '20:00', duration_min: 105, title: 'Treino', area_slug: 'treino' as const, note: null })

describe('evento sem repetição', () => {
  it('criar grava o registro inteiro, com carimbo e pendência, e guarda a última área usada (CA201, CA240)', async () => {
    expect(await lerUltimaAreaAgenda(db)).toBeNull()
    const id = crypto.randomUUID()
    await salvarEvento(db, id, campos())
    const [e] = await eventos()
    expect(e).toMatchObject({ id, title: 'Reunião', area_slug: 'trabalho', ics_uid: null, ics_edited: false, weekdays: [], until: null, exceptions: {} })
    expect(e.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(new Date(e.updated_at).toISOString()).toBe(e.updated_at)
    expect(await pendentes()).toEqual([`${id}|ok`])
    expect(await lerUltimaAreaAgenda(db)).toBe('trabalho')
  })
  it('editar mantém id e data de criação, com data de alteração mais nova, e não troca a última área (CA207)', async () => {
    await salvarEvento(db, 'e1', campos())
    const [antes] = await eventos()
    await espera()
    await salvarEvento(db, 'e1', campos({ title: 'Reunião de equipe', area_slug: 'estudo' }))
    const [depois] = await eventos()
    expect(depois).toMatchObject({ id: 'e1', created_at: antes.created_at, title: 'Reunião de equipe' })
    expect(depois.updated_at > antes.updated_at).toBe(true)
    expect(await lerUltimaAreaAgenda(db)).toBe('trabalho')
    expect(await eventos()).toHaveLength(1)
  })
  it('apagar devolve o registro, e "Desfazer" traz de volta igual (CA208)', async () => {
    await salvarEvento(db, 'e1', campos({ note: 'Sala 2' }))
    const [antes] = await eventos()
    const apagado = (await apagarEvento(db, 'e1')).antes
    expect(apagado).toEqual(antes)
    expect(await eventos()).toEqual([])
    expect(await pendentes()).toEqual([]) // sem conta, a pendência some
    await restaurarEvento(db, apagado!)
    const [volta] = await eventos()
    expect({ ...volta, updated_at: '' }).toEqual({ ...antes, updated_at: '' })
    expect(await apagarEvento(db, 'nao-existe')).toEqual({ estado: 'apagado', antes: null, depois: null })
  })
  it('com conta vinculada, apagar deixa a lápide para a exclusão viajar (CA240)', async () => {
    await salvarEvento(db, 'e1', campos())
    await vincular(db)
    await apagarEvento(db, 'e1')
    expect(await pendentes()).toEqual(['e1|lapide'])
    expect(await eventos()).toEqual([])
  })
  it('eventos não geram XP nem mexem nos outros registros (RN231)', async () => {
    await salvarManha(db, { day: '2026-12-07', pesoKg: 72, sleepHours: 8, energy: 4, goals: [] })
    const antes = await carregarTudo(db)
    await salvarEvento(db, 'e1', campos({ ...SERIE }))
    await apagarOcorrencia(db, 'e1', '2026-12-09')
    const depois = await carregarTudo(db)
    expect(depois.xp_events).toEqual(antes.xp_events)
    expect(depois.checkins).toEqual(antes.checkins)
  })
})

describe('série e exceções', () => {
  beforeEach(() => salvarEvento(db, 's', campos(SERIE)))
  it('"só este" regrava a série com a exceção, e o resto da série não muda (CA213)', async () => {
    expect(await salvarExcecao(db, 's', '2026-12-09', { ...base('2026-12-09'), start: '18:00' })).toMatchObject({ estado: 'ok', antes: { exceptions: {} } })
    const lista = await eventos()
    expect(lista).toHaveLength(1)
    expect(ocorrencias(lista, '2026-12-07', '2026-12-13').map((o) => o.start)).toEqual(['20:00', '18:00', '20:00'])
  })
  it('"apagar só este" guarda a exceção; apagar a última ocorrência leva o registro (CA219, CA220)', async () => {
    expect((await apagarOcorrencia(db, 's', '2026-12-14')).estado).toBe('ok')
    expect((await eventos())[0].exceptions).toEqual({ '2026-12-14': { deleted: true } })
    await salvarEvento(db, 'curta', campos({ ...SERIE, weekdays: [1], until: '2026-12-14' }))
    await apagarOcorrencia(db, 'curta', '2026-12-07')
    await vincular(db)
    const r = await apagarOcorrencia(db, 'curta', '2026-12-14')
    expect(r).toMatchObject({ estado: 'ok', antes: { id: 'curta' } })
    expect((await eventos()).map((e) => e.id)).toEqual(['s'])
    expect(await pendentes()).toContain('curta|lapide')
  })
  it('"apagar todos" tira o registro inteiro, e "Desfazer" devolve a série com as exceções', async () => {
    await apagarOcorrencia(db, 's', '2026-12-14')
    const { antes } = await apagarEvento(db, 's')
    expect(await eventos()).toEqual([])
    await restaurarEvento(db, antes!)
    expect((await eventos())[0].exceptions).toEqual({ '2026-12-14': { deleted: true } })
  })
  it('a 401ª exceção é recusada e nada é gravado (CA221)', async () => {
    const cheias = Object.fromEntries(Array.from({ length: 400 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 11, 7 + i)).toISOString().slice(0, 10)
      return [d, { deleted: true as const }]
    }))
    const [s] = await eventos()
    await restaurarEvento(db, { ...s, id: 'cheia', weekdays: [0, 1, 2, 3, 4, 5, 6], until: null, exceptions: cheias })
    const antes = (await eventos()).find((e) => e.id === 'cheia')
    expect((await apagarOcorrencia(db, 'cheia', '2028-06-01')).estado).toBe('teto')
    expect((await salvarExcecao(db, 'cheia', '2028-06-01', base('2028-06-02'))).estado).toBe('teto')
    expect((await eventos()).find((e) => e.id === 'cheia')).toEqual(antes)
  })
  it('folha aberta enquanto outro aparelho mexe: "só este" soma as exceções, e série apagada não é recriada (CA243)', async () => {
    // a folha de 09/12 foi aberta antes; chega do outro aparelho a exclusão de 11/12
    await apagarOcorrencia(db, 's', '2026-12-11')
    await salvarExcecao(db, 's', '2026-12-09', { ...base('2026-12-09'), start: '18:00' })
    expect(Object.keys((await eventos())[0].exceptions).sort()).toEqual(['2026-12-09', '2026-12-11'])
    await apagarEvento(db, 's')
    expect(await salvarExcecao(db, 's', '2026-12-16', { ...base('2026-12-16'), start: '18:00' })).toEqual({ estado: 'apagado', antes: null, depois: null })
    expect((await apagarOcorrencia(db, 's', '2026-12-16')).estado).toBe('apagado')
    expect(await eventos()).toEqual([])
  })
  it('"Editar" e "Editar todos" com a série apagada em outro aparelho recriam o evento a partir da folha (RN230)', async () => {
    const [original] = await eventos()
    await apagarEvento(db, 's')
    await salvarEvento(db, 's', campos({ ...SERIE, title: 'Academia' }), original)
    expect(await eventos()).toMatchObject([{ id: 's', title: 'Academia', created_at: original.created_at }])
  })
})

// ---------- importação de .ics ----------

const arquivoDe = (nome: string, texto: string) => new File([texto], nome, { type: 'text/calendar' })
/** O que a prévia faz ao confirmar: classifica cada evento e grava novos e atualizados numa transação só. */
async function importar(b: Banco, arquivos: ArquivoIcs[], op: { areas?: AreaId[]; substituir?: boolean } = {}) {
  const atuais = new Map((await eventos(b)).map((e) => [e.id, e]))
  const conta: Record<SituacaoIcs, number> = { novo: 0, igual: 0, atualizado: 0, mantido: 0 }
  const registros: Omit<AgendaEvent, 'updated_at'>[] = []
  arquivos.forEach((a, i) => {
    const area = op.areas?.[i] ?? a.areaSugerida
    for (const e of a.eventos) {
      const s = situacaoDe(e, area, atuais.get(e.id), op.substituir ?? false)
      conta[s]++
      if (s === 'novo' || s === 'atualizado') registros.push(registroDoIcs(e.id, e, area, new Date().toISOString()))
    }
  })
  if (registros.length) await importarEventos(b, registros)
  return { conta, mensagem: mensagemDaImportacao(conta.novo, conta.atualizado) }
}
const s1 = (texto = S1) => lerArquivosIcs([arquivoDe('s1.ics', texto)], NOMES)

describe('importar .ics', () => {
  it('S1 e S2 juntos: uma linha por arquivo com a área sugerida, nada gravado antes de confirmar, e tudo numa transação (CA235)', async () => {
    const arquivos = await lerArquivosIcs([arquivoDe('s1.ics', S1), arquivoDe('estudo-sabado.ics', S2)], NOMES)
    expect(arquivos.map((a) => [a.nome, a.rotulo, a.areaSugerida, a.erro, a.eventos.length])).toEqual([
      ['s1.ics', 'Treino', 'treino', null, 1], ['estudo-sabado.ics', 'estudo-sabado', 'estudo', null, 2],
    ])
    expect(await eventos()).toEqual([])
    const r = await importar(db, arquivos, { areas: ['treino', 'sono'] })
    expect(r.mensagem).toBe('3 eventos importados.')
    const lista = await eventos()
    expect(lista.map((e) => [e.title, e.area_slug]).sort()).toEqual([['Oficina', 'sono'], ['Revisão da semana', 'sono'], ['Treino, parte A', 'treino']])
    expect(new Set(lista.map((e) => e.updated_at)).size).toBe(1) // um carimbo só: a mesma transação
    expect(lista.every((e) => e.ics_uid !== null && !e.ics_edited)).toBe(true)
  })
  it('reimportar o mesmo arquivo não duplica nem gera pendência; apagado volta como novo (CA232)', async () => {
    await importar(db, await s1())
    const antes = await db.getAll('sync_pendentes')
    const de_novo = await importar(db, await s1())
    expect(de_novo.conta).toEqual({ novo: 0, igual: 1, atualizado: 0, mantido: 0 })
    expect(await eventos()).toHaveLength(1)
    expect(await db.getAll('sync_pendentes')).toEqual(antes)
    await apagarEvento(db, (await eventos())[0].id)
    expect((await importar(db, await s1())).conta.novo).toBe(1)
    expect(await eventos()).toHaveLength(1)
  })
  it('arquivo alterado atualiza com o mesmo id e a mesma data de criação; o editado no app é mantido até eu mandar substituir (CA233)', async () => {
    await importar(db, await s1())
    const [original] = await eventos()
    await espera()
    const as19 = S1.replace('T200000', 'T190000').replace('T214500', 'T204500')
    const r = await importar(db, await s1(as19))
    expect(r.conta).toEqual({ novo: 0, igual: 0, atualizado: 1, mantido: 0 })
    expect(r.mensagem).toBe('1 evento atualizado.')
    expect(await eventos()).toMatchObject([{ id: original.id, created_at: original.created_at, start: '19:00', duration_min: 105 }])

    await salvarExcecao(db, original.id, '2026-12-09', { ...base('2026-12-09'), title: 'Treino, parte A', start: '18:00' })
    expect((await eventos())[0].ics_edited).toBe(true)
    const editado = await eventos()
    expect((await importar(db, await s1())).conta).toEqual({ novo: 0, igual: 0, atualizado: 0, mantido: 1 })
    expect(await eventos()).toEqual(editado)
    expect((await importar(db, await s1(), { substituir: true })).conta.atualizado).toBe(1)
    expect(await eventos()).toMatchObject([{ id: original.id, start: '20:00', exceptions: {}, ics_edited: false, created_at: original.created_at }])
  })
  it('reimportar nunca apaga a marca de principal, e marcar não liga `ics_edited` (CA250, RN240)', async () => {
    await importar(db, await s1())
    const [original] = await eventos()
    expect(original.featured).toBe(false)
    expect(await marcarPrincipal(db, original.id, true)).toBe(true)
    expect(await eventos()).toMatchObject([{ featured: true, ics_edited: false }])
    // arquivo igual: nada é gravado
    const marcado = await eventos()
    expect((await importar(db, await s1())).conta).toEqual({ novo: 0, igual: 1, atualizado: 0, mantido: 0 })
    expect(await eventos()).toEqual(marcado)
    // arquivo alterado: os dados vêm do arquivo e a estrela fica, também com "substituir os que eu editei"
    const as19 = S1.replace('T200000', 'T190000').replace('T214500', 'T204500')
    expect((await importar(db, await s1(as19))).conta.atualizado).toBe(1)
    expect(await eventos()).toMatchObject([{ id: original.id, start: '19:00', featured: true, ics_edited: false }])
    expect((await importar(db, await s1(), { substituir: true })).conta.atualizado).toBe(1)
    expect(await eventos()).toMatchObject([{ start: '20:00', featured: true }])
    // apagado no app e reimportado: volta como novo, sem estrela (M22)
    await apagarEvento(db, original.id)
    await importar(db, await s1())
    expect((await eventos())[0].featured).toBe(false)
  })
  it('o id é o mesmo em dois aparelhos (CA234)', async () => {
    const outro = await abrirBanco(`agenda-outro-${n++}`)
    await importar(db, await s1())
    await importar(outro, await s1())
    const id = (await eventos())[0].id
    expect(id).toMatch(/^ics:[0-9a-f]{32}$/)
    expect((await eventos(outro))[0].id).toBe(id)
  })
  it('arquivo que não é calendário ou é grande demais fica de fora com a mensagem, e os outros seguem (CA236)', async () => {
    const grande = new File([new Uint8Array(2 * 1024 * 1024)], 'enorme.ics')
    const vazio = arquivoDe('vazio.ics', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n')
    const arquivos = await lerArquivosIcs([arquivoDe('lista.ics', 'arroz\nfeijão\n'), grande, vazio, arquivoDe('s1.ics', S1)], NOMES)
    expect(arquivos.map((a) => a.erro)).toEqual([
      '“lista.ics” não é um arquivo de calendário (.ics).', '“enorme.ics” é grande demais (máximo 1 MB).', '“vazio.ics” não tem nenhum evento.', null,
    ])
    expect((await importar(db, arquivos)).mensagem).toBe('1 evento importado.')
    expect(MENSAGEM_MUITOS_ARQUIVOS).toBe(`Escolha até ${LIMITES_ICS.arquivos} arquivos por vez.`)
  })
  it('falha no meio da importação não deixa nada pela metade (CA246, RN221)', async () => {
    await salvarEvento(db, 'meu', campos())
    const antes = await carregarTudo(db)
    const [a] = await s1()
    const bom = registroDoIcs(a.eventos[0].id, a.eventos[0], 'treino', new Date().toISOString())
    const semChave = { ...bom, id: undefined as unknown as string }
    await expect(importarEventos(db, [bom, semChave])).rejects.toThrow()
    expect(await eventos()).toEqual(antes.events)
    expect(await pendentes()).toEqual(['meu|ok'])
  })
  it('falha ao salvar não cria nem altera o evento (CA246, RN236)', async () => {
    await salvarEvento(db, 'meu', campos())
    const antes = await eventos()
    await expect(salvarEvento(db, undefined as unknown as string, campos({ title: 'Quebrado' }))).rejects.toThrow()
    expect(await eventos()).toEqual(antes)
    expect(await lerUltimaAreaAgenda(db)).toBe('trabalho')
  })
})

describe('estrela do detalhe e registros antigos (RN239, RN242, RN244)', () => {
  it('troca só `featured`, com carimbo novo e pendência; registro que sumiu não é gravado (CA252, CA253)', async () => {
    await vincular(db)
    await salvarEvento(db, 'e1', campos({ weekdays: [1, 3, 5] }))
    await salvarExcecao(db, 'e1', '2026-12-09', { ...base('2026-12-09'), start: '18:00' })
    const [antes] = await eventos()
    await db.clear('sync_pendentes')
    await espera()
    expect(await marcarPrincipal(db, 'e1', true)).toBe(true)
    const [depois] = await eventos()
    expect(depois).toEqual({ ...antes, featured: true, updated_at: depois.updated_at })
    expect(depois.updated_at > antes.updated_at).toBe(true)
    expect(await pendentes()).toEqual(['e1|ok'])
    expect(ocorrencias(await eventos(), '2026-12-07', '2026-12-13').every((o) => o.principal)).toBe(true)
    await marcarPrincipal(db, 'e1', false)
    expect((await eventos())[0].featured).toBe(false)
    await db.clear('sync_pendentes')
    expect(await marcarPrincipal(db, 'sumiu', true)).toBe(false)
    expect(await eventos()).toHaveLength(1)
    expect(await pendentes()).toEqual([])
  })
  it('registro gravado antes da marca aparece com falso, sem subir a versão do banco (CA249)', async () => {
    const antigo = { id: 'velho', title: 'Reunião', area_slug: 'trabalho', day: '2026-12-07', start: '09:00', duration_min: 60, note: null, weekdays: [], until: null, exceptions: {}, ics_uid: null, ics_edited: false, created_at: '2026-12-01T12:00:00.000Z', updated_at: '2026-12-01T12:00:00.000Z' }
    await db.put('events', antigo as unknown as AgendaEvent)
    expect(db.version).toBe(5)
    expect((await eventos())[0].featured).toBe(false)
    expect(await marcarPrincipal(db, 'velho', true)).toBe(true)
    expect((await eventos())[0]).toMatchObject({ ...antigo, featured: true, updated_at: expect.any(String) })
  })
  it('criar com o interruptor ligado, editar sem perder a marca e "Desfazer" devolvendo a estrela (CA247, CA255)', async () => {
    await salvarEvento(db, 'p', campos({ title: 'Prova de Cálculo', featured: true }))
    await salvarEvento(db, 'q', campos({ title: 'Almoço' }))
    expect((await eventos()).map((e) => [e.id, e.featured]).sort()).toEqual([['p', true], ['q', false]])
    await salvarEvento(db, 'p', campos({ title: 'Prova de Cálculo', start: '19:00' }))
    expect((await eventos()).find((e) => e.id === 'p')).toMatchObject({ start: '19:00', featured: true })
    const { antes: apagado } = await apagarEvento(db, 'p')
    await restaurarEvento(db, apagado as AgendaEvent)
    expect((await eventos()).find((e) => e.id === 'p')?.featured).toBe(true)
  })
  it('backup: sem o campo restaura com falso; com valor que não é lógico o arquivo é recusado (CA249, M2, M4)', async () => {
    await salvarEvento(db, 'p', campos({ featured: true }))
    const dados = await carregarTudo(db)
    const backup = JSON.parse(JSON.stringify(montarBackup(tabelasDe(dados), new Date('2026-12-07T15:00:00.000Z'), dados.config)))
    const bom = validarBackup(backup)
    expect(bom.ok && bom.tabelas.events?.[0].featured).toBe(true)
    delete backup.tabelas.events[0].featured
    const antigo = validarBackup(backup)
    expect(antigo.ok && antigo.tabelas.events?.[0].featured).toBe(false)
    backup.tabelas.events[0].featured = 'sim'
    expect(validarBackup(backup)).toEqual({ ok: false, erro: 'Registro 1 da tabela "events" é inválido.' })
  })
})

describe('banco na versão 5 e backup', () => {
  it('quem está na versão 4 ganha a store vazia e não perde nada (CA240)', async () => {
    const nome = `agenda-v4-${n++}`
    const gasto = { id: 'g1', day: '2026-12-06', category: 'Mercado', amount_cents: 4590, note: null, checkin_id: null, updated_at: '2026-12-06T12:00:00.000Z' }
    const v4 = await openDB(nome, 4, {
      upgrade(d) {
        for (const s of ['checkins', 'goals', 'weights', 'expenses', 'xp_events', 'savings_deposits']) d.createObjectStore(s, { keyPath: 'id' })
        d.createObjectStore('water_logs', { keyPath: 'day' })
        d.createObjectStore('rest_days', { keyPath: 'day' })
        d.createObjectStore('meta', { keyPath: 'key' })
        d.createObjectStore('fixed_removals', { keyPath: ['mes', 'item_id'] })
        d.createObjectStore('sync_pendentes', { keyPath: ['tabela', 'id'] })
      },
    })
    await v4.put('expenses', gasto)
    await v4.put('rest_days', { day: '2026-12-05', updated_at: '2026-12-05T12:00:00.000Z' })
    await v4.put('sync_pendentes', { tabela: 'expenses', id: 'g1', alterado_em: gasto.updated_at, excluido: false })
    v4.close()
    const novo = await abrirBanco(nome)
    expect(novo.version).toBe(5)
    expect([...novo.objectStoreNames]).toContain('events')
    const d = await carregarTudo(novo)
    expect(d.events).toEqual([])
    expect(d.expenses).toEqual([gasto])
    expect(d.rest_days).toEqual([{ day: '2026-12-05', updated_at: '2026-12-05T12:00:00.000Z' }])
    expect(await novo.getAll('sync_pendentes')).toEqual([{ tabela: 'expenses', id: 'g1', alterado_em: gasto.updated_at, excluido: false }])
    await salvarEvento(novo, 'e1', campos())
    expect(await eventos(novo)).toHaveLength(1)
    novo.close()
  })
  it('o backup sai na versão atual (6) com os eventos, e restaurar num banco vazio traz todos (CA241)', async () => {
    await salvarEvento(db, 'a', campos())
    await salvarEvento(db, 'b', campos(SERIE))
    await salvarExcecao(db, 'b', '2026-12-09', { ...base('2026-12-09'), start: '18:00' })
    await salvarEvento(db, 'c', campos({ title: 'Sono', start: '22:30', duration_min: 490 }))
    const d = await carregarTudo(db)
    const arquivo = JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date('2026-12-07T12:00:00.000Z'), d.config)))
    expect(arquivo.schema_version).toBe(7)
    expect(arquivo.tabelas.events).toHaveLength(3)
    const lido = validarBackup(arquivo)
    if (!lido.ok) throw new Error(lido.erro)
    expect(lido.contagem.events).toBe(3)
    const vazio = await abrirBanco(`agenda-restaura-${n++}`)
    await importarTabelas(vazio, lido.tabelas, lido.configuracao, '2026-12-07')
    const semCarimbo = (l: AgendaEvent[]) => l.map((e) => ({ ...e, updated_at: '' })).sort((x, y) => x.id.localeCompare(y.id))
    expect(semCarimbo(await eventos(vazio))).toEqual(semCarimbo(d.events))
  })
  it('backup da versão 4 não mexe nos eventos do aparelho; evento inválido recusa o arquivo inteiro (CA241)', async () => {
    for (const id of ['a', 'b', 'c']) await salvarEvento(db, id, campos())
    const d = await carregarTudo(db)
    const { events, ...semEventos } = tabelasDe(d)
    const v4 = validarBackup({ ...JSON.parse(JSON.stringify(montarBackup({ ...semEventos, events: [] }, new Date('2026-12-07T12:00:00.000Z'), d.config))), schema_version: 4 })
    if (!v4.ok) throw new Error(v4.erro)
    expect('events' in v4.tabelas).toBe(false)
    await importarTabelas(db, v4.tabelas, v4.configuracao, '2026-12-07')
    expect((await eventos()).map((e) => e.id).sort()).toEqual(['a', 'b', 'c'])

    const ruim = JSON.parse(JSON.stringify(montarBackup({ ...semEventos, events: [{ ...events[0], duration_min: 2000 }] }, new Date('2026-12-07T12:00:00.000Z'), d.config)))
    expect(validarBackup(ruim)).toEqual({ ok: false, erro: 'Registro 1 da tabela "events" é inválido.' })
    const semTabela = JSON.parse(JSON.stringify(montarBackup({ ...semEventos, events: [] }, new Date('2026-12-07T12:00:00.000Z'), d.config)))
    delete semTabela.tabelas.events
    expect(validarBackup(semTabela)).toEqual({ ok: false, erro: 'Tabela "events" ausente ou inválida.' })
  })
})
