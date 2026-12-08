import { describe, expect, it } from 'vitest'
import { diaLogico, minutosDoDiaLogico, segundaDaSemana, somarDias } from './datas'
import { metaSono, xpSono } from './sono'
import { addMeioCopo, alternarGarrafa, aguaVazia, desfazerMeioCopo, podeAddMeioCopo, textoAgua, totalAgua, xpAgua } from './agua'
import { lerPeso, mediaMovel7, precisaConfirmarPeso } from './peso'
import { lerReais } from './dinheiro'
import { eventosXpDoDia, limiteNivel, nivelDoXp, somaXp, type EntradaXpDia } from './xp'
import { calcularSequencia } from './sequencia'
import { backupAtrasado, montarBackup, validarBackup } from './backup'
import type { Checkin, DayGoal, TabelasApp } from './tipos'

const vazio: TabelasApp = { checkins: [], goals: [], weights: [], expenses: [], water_logs: [], xp_events: [], rest_days: [], savings_deposits: [], fixed_removals: [], events: [] }

describe('virada do dia (RN6, CA8)', () => {
  it('00h30 de terça conta para segunda', () => {
    expect(diaLogico(new Date('2026-12-08T03:30:00Z'))).toBe('2026-12-07') // 00:30 em São Paulo
  })
  it('depois das 4h já é o dia novo', () => {
    expect(diaLogico(new Date('2026-12-08T07:05:00Z'))).toBe('2026-12-08') // 04:05
    expect(diaLogico(new Date('2026-12-08T06:59:00Z'))).toBe('2026-12-07') // 03:59
  })
  it('minutos contam desde as 4h', () => {
    expect(minutosDoDiaLogico(new Date('2026-12-07T15:20:00Z'))).toBe(8 * 60 + 20) // 12:20 local
  })
  it('semana começa na segunda', () => {
    expect(segundaDaSemana('2026-12-13')).toBe('2026-12-07')
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01')
  })
})

describe('sono por tipo de dia (RN23 a RN25, CA35 a CA40)', () => {
  it('meta de 8 h em dia útil e 9 h no fim de semana', () => {
    expect(metaSono('2026-12-07')).toBe(8) // segunda
    expect(metaSono('2026-12-09')).toBe(8) // quarta
    expect(metaSono('2026-12-12')).toBe(9) // sábado
    expect(metaSono('2026-12-13')).toBe(9) // domingo
  })
  it('XP de sono: 10, 5 ou 0 contra a meta do dia', () => {
    expect(xpSono(8, 8)).toBe(10)
    expect(xpSono(7, 8)).toBe(5)
    expect(xpSono(6, 8)).toBe(0)
    expect(xpSono(8, 9)).toBe(5)
    expect(xpSono(10, 9)).toBe(10)
    expect(xpSono(null, 8)).toBe(0)
  })
})

describe('água (RN26 a RN28, CA41 a CA45)', () => {
  it('garrafas somam e desmarcam 1,5 L', () => {
    let w = alternarGarrafa(aguaVazia(), 1)
    expect(totalAgua(w)).toBe(1500)
    w = alternarGarrafa(w, 2)
    expect(totalAgua(w)).toBe(3000)
    w = alternarGarrafa(w, 2)
    expect(totalAgua(w)).toBe(1500)
  })
  it('meio copo, desfazer e teto de 6 L', () => {
    let w = alternarGarrafa(alternarGarrafa(aguaVazia(), 1), 2)
    w = addMeioCopo(addMeioCopo(w))
    expect(textoAgua(totalAgua(w))).toBe('3,5 L de 3 L, acima da meta')
    w = desfazerMeioCopo(w)
    expect(w.bottle1 && w.bottle2).toBe(true)
    expect(w.half_cups).toBe(1)
    for (let i = 0; i < 20; i++) w = addMeioCopo(w)
    expect(totalAgua(w)).toBe(6000)
    expect(podeAddMeioCopo(w)).toBe(false)
    expect(desfazerMeioCopo(aguaVazia()).half_cups).toBe(0)
  })
  it('XP de água vale 20 uma vez e some ao cair abaixo da meta', () => {
    const cheio = alternarGarrafa(alternarGarrafa(aguaVazia(), 1), 2)
    const base = { day: '2026-12-07', morning: null, night: null, goals: [], hasWeight: false }
    const agua = (e: typeof cheio) => ({ day: base.day, ...e, total_ml: totalAgua(e), xp_granted: false, updated_at: `${base.day}T12:00:00.000Z` })
    expect(xpAgua(cheio)).toBe(20)
    expect(xpAgua(addMeioCopo(cheio))).toBe(20)
    expect(xpAgua(alternarGarrafa(cheio, 2))).toBe(0)
    const a = eventosXpDoDia({ ...base, water: agua(cheio) })
    const b = eventosXpDoDia({ ...base, water: agua(cheio) })
    expect(somaXp(a)).toBe(20)
    expect(b).toEqual(a) // regravar não duplica
  })
})

describe('peso (RN3, CA4, CA5)', () => {
  it('aceita vírgula e ponto, uma casa decimal', () => {
    expect(lerPeso('84,2')).toEqual({ ok: true, kg: 84.2 })
    expect(lerPeso('84.2')).toEqual({ ok: true, kg: 84.2 })
    expect(lerPeso('84,26')).toEqual({ ok: true, kg: 84.3 })
  })
  it('recusa fora de 30 a 300 e texto', () => {
    expect(lerPeso('29,9').ok).toBe(false)
    expect(lerPeso('300,1').ok).toBe(false)
    expect(lerPeso('abc').ok).toBe(false)
    expect(lerPeso('').ok).toBe(false)
  })
  it('pede confirmação com variação acima de 3 kg', () => {
    expect(precisaConfirmarPeso(88, 84)).toBe(true)
    expect(precisaConfirmarPeso(87, 84)).toBe(false)
    expect(precisaConfirmarPeso(88, null)).toBe(false)
  })
  it('média móvel de 7 dias usa só os dias com dado (CA23)', () => {
    const m = mediaMovel7([
      { dia: '2026-12-01', kg: 80 },
      { dia: '2026-12-05', kg: 82 },
      { dia: '2026-12-20', kg: 79 },
    ])
    expect(m.map((p) => p.kg)).toEqual([80, 81, 79])
  })
})

describe('gastos em centavos (RN5, CA7)', () => {
  it('normaliza formatos', () => {
    expect(lerReais('1.234,56')).toEqual({ ok: true, cents: 123456 })
    expect(lerReais('R$ 20')).toEqual({ ok: true, cents: 2000 })
    expect(lerReais('12,5')).toEqual({ ok: true, cents: 1250 })
    expect(lerReais('1.234')).toEqual({ ok: true, cents: 123400 })
  })
  it('recusa zero, negativo, texto e acima do máximo', () => {
    expect(lerReais('0').ok).toBe(false)
    expect(lerReais('-5').ok).toBe(false)
    expect(lerReais('abc').ok).toBe(false)
    expect(lerReais('100.000,00').ok).toBe(false)
  })
})

const noite = (extra: Partial<Checkin> = {}): Checkin => ({
  id: '2026-12-07:night', day: '2026-12-07', kind: 'night', sleep_hours: null, sleep_quality: null, energy: null,
  workout_status: null, diet_score: null, created_at: '', updated_at: '', ...extra,
})
const goal = (pos: 1 | 2 | 3, done: boolean): DayGoal => ({
  id: `2026-12-07:${pos}`, day: '2026-12-07', position: pos, title: 'x', area_slug: 'trabalho', done, updated_at: '',
})

describe('XP do dia (RN9, CA12, CA13)', () => {
  it('2 check-ins, 3 metas, treino e dieta 3 somam 110', () => {
    const e: EntradaXpDia = {
      day: '2026-12-07',
      morning: noite({ kind: 'morning', id: '2026-12-07:morning' }),
      night: noite({ workout_status: 'done', diet_score: 3 }),
      goals: [goal(1, true), goal(2, true), goal(3, true)],
      hasWeight: false,
      water: null,
    }
    expect(somaXp(eventosXpDoDia(e))).toBe(110)
  })
  it('dieta nota 2 vale 8 e sono entra no XP da manhã', () => {
    const e: EntradaXpDia = {
      day: '2026-12-07', morning: noite({ kind: 'morning', sleep_hours: 8 }), night: noite({ diet_score: 2 }),
      goals: [], hasWeight: true, water: null,
    }
    expect(somaXp(eventosXpDoDia(e))).toBe(10 + 10 + 10 + 5 + 8)
  })
  it('teto de 400 XP corta o excedente', () => {
    const goals = Array.from({ length: 3 }, (_, i) => goal((i + 1) as 1 | 2 | 3, true))
    const ev = eventosXpDoDia({
      day: '2026-12-07', morning: null, night: noite({ workout_status: 'done', diet_score: 3 }), goals, hasWeight: true, water: null,
    })
    expect(somaXp(ev)).toBeLessThanOrEqual(400)
    // força o teto com um valor artificial de metas repetidas
    const muitas = Array.from({ length: 40 }, (_, i) => ({ ...goal(1, true), id: `g${i}` }))
    expect(somaXp(eventosXpDoDia({ day: '2026-12-07', morning: null, night: null, goals: muitas, hasWeight: false, water: null }))).toBe(400)
  })
})

describe('nível (RN10, CA14)', () => {
  it('limites 100 x N^1,5 e nível nunca diminui com mais XP', () => {
    expect(limiteNivel(3)).toBe(520)
    expect(nivelDoXp(0).nivel).toBe(1)
    expect(nivelDoXp(520).nivel).toBe(3)
    expect(nivelDoXp(519).nivel).toBe(2)
    let ant = 0
    for (let xp = 0; xp < 3000; xp += 37) {
      const n = nivelDoXp(xp).nivel
      expect(n).toBeGreaterThanOrEqual(ant)
      ant = n
    }
  })
})

describe('sequência (RN11 a RN14, CA15 a CA19)', () => {
  const seq = (ativos: string[], hoje: string, folgas: string[] = []) =>
    calcularSequencia({ diasAtivos: new Set(ativos), diasFolga: new Set(folgas), hoje })
  it('um check-in basta para manter a sequência', () => {
    expect(seq(['2026-12-07', '2026-12-08'], '2026-12-08').atual).toBe(2)
  })
  it('domingo folga não quebra nem soma', () => {
    // sáb 12 ativo, dom 13 sem registro, seg 14 ativo
    expect(seq(['2026-12-11', '2026-12-12', '2026-12-14'], '2026-12-14').atual).toBe(3)
    expect(seq(['2026-12-11', '2026-12-12', '2026-12-14'], '2026-12-14').recorde).toBe(3)
  })
  it('folga declarada em dia útil também segura', () => {
    expect(seq(['2026-12-07', '2026-12-09'], '2026-12-09', ['2026-12-08']).atual).toBe(2)
  })
  it('7 dias seguidos dão 1 escudo, máximo 2', () => {
    const dias = Array.from({ length: 7 }, (_, i) => somarDias('2026-12-14', i)) // seg a dom
    expect(seq(dias, '2026-12-20').escudos).toBe(1)
    const vinte = Array.from({ length: 21 }, (_, i) => somarDias('2026-12-14', i))
    expect(seq(vinte, '2027-01-03').escudos).toBe(2)
  })
  it('dia perdido gasta escudo e mantém a sequência', () => {
    const dias = Array.from({ length: 7 }, (_, i) => somarDias('2026-12-14', i))
    const r = seq([...dias, '2026-12-22'], '2026-12-22') // 21 perdido? 21 é segunda ausente
    expect(r.escudos).toBe(0)
    expect(r.atual).toBe(8)
  })
  it('sem escudo a sequência zera e o recorde fica', () => {
    const r = seq(['2026-12-07', '2026-12-08', '2026-12-09'], '2026-12-12')
    expect(r.atual).toBe(0)
    expect(r.recorde).toBe(3)
  })
  it('hoje sem check-in ainda não quebra', () => {
    expect(seq(['2026-12-07'], '2026-12-08').atual).toBe(1)
  })
})

describe('backup (validação e aviso)', () => {
  const agora = new Date('2026-12-07T12:00:00Z')
  it('aceita um backup gerado pelo app', () => {
    const t: TabelasApp = { ...vazio, weights: [{ id: '2026-12-07:manual', day: '2026-12-07', weight_kg: 84.2, source: 'manual', measured_at: agora.toISOString(), updated_at: agora.toISOString() }] }
    const r = validarBackup(JSON.parse(JSON.stringify(montarBackup(t, agora))))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.contagem.weights).toBe(1)
  })
  it('recusa arquivo estranho, versão nova, tabela ausente e registro inválido', () => {
    expect(validarBackup({ foo: 1 }).ok).toBe(false)
    expect(validarBackup(null).ok).toBe(false)
    expect(validarBackup({ ...montarBackup(vazio, agora), schema_version: 99 }).ok).toBe(false)
    expect(validarBackup({ ...montarBackup(vazio, agora), schema_version: undefined }).ok).toBe(false)
    const semTabela = { ...montarBackup(vazio, agora), tabelas: { checkins: [] } }
    expect(validarBackup(semTabela).ok).toBe(false)
    const ruim = montarBackup({ ...vazio, weights: [{ id: 'a', day: '2026-12-07', weight_kg: 5, source: 'manual', measured_at: '', updated_at: '' }] }, agora)
    const r = validarBackup(ruim)
    expect(r.ok).toBe(false)
    const diaRuim = montarBackup({ ...vazio, rest_days: [{ day: '2026-13-45', updated_at: '' }] }, agora)
    expect(validarBackup(diaRuim).ok).toBe(false)
  })
  it('avisa quando o último export passou de 7 dias', () => {
    expect(backupAtrasado('2026-12-01T10:00:00Z', '2026-11-01', '2026-12-07')).toBe(false)
    expect(backupAtrasado('2026-11-29T10:00:00Z', '2026-11-01', '2026-12-07')).toBe(true)
    expect(backupAtrasado(null, '2026-11-20', '2026-12-07')).toBe(true)
    expect(backupAtrasado(null, null, '2026-12-07')).toBe(false)
  })
})
