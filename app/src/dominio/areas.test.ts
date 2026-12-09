import { describe, expect, it } from 'vitest'
import {
  apagarArea, areasDisponiveis, conferirNome, corPadraoPropria, criarArea, ehAreaId, ERRO_LIMITE_ATIVAS, ERRO_LIMITE_GUARDADAS, ERRO_NOME_AREA, ERRO_NOME_REPETIDO,
  filtrarAreas, gerarSlugArea, infoArea, maisUsadas, mudarCorArea, renomearArea, trazerDeVolta, type AreaPropria,
} from './areas'
import { validarArquivoConfiguracao, validarBackup } from './backup'
import { CONFIG } from './config'
import { sugerirArea } from './ics'
import { personalizacaoPadrao, validarPersonalizacao, type Personalizacao } from './personalizacao'
import { linhasVisiveis, metasDeOntem, preencherVazias } from './sugestoes'
import type { AgendaEvent, DayGoal } from './tipos'
import { eventosXpDoDia, somaXp, xpPorArea } from './xp'

const HOJE = '2026-12-09'
const padrao = () => personalizacaoPadrao()
const propria = (slug: string, nome: string, extra: Partial<AreaPropria> = {}): AreaPropria => ({ slug, nome, cor: 'roxo', apagada: false, ...extra })
const com = (...proprias: AreaPropria[]): Personalizacao => ({ ...padrao(), areas_proprias: proprias })
const meta = (day: string, position: number, area_slug: string, done = false): DayGoal =>
  ({ id: `${day}:${position}`, day, position: position as DayGoal['position'], title: `Meta ${position}`, area_slug, done, updated_at: `${day}T10:00:00.000Z` })
const evento = (day: string, area_slug: string, extra: Partial<AgendaEvent> = {}): AgendaEvent => ({
  id: `ev-${day}-${area_slug}-${Math.random()}`, title: 'Evento', area_slug, day, start: '09:00', duration_min: 60, note: null, weekdays: [], until: null,
  exceptions: {}, featured: false, ics_uid: null, ics_edited: false, created_at: `${day}T08:00:00.000Z`, updated_at: `${day}T08:00:00.000Z`, ...extra,
})

describe('catálogo e lista única (RN335, RN336)', () => {
  it('são 20 prontas, incluindo as novas e Comunidade, e as próprias apagadas ficam fora da escolha (CA359)', () => {
    const lista = areasDisponiveis(com(propria('minha-aaaaaaaa', 'Igreja'), propria('minha-bbbbbbbb', 'Violão', { apagada: true })))
    expect(lista.filter((a) => !a.propria)).toHaveLength(20)
    expect(lista.map((a) => a.nome)).toEqual(expect.arrayContaining(['Saúde', 'Reunião', 'Família', 'Casa', 'Finanças', 'Leitura', 'Carreira', 'Social', 'Lazer', 'Espiritualidade', 'Comunidade', 'Igreja']))
    expect(lista.some((a) => a.nome === 'Violão')).toBe(false)
  })
  it('área desconhecida aparece como "Área não encontrada" na cor neutra; apagada mantém nome e cor (RN342, RN347)', () => {
    const c = com(propria('minha-bbbbbbbb', 'Violão', { apagada: true, cor: 'azul' }))
    expect(infoArea(c, 'minha-zz99zz99')).toMatchObject({ nome: 'Área não encontrada', cor: 'var(--mu)', desconhecida: true })
    expect(infoArea(c, 'minha-bbbbbbbb')).toMatchObject({ nome: 'Violão', cor: 'var(--p-azul)', apagada: true })
    expect(infoArea(c, 'comunidade').nome).toBe('Comunidade')
  })
  it('formato de área aceito em registro: texto de a-z, 0-9 e hífen, até 40 (RN347, EM14)', () => {
    expect(['reuniao', 'minha-k3f9q2ab', 'area-de-outro-app'].every(ehAreaId)).toBe(true)
    expect(['Reunião!', '', 'x'.repeat(41), 3, null].some(ehAreaId)).toBe(false)
  })
  it('sugestão de área do calendário procura em todas as áreas, sem acento (CA360, EM23)', () => {
    expect(sugerirArea('Reuniões da firma', padrao())).toBe('reuniao')
    expect(sugerirArea('Agenda da Igreja', com(propria('minha-aaaaaaaa', 'Igreja')))).toBe('minha-aaaaaaaa')
    expect(sugerirArea('Agenda da Igreja', com(propria('minha-aaaaaaaa', 'Igreja', { apagada: true })))).toBe('projeto')
  })
  it('busca por "contém", sem acentos nem maiúsculas (CA368)', () => {
    expect(filtrarAreas(areasDisponiveis(padrao()), 'REUN').map((a) => a.slug)).toEqual(['reuniao'])
    expect(filtrarAreas(areasDisponiveis(padrao()), 'Pilates')).toEqual([])
  })
})

describe('áreas próprias (RN337 a RN343)', () => {
  it('cria com slug minha- e 8 caracteres, nome aparado, e recusa nome repetido sem acento ou maiúscula (CA361, EM2)', () => {
    const c = padrao()
    const slug = gerarSlugArea(c)
    expect(slug).toMatch(/^minha-[a-z0-9]{8}$/)
    const r = criarArea(c, '  Igreja ', 'roxo', slug)
    expect(r.ok && r.config.areas_proprias).toEqual([{ slug, nome: 'Igreja', cor: 'roxo', apagada: false }])
    if (!r.ok) return
    expect(criarArea(r.config, 'igreja', 'azul', gerarSlugArea(r.config))).toMatchObject({ ok: false, erro: ERRO_NOME_REPETIDO })
    expect(criarArea(c, 'reuniao', 'azul', 'minha-cccccccc')).toMatchObject({ ok: false, erro: ERRO_NOME_REPETIDO })
  })
  it('nome vazio, só espaço ou com 31 letras é recusado; emoji e HTML são aceitos como texto (EM1, EM3)', () => {
    for (const n of ['', '   ', 'x'.repeat(31)]) expect(conferirNome(padrao(), n)).toEqual({ ok: false, erro: ERRO_NOME_AREA })
    expect(conferirNome(padrao(), 'Violão 🎸 <b>')).toEqual({ ok: true, nome: 'Violão 🎸 <b>' })
  })
  it('nome de área apagada oferece trazer de volta, com o mesmo slug (CA367, EM4)', () => {
    const c = com(propria('minha-pppppppp', 'Curso de inglês', { apagada: true }))
    const n = conferirNome(c, 'curso de ingles')
    expect(n.ok === false && n.apagada?.slug).toBe('minha-pppppppp')
    const r = trazerDeVolta(c, 'minha-pppppppp')
    expect(r.ok && r.config.areas_proprias[0]).toEqual({ slug: 'minha-pppppppp', nome: 'Curso de inglês', cor: 'roxo', apagada: false })
  })
  it('gerar slug nunca repete um já guardado, nem de área apagada', () => {
    const seq = [...'aaaaaaaa', ...'bbbbbbbb'].map((ch) => 'abcdefghijklmnopqrstuvwxyz0123456789'.indexOf(ch) / 36 + 0.001)
    let i = 0
    expect(gerarSlugArea(com(propria('minha-aaaaaaaa', 'X', { apagada: true })), () => seq[i++])).toBe('minha-bbbbbbbb')
  })
  it('cor padrão: a primeira da paleta entre as menos usadas (CA362)', () => {
    expect(corPadraoPropria(padrao())).toBe('vermelho')
    expect(corPadraoPropria(com(propria('minha-aaaaaaaa', 'A', { cor: 'vermelho' }), propria('minha-bbbbbbbb', 'B', { cor: 'laranja' })))).toBe('amarelo')
    const r = mudarCorArea(com(propria('minha-aaaaaaaa', 'Igreja')), 'minha-aaaaaaaa', 'azul')
    expect(r.ok && infoArea(r.config, 'minha-aaaaaaaa').cor).toBe('var(--p-azul)')
  })
  it('limites de 30 ativas e 200 guardadas (CA363, EM5)', () => {
    const slug = (i: number) => `minha-${String(i).padStart(8, '0')}`
    const trinta = com(...Array.from({ length: 30 }, (_, i) => propria(slug(i), `Área ${i}`)))
    expect(criarArea(trinta, 'Outra', 'roxo', 'minha-zzzzzzzz')).toEqual({ ok: false, erro: ERRO_LIMITE_ATIVAS })
    const duzentas = com(...Array.from({ length: 200 }, (_, i) => propria(slug(i), `Área ${i}`, { apagada: true })))
    expect(criarArea(duzentas, 'Outra', 'roxo', 'minha-zzzzzzzz')).toEqual({ ok: false, erro: ERRO_LIMITE_GUARDADAS })
  })
  it('renomear pronta guarda em areas e não muda o slug; renomear própria mantém o slug (CA364, EM12)', () => {
    const r = renomearArea(padrao(), 'saude', 'Médico')
    expect(r.ok && r.config.areas.saude).toBe('Médico')
    expect(r.ok && infoArea(r.config, 'saude').nome).toBe('Médico')
    const p = renomearArea(com(propria('minha-aaaaaaaa', 'Igreja')), 'minha-aaaaaaaa', 'Igreja Batista')
    expect(p.ok && p.config.areas_proprias).toEqual([propria('minha-aaaaaaaa', 'Igreja Batista')])
    expect(renomearArea(padrao(), 'saude', 'Reunião')).toMatchObject({ ok: false, erro: ERRO_NOME_REPETIDO })
  })
  it('apagar só marca, guardando nome e cor; pronta não se apaga (CA365, RN342)', () => {
    const r = apagarArea(com(propria('minha-aaaaaaaa', 'Reunião de pais')), 'minha-aaaaaaaa')
    expect(r.ok && r.config.areas_proprias).toEqual([propria('minha-aaaaaaaa', 'Reunião de pais', { apagada: true })])
    expect(apagarArea(padrao(), 'saude').ok).toBe(false)
  })
})

describe('mais usadas (RN345)', () => {
  it('janela de 60 dias, desempate e complemento pela tabela (CA369)', () => {
    const goals = [
      ...Array.from({ length: 10 }, (_, i) => meta('2026-12-01', i + 1, 'trabalho')),
      ...Array.from({ length: 6 }, (_, i) => meta('2026-11-20', i + 1, 'saude')),
      ...Array.from({ length: 30 }, (_, i) => meta('2026-09-10', i + 1, 'treino')),
    ]
    const events = Array.from({ length: 4 }, () => evento('2026-12-05', 'reuniao'))
    expect(maisUsadas(padrao(), goals, events, HOJE).map((a) => a.slug)).toEqual(['trabalho', 'saude', 'reuniao', 'treino', 'dieta', 'sono'])
    expect(maisUsadas(padrao(), [], [], HOJE).map((a) => a.nome)).toEqual(['Treino', 'Dieta', 'Sono', 'Trabalho', 'Projeto pessoal', 'Estudo'])
  })
  it('série conta uma vez e área apagada não entra', () => {
    const c = com(propria('minha-aaaaaaaa', 'Igreja', { apagada: true }))
    const goals = [meta('2026-12-08', 1, 'minha-aaaaaaaa'), meta('2026-12-08', 2, 'minha-aaaaaaaa'), meta('2026-12-08', 3, 'lazer')]
    const serie = evento('2026-01-05', 'casa', { weekdays: [1, 3], until: null })
    expect(maisUsadas(c, goals, [serie], HOJE).slice(0, 2).map((a) => a.slug)).toEqual(['casa', 'lazer'])
  })
})

describe('até 6 metas por dia (RN329 a RN334)', () => {
  it('6 metas feitas valem 90 XP, cada uma na área dela, sem bônus de dia completo (CA355)', () => {
    const areas = ['trabalho', 'saude', 'reuniao', 'minha-aaaaaaaa', 'comunidade', 'leitura']
    const goals = areas.map((a, i) => meta(HOJE, i + 1, a, true))
    const ev = eventosXpDoDia({ day: HOJE, morning: null, night: null, goals, hasWeight: false, water: null })
    expect(ev).toHaveLength(6)
    expect(ev.every((e) => e.reason === 'goal_done')).toBe(true)
    expect(somaXp(ev)).toBe(6 * CONFIG.xp.goalDone)
    expect(ev.map((e) => e.area_slug)).toEqual(areas)
  })
  it('no teto diário, as 6 metas entram só até 400 (CA356, EM8)', () => {
    const checkin = { id: `${HOJE}:night`, day: HOJE, kind: 'night' as const, sleep_hours: null, sleep_quality: null, energy: null, workout_status: 'done' as const, diet_score: 3 as const, created_at: '', updated_at: '' }
    const goals = Array.from({ length: 6 }, (_, i) => meta(HOJE, i + 1, 'trabalho', true))
    const comMetas = eventosXpDoDia({ day: HOJE, morning: null, night: checkin, goals, hasWeight: true, water: null })
    expect(somaXp(comMetas)).toBe(10 + 5 + 90 + 30 + 15)
    const extra = { aportes: 1, metasConcluidas: ['a', 'b', 'c', 'd', 'e', 'f'] }
    expect(somaXp(eventosXpDoDia({ day: HOJE, morning: null, night: checkin, goals: [], hasWeight: true, water: null, ...extra }))).toBe(375)
    expect(somaXp(eventosXpDoDia({ day: HOJE, morning: null, night: checkin, goals, hasWeight: true, water: null, ...extra }))).toBe(400)
  })
  it('xpPorArea soma por qualquer slug, inclusive desconhecido, e sem área em "geral" (RN348)', () => {
    const r = xpPorArea([
      { id: '1', day: HOJE, area_slug: 'minha-zz99zz99', points: 15, reason: 'goal_done', source_id: 'x' },
      { id: '2', day: HOJE, area_slug: 'reuniao', points: 15, reason: 'goal_done', source_id: 'y' },
      { id: '3', day: HOJE, area_slug: null, points: 10, reason: 'checkin_morning', source_id: HOJE },
    ])
    expect(r).toEqual({ geral: 10, 'minha-zz99zz99': 15, reuniao: 15 })
  })
  it('linhas da manhã: 3 de início, até a última preenchida, no máximo 6 (RN330)', () => {
    const linha = (title: string) => ({ title, area_slug: 'trabalho' })
    expect(linhasVisiveis([])).toBe(3)
    expect(linhasVisiveis(['a', '', '', '', 'e', ''].map(linha))).toBe(5)
    expect(linhasVisiveis(['a', 'b', 'c', 'd', 'e', 'f'].map(linha))).toBe(6)
  })
  it('repetir 5 metas de ontem preenche as posições 1 a 5, criando linhas (CA353)', () => {
    const ontem = Array.from({ length: 5 }, (_, i) => meta('2026-12-08', i + 1, i === 4 ? 'saude' : 'trabalho'))
    const vazias = [0, 1, 2].map(() => ({ title: '', area_slug: 'trabalho' }))
    const r = preencherVazias(vazias, metasDeOntem(ontem, HOJE))
    expect(r.map((m) => m.title)).toEqual(['Meta 1', 'Meta 2', 'Meta 3', 'Meta 4', 'Meta 5'])
    expect(r[4].area_slug).toBe('saude')
    // com 6 preenchidas, nada é trocado (EM7)
    const cheias = Array.from({ length: 6 }, (_, i) => ({ title: `X${i}`, area_slug: 'trabalho' }))
    expect(preencherVazias(cheias, [{ title: 'Nova', area_slug: 'lazer' }])).toEqual(cheias)
  })
})

describe('backup e configuração no formato 6 (RN349, RN350)', () => {
  const backup = (schema_version: number, goals: unknown[], configuracao: unknown = padrao()) => ({
    app: 'missao-diaria', schema_version, exported_at: '2026-12-09T10:00:00.000Z', configuracao,
    tabelas: { checkins: [], goals, weights: [], expenses: [], water_logs: [], xp_events: [], rest_days: [], savings_deposits: [], fixed_removals: [], events: [] },
  })
  it('backup 6 aceita posição 6 e área própria; posição 7 e área fora do formato são recusadas (CA358, CA374)', () => {
    expect(CONFIG.schemaVersion).toBe(6)
    const cfg = com(propria('minha-aaaaaaaa', 'Igreja'))
    const r = validarBackup(backup(6, [meta(HOJE, 6, 'minha-aaaaaaaa'), meta(HOJE, 1, 'minha-zz99zz99')], cfg))
    expect(r.ok && r.tabelas.goals?.map((g) => g.position)).toEqual([6, 1])
    expect(r.ok && r.configuracao?.areas_proprias).toEqual(cfg.areas_proprias)
    expect(validarBackup(backup(6, [meta(HOJE, 7, 'trabalho')])).ok).toBe(false)
    expect(validarBackup(backup(6, [meta(HOJE, 1, 'Reunião!')])).ok).toBe(false)
  })
  it('backup 5 com 3 metas importa sem erro; versão 7 é recusada como mais nova (EM15, EM16)', () => {
    const cinco = { ...padrao() } as Record<string, unknown>
    delete cinco.areas_proprias
    const r = validarBackup(backup(5, [1, 2, 3].map((p) => meta(HOJE, p, 'treino')), cinco))
    expect(r.ok && r.configuracao?.areas_proprias).toEqual([])
    expect(validarBackup(backup(7, []))).toMatchObject({ ok: false, erro: expect.stringContaining('versão mais nova') })
  })
  it('configuração: 20 chaves em areas, areas_proprias validadas e área "pet" recusada (CA373, EM19)', () => {
    const arq = { app: 'missao-diaria', tipo: 'configuracao', versao: 2 }
    expect(validarArquivoConfiguracao({ ...arq, areas: { reuniao: 'Reuniões', saude: 'Médico' } }).ok).toBe(true)
    expect(validarArquivoConfiguracao({ ...arq, areas: { pet: 'Pet' } })).toEqual({ ok: false, erro: expect.stringContaining('Área "pet" desconhecida. Use') })
    const ok = validarArquivoConfiguracao({ ...arq, areas_proprias: [{ slug: 'minha-k3f9q2ab', nome: 'Violão', cor: 'roxo' }] })
    expect(ok.ok && ok.config.areas_proprias).toEqual([{ slug: 'minha-k3f9q2ab', nome: 'Violão', cor: 'roxo', apagada: false }])
    for (const ruim of [
      [{ slug: 'violao', nome: 'Violão', cor: 'roxo' }],
      [{ slug: 'minha-k3f9q2ab', nome: 'Violão', cor: 'dourado' }],
      [{ slug: 'minha-k3f9q2ab', nome: '', cor: 'roxo' }],
      [{ slug: 'minha-k3f9q2ab', nome: 'Saúde', cor: 'roxo' }],
      [{ slug: 'minha-k3f9q2ab', nome: 'A', cor: 'roxo' }, { slug: 'minha-k3f9q2ab', nome: 'B', cor: 'roxo' }],
    ]) expect(validarArquivoConfiguracao({ ...arq, areas_proprias: ruim }).ok).toBe(false)
  })
  it('meta sugerida com área própria apagada: o arquivo é recusado, mas a configuração guardada continua válida (EM21)', () => {
    const bruto = {
      app: 'missao-diaria', tipo: 'configuracao', versao: 2,
      areas_proprias: [{ slug: 'minha-k3f9q2ab', nome: 'Violão', cor: 'roxo', apagada: true }],
      metas_sugeridas: [{ titulo: 'Treinar', area: 'treino' }, { titulo: 'Ler', area: 'leitura' }, { titulo: 'Tocar', area: 'minha-k3f9q2ab' }],
    }
    expect(validarArquivoConfiguracao(bruto)).toEqual({ ok: false, erro: 'A meta sugerida 3 precisa de "titulo" e de uma "area" conhecida.' })
    expect(validarPersonalizacao(bruto).ok).toBe(true)
  })
})
