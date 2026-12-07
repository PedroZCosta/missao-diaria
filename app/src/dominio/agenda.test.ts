import { describe, expect, it } from 'vitest'
import {
  blocosDeHoje, comOcorrenciaAlterada, comOcorrenciaApagada, duracaoEntre, editarEvento, erroDosCampos, fimDe, inicioPadrao, lerEvento, marcar,
  mesmoEvento, nomeAcessivel, novoEvento, ocorrencias, primeiroDiaDaSerie, segmentosDoDia, textoDaSemana, textoHorario, textoRepeticao, tipoRepeticao,
  type CamposEvento,
} from './agenda'
import { CONFIG } from './config'
import { diaCivil, diaLogico, localDe, minutosDoDiaLogico, segundaDaSemana, somarDias } from './datas'
import type { AgendaEvent, ExcecaoEvento } from './tipos'

// Tudo fictício: títulos genéricos e datas da spec.
const CRIADO = '2026-12-07T12:00:00.000Z'
const campos = (c: Partial<CamposEvento> = {}): CamposEvento =>
  ({ title: 'Treino', area_slug: 'treino', day: '2026-12-07', start: '20:00', duration_min: 105, note: null, weekdays: [], until: null, ...c })
const evento = (c: Partial<CamposEvento> = {}, id = 'e1', exceptions: Record<string, ExcecaoEvento> = {}): AgendaEvent =>
  ({ ...novoEvento(id, campos(c), CRIADO), exceptions, updated_at: CRIADO })
/** Série da spec: segunda, quarta e sexta, de 07/12/2026 até 02/03/2027. */
const serie = (exceptions: Record<string, ExcecaoEvento> = {}) => evento({ weekdays: [1, 3, 5], until: '2027-03-02' }, 'serie', exceptions)
const dias = (lista: { day: string }[]) => lista.map((o) => o.day)

describe('validação única do registro (seção 6.2)', () => {
  const bom = { ...serie({ '2026-12-25': { deleted: true }, '2026-12-30': { deleted: false, day: '2026-12-31', start: '09:00', duration_min: 60, title: 'Treino', area_slug: 'treino', note: 'Trocado' } }) }
  it('aceita o exemplo da spec e devolve só os campos conhecidos, também dentro das exceções', () => {
    const sujo = { ...bom, campo_estranho: 1, exceptions: { ...bom.exceptions, '2026-12-25': { deleted: true, lixo: 'x' } } }
    const lido = lerEvento(sujo)
    expect(lido).toEqual(bom)
    expect(JSON.stringify(lido)).not.toContain('lixo')
  })
  it('recusa cada regra da tabela 6.1', () => {
    const ruins: Record<string, unknown>[] = [
      { id: '' }, { id: 'x'.repeat(101) }, { title: '' }, { title: ' Treino' }, { title: 'x'.repeat(81) }, { area_slug: 'lazer' }, { day: '2026-13-45' },
      { start: '24:00' }, { start: '9:00' }, { duration_min: 1440 }, { duration_min: 2000 }, { duration_min: -1 }, { duration_min: 1.5 }, { note: '' }, { note: 'x'.repeat(501) },
      { weekdays: [5, 1] }, { weekdays: [1, 1] }, { weekdays: [7] }, { weekdays: 'seg' }, { until: '2026-12-06' }, { until: 'amanhã' },
      { exceptions: { 'dia-ruim': { deleted: true } } }, { exceptions: { '2026-12-09': {} } }, { exceptions: { '2026-12-09': { deleted: false, day: '2026-12-09' } } },
      { exceptions: [] }, { ics_edited: true }, { ics_edited: 'sim' }, { ics_uid: 'u'.repeat(256) },
    ]
    for (const r of ruins) expect(lerEvento({ ...bom, ...r }), JSON.stringify(r).slice(0, 60)).toBeNull()
    for (const campo of ['id', 'title', 'area_slug', 'day', 'start', 'duration_min', 'note', 'weekdays', 'until', 'exceptions', 'ics_uid', 'ics_edited']) {
      const sem = Object.fromEntries(Object.entries(bom).filter(([k]) => k !== campo))
      expect(lerEvento(sem), `sem ${campo}`).toBeNull()
    }
    expect(lerEvento(null)).toBeNull()
    expect(lerEvento([bom])).toBeNull()
  })
  it('sem repetição, data final e exceções precisam estar vazias; o teto é de 400 exceções', () => {
    const unico = evento()
    expect(lerEvento(unico)).not.toBeNull()
    expect(lerEvento({ ...unico, until: '2027-01-01' })).toBeNull()
    expect(lerEvento({ ...unico, exceptions: { '2026-12-07': { deleted: true } } })).toBeNull()
    const muitas = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [somarDias('2026-12-07', i), { deleted: true }]))
    expect(lerEvento({ ...evento({ weekdays: [0, 1, 2, 3, 4, 5, 6] }), exceptions: muitas(400) })).not.toBeNull()
    expect(lerEvento({ ...evento({ weekdays: [0, 1, 2, 3, 4, 5, 6] }), exceptions: muitas(401) })).toBeNull()
  })
  it('tolera data de alteração ausente, data de criação ilegível e exceção órfã', () => {
    const semCarimbo = Object.fromEntries(Object.entries(bom).filter(([k]) => k !== 'updated_at'))
    expect(lerEvento(semCarimbo)).toEqual(semCarimbo)
    expect(lerEvento({ ...bom, created_at: 'ontem' })?.created_at).toBe(bom.updated_at)
    // 08/12 é terça, fora da série: fica guardada e é ignorada na expansão
    const orfa = { ...bom, exceptions: { '2026-12-08': { deleted: true } } }
    expect(lerEvento(orfa)?.exceptions).toEqual(orfa.exceptions)
  })
})

describe('expansão de recorrência e exceções (seção 6.3)', () => {
  it('série de seg, qua e sex até 02/03/2027 tem 37 ocorrências, a última em 01/03 (CA211, B5)', () => {
    const lista = ocorrencias([serie()], '2026-12-07', '2027-03-31')
    expect(lista).toHaveLength(37)
    expect(lista[0]).toMatchObject({ day: '2026-12-07', chave: '2026-12-07', start: '20:00', repete: true, alterada: false })
    expect(lista[36].day).toBe('2027-03-01')
    expect(ocorrencias([serie()], '2027-03-03', '2027-03-03')).toEqual([])
  })
  it('evento sem repetição aparece só no dia dele; série sem data final aparece em qualquer semana futura (B25)', () => {
    expect(dias(ocorrencias([evento()], '2026-12-01', '2026-12-31'))).toEqual(['2026-12-07'])
    expect(ocorrencias([evento()], '2026-12-08', '2026-12-31')).toEqual([])
    expect(dias(ocorrencias([evento({ weekdays: [1] })], '2030-01-07', '2030-01-13'))).toEqual(['2030-01-07'])
  })
  it('apagada some, alterada aparece com os dados e no dia da exceção, órfã é ignorada (RN192, CA215, B27)', () => {
    const s = serie({
      '2026-12-11': { deleted: true },
      '2026-12-09': { deleted: false, day: '2026-12-20', start: '18:00', duration_min: 60, title: 'Treino leve', area_slug: 'sono', note: null },
      '2026-12-08': { deleted: false, day: '2026-12-08', start: '07:00', duration_min: 30, title: 'Órfã', area_slug: 'treino', note: null },
    })
    expect(dias(ocorrencias([s], '2026-12-07', '2026-12-13'))).toEqual(['2026-12-07'])
    const destino = ocorrencias([s], '2026-12-14', '2026-12-20')
    expect(dias(destino)).toEqual(['2026-12-14', '2026-12-16', '2026-12-18', '2026-12-20'])
    expect(destino[3]).toMatchObject({ chave: '2026-12-09', start: '18:00', title: 'Treino leve', area_slug: 'sono', alterada: true, repete: true })
  })
  it('quem cruza a meia-noite aparece nos dois dias, inclusive a ocorrência de domingo na semana seguinte (B1, B2)', () => {
    const noite = evento({ title: 'Sono', start: '22:30', duration_min: 490, weekdays: [0, 1, 2, 3, 4] })
    expect(dias(ocorrencias([noite], '2026-12-08', '2026-12-08'))).toEqual(['2026-12-07', '2026-12-08'])
    // semana de 14 a 20/12: começa com a ocorrência do domingo 13, que termina na segunda
    expect(ocorrencias([noite], '2026-12-14', '2026-12-20')[0].day).toBe('2026-12-13')
    // sexta e sábado não são da série: o sábado só recebe a de quinta? não, a de quinta termina na sexta
    expect(ocorrencias([noite], '2026-12-12', '2026-12-12')).toEqual([])
  })
  it('evento pontual entra pelo início; o que termina à meia-noite não entra no dia seguinte (B3)', () => {
    const pontual = evento({ start: '00:00', duration_min: 0 })
    expect(ocorrencias([pontual], '2026-12-07', '2026-12-07')).toHaveLength(1)
    expect(ocorrencias([pontual], '2026-12-06', '2026-12-06')).toEqual([])
    const ateMeiaNoite = evento({ start: '23:00', duration_min: 60 })
    expect(ocorrencias([ateMeiaNoite], '2026-12-08', '2026-12-08')).toEqual([])
  })
  it('29/02, virada de ano e ordem por dia, hora e título (B36)', () => {
    const diario = evento({ day: '2027-12-30', weekdays: [0, 1, 2, 3, 4, 5, 6], start: '08:00', duration_min: 30 }, 'd')
    expect(dias(ocorrencias([diario], '2027-12-30', '2028-01-02'))).toEqual(['2027-12-30', '2027-12-31', '2028-01-01', '2028-01-02'])
    expect(dias(ocorrencias([diario], '2028-02-28', '2028-03-01'))).toEqual(['2028-02-28', '2028-02-29', '2028-03-01'])
    const a = evento({ title: 'B', start: '09:00' }, 'a')
    const b = evento({ title: 'A', start: '09:00' }, 'b')
    const c = evento({ title: 'C', start: '08:00' }, 'c')
    expect(ocorrencias([a, b, c], '2026-12-07', '2026-12-07').map((o) => o.title)).toEqual(['C', 'A', 'B'])
  })
  it('500 eventos, um deles com 400 exceções: uma semana em menos de 50 ms (CA246, RN235)', () => {
    const muitas: Record<string, ExcecaoEvento> = {}
    for (let i = 0; i < 400; i++) {
      const d = somarDias('2026-12-07', i)
      muitas[d] = i % 2 ? { deleted: true } : { deleted: false, day: somarDias(d, 1), start: '10:00', duration_min: 45, title: 'Alterado', area_slug: 'estudo', note: null }
    }
    const lista: AgendaEvent[] = [evento({ weekdays: [0, 1, 2, 3, 4, 5, 6] }, 'pesado', muitas)]
    for (let i = 1; i < 500; i++) lista.push(evento({ title: `Evento ${i}`, weekdays: i % 3 ? [1, 3, 5] : [], day: somarDias('2026-12-07', i % 7) }, `e${i}`))
    ocorrencias(lista, '2026-12-07', '2026-12-13') // aquece
    const t0 = performance.now()
    const r = ocorrencias(lista, '2026-12-07', '2026-12-13')
    expect(performance.now() - t0).toBeLessThan(50)
    expect(r.length).toBeGreaterThan(500)
  })
})

describe('criar e editar', () => {
  it('evento novo: sem repetição, sem exceções e sem origem em arquivo (CA201)', () => {
    expect(novoEvento('id-1', campos({ title: '  Reunião  ', area_slug: 'trabalho', note: '   ' }), CRIADO)).toEqual({
      id: 'id-1', title: 'Reunião', area_slug: 'trabalho', day: '2026-12-07', start: '20:00', duration_min: 105, note: null,
      weekdays: [], until: null, exceptions: {}, ics_uid: null, ics_edited: false, created_at: CRIADO,
    })
  })
  it('fim antes do início vale como dia seguinte, igual é pontual, e mudar o início mantém a duração (CA203, CA204)', () => {
    expect(duracaoEntre('22:30', '06:40')).toBe(490)
    expect(fimDe('22:30', 490)).toEqual({ hora: '06:40', diaSeguinte: true })
    expect(duracaoEntre('12:00', '12:00')).toBe(0)
    expect(fimDe('09:00', 60)).toEqual({ hora: '10:00', diaSeguinte: false })
    expect(fimDe('10:00', 60).hora).toBe('11:00')
  })
  it('padrões da folha: próxima hora cheia se o dia é hoje, senão 09:00 (CA206)', () => {
    expect(inicioPadrao('2026-12-07', '2026-12-07', 14 * 60 + 20)).toBe('15:00')
    expect(inicioPadrao('2026-12-08', '2026-12-07', 14 * 60 + 20)).toBe('09:00')
    expect(inicioPadrao('2026-12-07', '2026-12-07', 23 * 60 + 40)).toBe('23:00')
  })
  it('título vazio ou só com espaços não salva; data final antes do início tem mensagem (CA202, CA212)', () => {
    expect(erroDosCampos(campos({ title: '' }))).toBe('')
    expect(erroDosCampos(campos({ title: '   ' }))).toBe('')
    expect(erroDosCampos(campos())).toBeNull()
    expect(erroDosCampos(campos({ weekdays: [1], until: '2026-12-06' }))).toBe('A data final precisa ser igual ou depois do início.')
    // a data final é comparada com o primeiro dia da série, já ajustado
    expect(erroDosCampos(campos({ day: '2026-12-08', weekdays: [4], until: '2026-12-09' }))).toBe('A data final precisa ser igual ou depois do início.')
  })
  it('o dia da série passa a ser o primeiro dia da semana marcado, e os dias ficam em ordem (CA210, CA212)', () => {
    expect(primeiroDiaDaSerie('2026-12-08', [4])).toBe('2026-12-10')
    expect(novoEvento('x', campos({ day: '2026-12-08', weekdays: [4] }), CRIADO).day).toBe('2026-12-10')
    expect(novoEvento('x', campos({ weekdays: [5, 1, 3, 1] }), CRIADO).weekdays).toEqual([1, 3, 5])
    expect(tipoRepeticao([1, 2, 3, 4, 5])).toBe('uteis')
    expect(tipoRepeticao([0, 1, 2, 3, 4, 5, 6])).toBe('todo_dia')
    expect(tipoRepeticao([1, 3])).toBe('dias')
    expect(tipoRepeticao([])).toBe('nao')
  })
  it('"só este": grava a exceção na chave do dia original e some quando volta a ser igual à série (CA213, CA214)', () => {
    const s = serie()
    const base = { day: '2026-12-09', start: '20:00', duration_min: 105, title: 'Treino', area_slug: 'treino' as const, note: null }
    const r = comOcorrenciaAlterada(s, '2026-12-09', { ...base, start: '18:00' })
    if (!r.ok || !r.evento) throw new Error('era para gravar')
    expect(r.evento.exceptions['2026-12-09']).toEqual({ deleted: false, ...base, start: '18:00' })
    const semana = ocorrencias([r.evento], '2026-12-07', '2026-12-13')
    expect(semana.map((o) => `${o.day} ${o.start}`)).toEqual(['2026-12-07 20:00', '2026-12-09 18:00', '2026-12-11 20:00'])
    const volta = comOcorrenciaAlterada(r.evento, '2026-12-09', { ...base, title: ' Treino ' })
    expect(volta.ok && volta.evento?.exceptions).toEqual({})
  })
  it('"Editar todos": exceções continuam valendo, as órfãs saem, e "Não repete" zera tudo (CA217, CA218, B26)', () => {
    const s = serie({
      '2026-12-09': { deleted: false, day: '2026-12-09', start: '18:00', duration_min: 105, title: 'Treino', area_slug: 'treino', note: null },
      '2026-12-11': { deleted: true },
    })
    const renomeada = editarEvento(s, campos({ title: 'Academia', weekdays: [1, 3, 5], until: '2027-03-02' }))
    expect(renomeada).toMatchObject({ id: 'serie', created_at: CRIADO, title: 'Academia' })
    expect(ocorrencias([renomeada], '2026-12-07', '2026-12-14').map((o) => `${o.day} ${o.title}`))
      .toEqual(['2026-12-07 Academia', '2026-12-09 Treino', '2026-12-14 Academia'])
    const semQuarta = editarEvento(s, campos({ weekdays: [1, 5], until: '2027-03-02' }))
    expect(Object.keys(semQuarta.exceptions)).toEqual(['2026-12-11'])
    const unico = editarEvento(s, campos())
    expect(unico).toMatchObject({ weekdays: [], until: null, exceptions: {}, day: '2026-12-07' })
  })
  it('"apagar só este": exceção apagada; a última ocorrência de série com data final leva o registro inteiro (CA219, CA220, B28)', () => {
    const r = comOcorrenciaApagada(serie(), '2026-12-14')
    expect(r.ok && r.evento?.exceptions).toEqual({ '2026-12-14': { deleted: true } })
    const curta = evento({ weekdays: [1], until: '2026-12-14' }, 'curta', { '2026-12-07': { deleted: true } })
    expect(comOcorrenciaApagada(curta, '2026-12-14')).toEqual({ ok: true, evento: null })
    // ocorrência alterada ainda conta como ocorrência
    const comAlterada = evento({ weekdays: [1], until: '2026-12-14' }, 'c', { '2026-12-07': { deleted: false, day: '2026-12-08', start: '10:00', duration_min: 30, title: 'Treino', area_slug: 'treino', note: null } })
    expect(comOcorrenciaApagada(comAlterada, '2026-12-14')).toMatchObject({ ok: true, evento: { id: 'c' } })
    expect(comOcorrenciaApagada(evento({ weekdays: [1] }), '2026-12-07')).toMatchObject({ ok: true, evento: { id: 'e1' } })
  })
  it('a 401ª exceção é recusada, sem mudar o registro (CA221)', () => {
    const cheias = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [somarDias('2026-12-07', i), { deleted: true as const }]))
    const s = evento({ weekdays: [0, 1, 2, 3, 4, 5, 6] }, 'cheia', cheias)
    const outroDia = somarDias('2026-12-07', 400)
    expect(comOcorrenciaAlterada(s, outroDia, { day: outroDia, start: '07:00', duration_min: 10, title: 'Treino', area_slug: 'treino', note: null })).toEqual({ ok: false, erro: 'teto' })
    expect(comOcorrenciaApagada(s, outroDia)).toEqual({ ok: false, erro: 'teto' })
    // mexer numa chave que já existe continua valendo
    expect(comOcorrenciaAlterada(s, '2026-12-07', { day: '2026-12-07', start: '07:00', duration_min: 10, title: 'Treino', area_slug: 'treino', note: null }).ok).toBe(true)
  })
  it('evento importado alterado no app fica marcado como editado; o criado no app nunca (B11)', () => {
    const importado = { ...serie(), ics_uid: 'uid@teste' }
    expect(comOcorrenciaApagada(importado, '2026-12-14')).toMatchObject({ evento: { ics_edited: true } })
    expect(editarEvento(importado, campos({ title: 'Outro' })).ics_edited).toBe(true)
    expect(comOcorrenciaApagada(serie(), '2026-12-14')).toMatchObject({ evento: { ics_edited: false } })
  })
  it('compara o conteúdo sem olhar datas de criação nem a ordem das exceções', () => {
    const a = serie({ '2026-12-09': { deleted: true }, '2026-12-11': { deleted: true } })
    const b = { ...serie({ '2026-12-11': { deleted: true }, '2026-12-09': { deleted: true } }), created_at: 'x', updated_at: 'y' }
    expect(mesmoEvento(a, b)).toBe(true)
    expect(mesmoEvento(a, { ...b, start: '19:00' })).toBe(false)
    expect(mesmoEvento(a, { ...b, exceptions: {} })).toBe(false)
  })
})

describe('textos', () => {
  it('repetição por extenso (CA216, seção 7.5)', () => {
    expect(textoRepeticao([1, 3, 5], '2027-03-02')).toBe('Repete seg, qua e sex até 02/03/2027')
    expect(textoRepeticao([1, 2, 3, 4, 5], null)).toBe('Repete de segunda a sexta')
    expect(textoRepeticao([0, 1, 2, 3, 4, 5, 6], null)).toBe('Repete todo dia')
    expect(textoRepeticao([0, 6], null)).toBe('Repete sáb e dom')
    expect(textoRepeticao([2], null)).toBe('Repete ter')
    expect(textoRepeticao([], null)).toBe('')
  })
  it('horário, nome acessível e intervalo da semana (RN202, RN234)', () => {
    const [o] = ocorrencias([serie()], '2026-12-07', '2026-12-07')
    expect(textoHorario(o)).toBe('20:00 a 21:45')
    expect(textoHorario({ day: '2026-12-07', start: '22:30', duration_min: 490 })).toBe('22:30 a 06:40 de terça')
    expect(textoHorario({ day: '2026-12-07', start: '12:00', duration_min: 0 })).toBe('12:00')
    expect(nomeAcessivel(o, 'Treino')).toBe('Treino, segunda, 7 de dezembro, 20:00 a 21:45, área Treino, repete')
    expect(textoDaSemana('2026-12-07')).toBe('7 a 13 de dezembro de 2026')
    expect(textoDaSemana('2026-12-28')).toBe('28 de dezembro a 3 de janeiro de 2027')
  })
})

describe('dia civil, "Agora" e "Passou"', () => {
  it('à 01:00 de terça a Agenda está na terça e Hoje ainda na segunda; a semana começa na segunda (CA199, CA200)', () => {
    const umaDaManha = new Date('2026-12-08T04:00:00.000Z') // 01:00 em São Paulo
    expect(diaCivil(umaDaManha)).toBe('2026-12-08')
    expect(diaLogico(umaDaManha)).toBe('2026-12-07')
    expect(localDe(umaDaManha)).toEqual({ dia: '2026-12-08', hora: '01:00', minutos: 60 })
    expect(segundaDaSemana('2026-12-09')).toBe('2026-12-07')
    expect(somarDias(segundaDaSemana('2026-12-09'), 6)).toBe('2026-12-13')
  })
  it('visão de dia: quem veio de ontem aparece primeiro, e às 21:00 o das 20:00 está "Agora" (CA224)', () => {
    const noite = evento({ title: 'Sono', start: '22:30', duration_min: 490 }, 'n')
    const manha = evento({ title: 'Café', day: '2026-12-08', start: '07:00', duration_min: 30 }, 'm')
    const terca = marcar(ocorrencias([manha, noite], '2026-12-08', '2026-12-08'), '2026-12-08', null)
    expect(terca.map((o) => [o.title, o.ini < 0])).toEqual([['Sono', true], ['Café', false]])
    const segunda = marcar(ocorrencias([noite], '2026-12-07', '2026-12-07'), '2026-12-07', null)
    expect(segunda[0].fim).toBeGreaterThan(1440)
    const hoje = marcar(ocorrencias([evento({ title: 'Almoço', start: '12:00', duration_min: 60 }, 'a'), evento()], '2026-12-07', '2026-12-07'), '2026-12-07', 21 * 60)
    expect(hoje.map((o) => [o.title, o.passou, o.agora])).toEqual([['Almoço', true, false], ['Treino', false, true]])
  })
  it('Agenda de hoje usa a janela do dia lógico: o evento das 22:30 está "Agora" às 05:00 e "Passou" às 07:00 (CA239, RN208)', () => {
    const noite = evento({ title: 'Sono', start: '22:30', duration_min: 490, weekdays: [0, 1, 2, 3, 4] }, 'n')
    const pontual = evento({ title: 'Remédio', day: '2026-12-08', start: '08:00', duration_min: 0 }, 'p')
    const em = (iso: string) => {
      const agora = new Date(iso)
      return blocosDeHoje([noite, pontual], diaLogico(agora), minutosDoDiaLogico(agora) + CONFIG.rolloverHour * 60, CONFIG.rolloverHour)
    }
    const cinco = em('2026-12-08T08:00:00.000Z') // 05:00 de terça
    expect(cinco.map((o) => [o.title, o.start, o.day, o.passou, o.agora])).toEqual([
      ['Sono', '22:30', '2026-12-07', false, true], ['Remédio', '08:00', '2026-12-08', false, false], ['Sono', '22:30', '2026-12-08', false, false],
    ])
    expect(em('2026-12-08T10:00:00.000Z')[0]).toMatchObject({ title: 'Sono', passou: true, agora: false }) // 07:00
    // pontual conta 30 minutos: às 08:10 ainda é "Agora", às 08:30 passou
    expect(em('2026-12-08T11:10:00.000Z')[1]).toMatchObject({ title: 'Remédio', agora: true })
    expect(em('2026-12-08T11:30:00.000Z')[1]).toMatchObject({ title: 'Remédio', passou: true })
    // 01:00 de terça ainda é o dia lógico de segunda: o evento das 23:00 à 01:30 está "Agora" (B29)
    const tarde = evento({ title: 'Filme', start: '23:00', duration_min: 150 }, 'f')
    const uma = new Date('2026-12-08T04:00:00.000Z')
    expect(blocosDeHoje([tarde], diaLogico(uma), minutosDoDiaLogico(uma) + 240, 4)).toMatchObject([{ title: 'Filme', agora: true }])
    // nada na janela: lista vazia
    expect(blocosDeHoje([tarde], '2026-12-20', 600, 4)).toEqual([])
  })
})

describe('grade semanal: segmentos e faixas (CA226, seção 6.5)', () => {
  const dia = '2026-12-07'
  it('evento longo numa faixa e os dois curtos na faixa ao lado, um embaixo do outro', () => {
    const lista = ocorrencias([
      evento({ title: 'Longo', start: '09:00', duration_min: 180 }, 'a'),
      evento({ title: 'Curto 1', start: '09:30', duration_min: 30 }, 'b'),
      evento({ title: 'Curto 2', start: '10:00', duration_min: 30 }, 'c'),
      evento({ title: 'Sozinho', start: '15:00', duration_min: 60 }, 'd'),
    ], dia, dia)
    const segs = Object.fromEntries(segmentosDoDia(lista, dia).map((s) => [s.oc.title, [s.ini, s.fim, s.faixa, s.faixas]]))
    expect(segs).toEqual({ Longo: [540, 720, 0, 2], 'Curto 1': [570, 600, 1, 2], 'Curto 2': [600, 630, 1, 2], Sozinho: [900, 960, 0, 1] })
  })
  it('quem cruza a meia-noite vira dois pedaços, e o pontual ocupa a altura mínima sem esconder o vizinho', () => {
    const noite = ocorrencias([evento({ title: 'Sono', start: '22:30', duration_min: 490 }, 'n')], dia, somarDias(dia, 1))
    expect(segmentosDoDia(noite, dia).map((s) => [s.ini, s.fim])).toEqual([[1350, 1440]])
    expect(segmentosDoDia(noite, somarDias(dia, 1)).map((s) => [s.ini, s.fim])).toEqual([[0, 400]])
    expect(segmentosDoDia(noite, somarDias(dia, 2))).toEqual([])
    const pontuais = ocorrencias([evento({ title: 'A', start: '12:00', duration_min: 0 }, 'a'), evento({ title: 'B', start: '12:10', duration_min: 0 }, 'b')], dia, dia)
    expect(segmentosDoDia(pontuais, dia).map((s) => [s.ini, s.fim, s.faixa, s.faixas])).toEqual([[720, 720, 0, 2], [730, 730, 1, 2]])
  })
})
