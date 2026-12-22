import { describe, expect, it } from 'vitest'
import {
  categoriaProvavel, categoriasPorFrequencia, checkinPendente, gastosRepetidos, microfoneDoHoje, microfoneFlutuante, metasDeOntem, preencherVazias,
  rolarMicrofone, sonoInicial, type RolagemMicrofone,
} from './sugestoes'
import { eventosXpDoDia, somaXp } from './xp'
import type { Checkin, DayGoal, Expense } from './tipos'

const meta = (day: string, position: 1 | 2 | 3, title: string, area_slug: DayGoal['area_slug'] = 'trabalho'): DayGoal =>
  ({ id: `${day}:${position}`, day, position, title, area_slug, done: false, updated_at: `${day}T10:00:00Z` })
const gasto = (id: string, day: string, category: string, amount_cents: number, checkin_id: string | null = `${day}:night`): Expense =>
  ({ id, day, category, amount_cents, note: null, checkin_id, updated_at: `${day}T12:00:00.000Z` })
const manha = (day: string, sleep_hours: number | null): Checkin => ({
  id: `${day}:morning`, day, kind: 'morning', sleep_hours, sleep_quality: null, energy: null, workout_status: null, diet_score: null,
  created_at: `${day}T09:00:00Z`, updated_at: `${day}T09:00:00Z`,
})

describe('repetir metas de ontem (M2)', () => {
  it('pega o dia anterior com metas, na ordem das posições', () => {
    const goals = [meta('2026-12-04', 2, 'Inglês', 'estudo'), meta('2026-12-04', 1, 'Caminhar', 'treino'), meta('2026-12-05', 1, 'Velha')]
    // 06 não tem metas e as de hoje não contam: vale o dia 05
    expect(metasDeOntem([...goals, meta('2026-12-07', 1, 'Hoje')], '2026-12-07')).toEqual([{ title: 'Velha', area_slug: 'trabalho' }])
    expect(metasDeOntem(goals, '2026-12-05')).toEqual([{ title: 'Caminhar', area_slug: 'treino' }, { title: 'Inglês', area_slug: 'estudo' }])
    expect(metasDeOntem(goals, '2026-12-04')).toEqual([])
  })
  it('para em 7 dias', () => {
    expect(metasDeOntem([meta('2026-11-29', 1, 'Antiga')], '2026-12-07')).toEqual([])
    expect(metasDeOntem([meta('2026-11-30', 1, 'No limite')], '2026-12-07')).toHaveLength(1)
  })
  it('preenche só os campos vazios, sem repetir o que já está escrito', () => {
    const atuais = [{ title: 'Inglês', area_slug: 'estudo' as const }, { title: '', area_slug: 'trabalho' as const }, { title: ' ', area_slug: 'trabalho' as const }]
    const origem = [{ title: 'Caminhar', area_slug: 'treino' as const }, { title: 'Inglês', area_slug: 'estudo' as const }]
    expect(preencherVazias(atuais, origem)).toEqual([atuais[0], { title: 'Caminhar', area_slug: 'treino' }, atuais[2]])
  })
})

describe('gastos da noite (M3)', () => {
  const hoje = '2026-12-07'
  const lista = [
    gasto('a', '2026-12-03', 'Transporte', 1000), gasto('b', '2026-12-04', 'Transporte', 1000), gasto('c', '2026-12-05', 'Transporte', 1000),
    gasto('d', '2026-12-04', 'Mercado', 5000), gasto('e', '2026-12-05', 'Mercado', 5000),
    gasto('f', '2026-12-05', 'Lazer', 2390),
    gasto('fixo:2026-12:x', '2026-12-05', 'Assinaturas', 2990, null), gasto('fixo:2026-11:x', '2026-11-05', 'Assinaturas', 2990, null),
    gasto('g', '2026-11-01', 'Saúde', 700), gasto('h', '2026-11-02', 'Saúde', 700), gasto('i', '2026-11-03', 'Saúde', 700), // fora dos 30 dias
  ]
  it('ordena categorias pela frequência dos últimos 30 dias, empate na ordem padrão', () => {
    expect(categoriasPorFrequencia(lista, hoje).slice(0, 4)).toEqual(['Transporte', 'Mercado', 'Lazer', 'Moradia'])
  })
  it('sem histórico mantém a ordem padrão (Mercado vira a segunda, Moradia a primeira)', () => {
    expect(categoriasPorFrequencia([], hoje)[0]).toBe('Moradia')
    expect(categoriasPorFrequencia([], hoje)).toHaveLength(9)
  })
  it('categoria inicial é a mais usada; sem histórico, Mercado', () => {
    expect(categoriaProvavel(lista, hoje)).toBe('Transporte')
    expect(categoriaProvavel(lista.slice(6), hoje)).toBe('Mercado') // só fixos e gastos antigos
  })
  it('repetidos: pares com 2 ou mais ocorrências, sem fixos e sem o que passou de 30 dias', () => {
    expect(gastosRepetidos(lista, hoje)).toEqual([
      { category: 'Transporte', amount_cents: 1000, vezes: 3 }, { category: 'Mercado', amount_cents: 5000, vezes: 2 },
    ])
    expect(gastosRepetidos(lista.slice(0, 1), hoje)).toEqual([])
  })
  it('no máximo 4 pares', () => {
    const muitos = ['A', 'B', 'C', 'D', 'E'].flatMap((c, i) => [gasto(`${c}1`, '2026-12-05', c, 100 + i), gasto(`${c}2`, '2026-12-06', c, 100 + i)])
    expect(gastosRepetidos(muitos, hoje)).toHaveLength(4)
  })
})

describe('sono inicial e XP do sono (M7)', () => {
  it('usa a mediana dos últimos 7 registros do mesmo tipo de dia, em meia hora', () => {
    // segunda 7/12; dias úteis anteriores com 7 h, 7 h, 6,5 h e 8 h; o sábado com 10 h não entra
    const cks = [manha('2026-12-01', 7), manha('2026-12-02', 7), manha('2026-12-03', 6.5), manha('2026-12-04', 8), manha('2026-12-05', 10), manha('2026-12-06', null)]
    expect(sonoInicial(cks, '2026-12-07')).toBe(7)
    expect(sonoInicial([manha('2026-12-03', 6.5), manha('2026-12-04', 7)], '2026-12-07')).toBe(7) // 6,75 arredonda para 7
    expect(sonoInicial(cks, '2026-12-12')).toBe(10) // sábado usa o fim de semana
  })
  it('só os 7 mais recentes contam', () => {
    const dias = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']
    const cks = dias.map((d, i) => manha(d, i < 3 ? 5 : 8))
    expect(sonoInicial(cks, '2026-12-07')).toBe(8)
  })
  it('sem histórico usa a meta; com check-in do dia, o valor gravado (mesmo vazio)', () => {
    expect(sonoInicial([], '2026-12-07')).toBe(8)
    expect(sonoInicial([], '2026-12-12')).toBe(9)
    expect(sonoInicial([manha('2026-12-07', null), manha('2026-12-04', 7)], '2026-12-07')).toBeNull()
  })
  it('a regra de XP não muda: o habitual abaixo da meta rende menos que a meta', () => {
    const dia = '2026-12-07'
    const xp = (h: number | null) => somaXp(eventosXpDoDia({ day: dia, morning: manha(dia, h), night: null, goals: [], hasWeight: false, water: null }))
    const habitual = sonoInicial([manha('2026-12-04', 7), manha('2026-12-03', 7)], dia)
    expect(xp(habitual)).toBe(15) // 10 do check-in + 5 de sono (7 h contra a meta de 8 h)
    expect(xp(8)).toBe(20)
    expect(xp(null)).toBe(10)
  })
})

describe('barra do check-in pendente (M1)', () => {
  it('manhã pendente de dia; noite a partir das 18h e antes das 4h', () => {
    expect(checkinPendente(false, false, 7)).toBe('manha')
    expect(checkinPendente(true, false, 12)).toBeNull()
    expect(checkinPendente(true, false, 18)).toBe('noite')
    expect(checkinPendente(false, false, 21)).toBe('noite')
    expect(checkinPendente(true, false, 2)).toBe('noite')
    expect(checkinPendente(false, true, 22)).toBe('manha')
    expect(checkinPendente(true, true, 22)).toBeNull()
  })
})

describe('microfone do Hoje (RN257 a RN264)', () => {
  it('segue o check-in pendente, com o nome acessível de cada um', () => {
    expect(microfoneDoHoje('manha', 'ativa', true)).toEqual({ destino: 'manha', nome: 'Falar o check-in da manhã', semRede: false })
    expect(microfoneDoHoje('noite', 'ativa', true)).toEqual({ destino: 'noite', nome: 'Falar o check-in da noite', semRede: false })
  })
  it('aponta para o mesmo destino do botão em qualquer hora (RN258, RN264)', () => {
    const destino = (manhaFeita: boolean, noiteFeita: boolean, hora: number) =>
      microfoneDoHoje(checkinPendente(manhaFeita, noiteFeita, hora), 'ativa', true)?.destino ?? null
    expect(destino(false, false, 8)).toBe('manha')
    expect(destino(false, false, 19)).toBe('noite')
    expect(destino(false, true, 19)).toBe('manha')
    expect(destino(false, false, 2)).toBe('noite')
    expect(destino(true, false, 15)).toBeNull()
    expect(destino(true, false, 17)).toBeNull()
    expect(destino(true, false, 18)).toBe('noite')
    expect(destino(true, true, 20)).toBeNull()
  })
  it('não aparece sem chave nem com a chave recusada; aparece com a não testada (RN261)', () => {
    expect(microfoneDoHoje('manha', 'sem_chave', true)).toBeNull()
    expect(microfoneDoHoje('noite', 'recusada', true)).toBeNull()
    expect(microfoneDoHoje('manha', 'nao_testada', true)?.destino).toBe('manha')
  })
  it('sem internet continua lá, marcado e com o nome acrescido (RN262)', () => {
    expect(microfoneDoHoje('manha', 'ativa', false)).toEqual({ destino: 'manha', nome: 'Falar o check-in da manhã, sem internet', semRede: true })
    expect(microfoneDoHoje('noite', 'nao_testada', false)?.nome).toBe('Falar o check-in da noite, sem internet')
    expect(microfoneDoHoje(null, 'ativa', false)).toBeNull()
  })
})

describe('um microfone só por tela (H4.1)', () => {
  it('no Hoje com check-in pendente e o Falar ligado, abre o check-in', () => {
    expect(microfoneFlutuante('hoje', 'manha', 'ativa', true)).toEqual({ modo: 'checkin', destino: 'manha', nome: 'Falar o check-in da manhã', semRede: false })
    expect(microfoneFlutuante('hoje', 'noite', 'nao_testada', false)).toEqual({ modo: 'checkin', destino: 'noite', nome: 'Falar o check-in da noite, sem internet', semRede: true })
  })
  it('sem pendência, sem chave ou com a chave recusada, pergunta à IA', () => {
    expect(microfoneFlutuante('hoje', null, 'ativa', true)).toEqual({ modo: 'perguntar' })
    expect(microfoneFlutuante('hoje', 'manha', 'sem_chave', true)).toEqual({ modo: 'perguntar' })
    expect(microfoneFlutuante('hoje', 'noite', 'recusada', true)).toEqual({ modo: 'perguntar' })
  })
  it('nas outras abas de registros sempre pergunta; nos check-ins e em Ajustes não existe', () => {
    for (const tela of ['semana', 'agenda', 'gastos']) expect(microfoneFlutuante(tela, 'manha', 'ativa', true)).toEqual({ modo: 'perguntar' })
    for (const tela of ['manha', 'noite', 'ajustes']) expect(microfoneFlutuante(tela, 'manha', 'ativa', true)).toBeNull()
  })
})

describe('microfone flutuante ao rolar (E.1)', () => {
  const rolar = (ys: number[], inicio: RolagemMicrofone = { recolhido: false, ancora: 0 }) => ys.reduce(rolarMicrofone, inicio)
  it('sai ao descer além do limiar e volta ao subir', () => {
    expect(rolar([30, 60, 90, 120]).recolhido).toBe(true)
    expect(rolar([30, 60, 90, 120, 110]).recolhido).toBe(true)
    expect(rolar([30, 60, 90, 120, 90]).recolhido).toBe(false)
  })
  it('perto do topo fica sempre', () => {
    expect(rolar([40, 48]).recolhido).toBe(false)
    expect(rolar([200, 300, 20]).recolhido).toBe(false)
  })
  it('tremores pequenos não trocam o estado', () => {
    expect(rolar([210, 205, 215, 208], { recolhido: false, ancora: 200 }).recolhido).toBe(false)
    expect(rolar([200, 210, 205, 215, 208], { recolhido: true, ancora: 200 }).recolhido).toBe(true)
  })
})
