import { describe, expect, it } from 'vitest'
import { bytesDe, S1, S2, S3, S4, umEvento } from '../dados/teste/ics-sinteticos'
import { ocorrencias, textoHorario } from './agenda'
import { idDoUid, lerIcs, LIMITES_ICS, registroDoIcs, situacaoDe, sugerirArea, type EventoIcs } from './ics'
import { AREAS, AREA_SLUGS, type AgendaEvent, type AreaBloco, type AreaSlug } from './tipos'

const CRIADO = '2026-12-07T12:00:00.000Z'
const NOMES = Object.fromEntries(AREA_SLUGS.map((s) => [s, AREAS[s].nome])) as Record<AreaSlug, string>
const TZ = 'TZID=America/Sao_Paulo'

function ler(texto: string) {
  const r = lerIcs(bytesDe(texto))
  if (!r.ok) throw new Error(`arquivo recusado: ${r.erro}`)
  return r
}
const registro = (e: EventoIcs, area: AreaBloco = 'treino', id = 'ics:teste'): AgendaEvent => ({ ...registroDoIcs(id, e, area, CRIADO), updated_at: CRIADO })
const dias = (e: EventoIcs, de: string, ate: string) => ocorrencias([registro(e)], de, ate).map((o) => o.day)
/** Lê um evento avulso e devolve o aceito, ou o motivo de ter ficado de fora. */
const avulso = (linhas: string[]) => {
  const r = ler(umEvento(['UID:avulso@teste', 'SUMMARY:Teste', ...linhas]))
  return r.eventos[0]?.campos ?? r.fora[0].motivo
}

describe('arquivos sintéticos da spec', () => {
  it('S1: série com UNTIL em UTC, título com vírgula escapada, sem o texto do alarme e sem evento em 1970 (CA228, R4)', () => {
    const r = ler(S1)
    expect(r.calendario).toBe('Treino')
    expect(r.fora).toEqual([])
    expect(r.eventos).toHaveLength(1)
    expect(r.eventos[0]).toEqual({
      uid: 's1@teste', outroFuso: false, exceptions: {},
      campos: { title: 'Treino, parte A', day: '2026-12-07', start: '20:00', duration_min: 105, note: null, weekdays: [1, 3, 5], until: '2027-03-02' },
    })
    expect(dias(r.eventos[0], '1970-01-01', '1970-12-31')).toEqual([])
    expect(dias(r.eventos[0], '2027-03-01', '2027-03-31')).toEqual(['2027-03-01'])
    expect(dias(r.eventos[0], '2026-12-07', '2027-03-31')).toHaveLength(37)
  })
  it('S2: datas excluídas, nota dobrada inteira e evento avulso, com CRLF e com LF (CA229)', () => {
    for (const texto of [S2, S2.replaceAll('\r\n', '\n')]) {
      const r = ler(texto)
      expect(r.eventos.map((e) => e.uid)).toEqual(['s2-serie@teste', 's2-avulso@teste'])
      const [serie, solto] = r.eventos
      expect(serie.exceptions).toEqual({ '2027-01-09': { deleted: true }, '2027-02-13': { deleted: true } })
      expect(dias(serie, '2027-01-01', '2027-01-17')).toEqual(['2027-01-02', '2027-01-16'])
      expect(dias(serie, '2027-02-13', '2027-02-13')).toEqual([])
      expect(serie.campos.note).toBe('Separar o material antes e conferir a lista no final.')
      expect(solto.campos).toMatchObject({ day: '2027-01-09', weekdays: [], until: null })
      expect(textoHorario(solto.campos)).toBe('09:00 a 11:00')
    }
  })
  it('S3: série que cruza a meia-noite e evento pontual', () => {
    const [noite, pontual] = ler(S3).eventos
    expect(noite.campos).toMatchObject({ day: '2026-12-07', start: '22:30', duration_min: 490, weekdays: [0, 1, 2, 3, 4], until: null })
    expect(pontual.campos).toMatchObject({ day: '2026-12-08', start: '08:00', duration_min: 0 })
  })
  it('S4: entra 1 e ficam 3 de fora, cada um com o motivo (CA209)', () => {
    const r = ler(S4)
    expect(r.eventos.map((e) => e.campos.title)).toEqual(['Consulta'])
    expect(r.fora).toEqual([
      { titulo: 'Feriado', motivo: 'dia inteiro' }, { titulo: 'Fechamento', motivo: 'repetição não suportada' }, { titulo: 'Sem identificador', motivo: 'sem identificador (UID)' },
    ])
  })
})

describe('data e hora (RN215, CA230)', () => {
  it('com Z converte para o fuso do app; com outro TZID vale a hora escrita e o evento fica marcado', () => {
    expect(avulso(['DTSTART:20261210T230000Z', 'DTEND:20261211T000000Z'])).toMatchObject({ day: '2026-12-10', start: '20:00', duration_min: 60 })
    // 01:30 UTC ainda é o dia anterior em São Paulo
    expect(avulso(['DTSTART:20261211T013000Z'])).toMatchObject({ day: '2026-12-10', start: '22:30', duration_min: 0 })
    const lisboa = ler(umEvento(['UID:l@teste', 'DTSTART;TZID=Europe/Lisbon:20261210T100000', 'DTEND;TZID=Europe/Lisbon:20261210T113000']))
    expect(lisboa.eventos[0]).toMatchObject({ outroFuso: true, campos: { day: '2026-12-10', start: '10:00', duration_min: 90 } })
    expect(ler(S1).eventos[0].outroFuso).toBe(false)
    // sem fuso e sem Z: hora de relógio de parede
    expect(avulso(['DTSTART:20261210T100000'])).toMatchObject({ start: '10:00' })
  })
  it('duração por DURATION, sem fim vira pontual, e os que não cabem ficam de fora com o motivo', () => {
    expect(avulso([`DTSTART;${TZ}:20261210T100000`, 'DURATION:PT1H30M'])).toMatchObject({ duration_min: 90 })
    expect(avulso([`DTSTART;${TZ}:20261210T100000`])).toMatchObject({ duration_min: 0 })
    expect(avulso([`DTSTART;${TZ}:20261210T100000`, `DTEND;${TZ}:20261210T090000`])).toBe('fim antes do início')
    expect(avulso([`DTSTART;${TZ}:20261210T100000`, `DTEND;${TZ}:20261211T100000`])).toBe('dura 24 horas ou mais')
    expect(avulso([`DTSTART;${TZ}:20261210T100000`, 'DURATION:P1D'])).toBe('dura 24 horas ou mais')
    expect(avulso(['DTSTART:ontem'])).toBe('sem data de início')
    expect(avulso(['DTEND:20261210T100000'])).toBe('sem data de início')
    expect(avulso(['DTSTART:20261210'])).toBe('dia inteiro')
    expect(avulso([`DTSTART;${TZ}:20261210T100000`, 'STATUS:CANCELLED'])).toBe('cancelado')
    expect(avulso([`DTSTART;${TZ}:20261210T100000`, `RECURRENCE-ID;${TZ}:20261210T100000`])).toBe('ocorrência alterada')
  })
})

describe('repetição (RN216, RN217, CA231)', () => {
  const regra = (rrule: string, inicio = '20261207T100000', mais: string[] = []) => avulso([`DTSTART;${TZ}:${inicio}`, `RRULE:${rrule}`, ...mais])
  it('diária com COUNT, semanal sem BYDAY e intervalo de duas semanas', () => {
    expect(regra('FREQ=DAILY;COUNT=5')).toMatchObject({ weekdays: [0, 1, 2, 3, 4, 5, 6], until: '2026-12-11', day: '2026-12-07' })
    expect(regra('FREQ=WEEKLY', '20261208T100000')).toMatchObject({ weekdays: [2], until: null })
    expect(regra('FREQ=WEEKLY;INTERVAL=2')).toBe('repetição não suportada')
    expect(regra('FREQ=WEEKLY;INTERVAL=1;WKST=MO;BYDAY=TU,TH')).toMatchObject({ weekdays: [2, 4], day: '2026-12-08' })
  })
  it('COUNT conta as ocorrências da série, não as semanas', () => {
    // seg, qua, sex a partir de 07/12: a 4ª é a segunda 14/12 e a 6ª é a sexta 18/12
    expect(regra('FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=4')).toMatchObject({ until: '2026-12-14' })
    expect(regra('FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=6')).toMatchObject({ until: '2026-12-18' })
    expect(regra('FREQ=WEEKLY;COUNT=1')).toMatchObject({ until: '2026-12-07' })
  })
  it('UNTIL só com data vale o dia; com hora, o dia só entra se a ocorrência começa até o instante', () => {
    expect(regra('FREQ=DAILY;UNTIL=20261220')).toMatchObject({ until: '2026-12-20' })
    // 12:59 UTC é 09:59 em São Paulo: a ocorrência das 10:00 do dia 20 não existe
    expect(regra('FREQ=DAILY;UNTIL=20261220T125959Z')).toMatchObject({ until: '2026-12-19' })
    expect(regra('FREQ=DAILY;UNTIL=20261220T130000Z')).toMatchObject({ until: '2026-12-20' })
  })
  it('o que a agenda não guarda fica de fora inteiro, nunca pela metade', () => {
    for (const r of ['FREQ=MONTHLY', 'FREQ=YEARLY', 'FREQ=WEEKLY;BYDAY=1MO', 'FREQ=WEEKLY;BYMONTH=1', 'FREQ=WEEKLY;BYSETPOS=1', 'FREQ=DAILY;COUNT=0', 'FREQ=DAILY;UNTIL=20261201', 'BYDAY=MO']) {
      expect(regra(r), r).toBe('repetição não suportada')
    }
    expect(regra('FREQ=WEEKLY', '20261207T100000', [`RDATE;${TZ}:20261209T100000`])).toBe('repetição não suportada')
    expect(regra('FREQ=WEEKLY', '20261207T100000', ['RRULE:FREQ=DAILY'])).toBe('repetição não suportada')
    expect(avulso([`DTSTART;${TZ}:20261207T100000`, `RDATE;${TZ}:20261209T100000`])).toBe('repetição não suportada')
  })
  it('data excluída fora da série é descartada em silêncio, e várias datas numa linha valem (RN218)', () => {
    const r = ler(umEvento(['UID:x@teste', `DTSTART;${TZ}:20261207T100000`, 'RRULE:FREQ=WEEKLY;BYDAY=MO', `EXDATE;${TZ}:20261214T100000,20261215T100000,20261221T100000`, 'EXDATE:20261228T130000Z']))
    expect(Object.keys(r.eventos[0].exceptions)).toEqual(['2026-12-14', '2026-12-21', '2026-12-28'])
  })
})

describe('formato do arquivo (RN212, RN213, RN222)', () => {
  it('aceita BOM, linhas em branco, nomes em minúsculas e dobra no meio de um caractere acentuado', () => {
    const texto = umEvento(['uid:b@teste', `dtstart;${TZ}:20261207T100000`, 'SUMMARY:Reunião'])
    const comBom = new Uint8Array([0xef, 0xbb, 0xbf, ...bytesDe(texto.replace('BEGIN:VEVENT', '\r\nBEGIN:VEVENT'))])
    const lido = lerIcs(comBom)
    expect(lido.ok && lido.eventos[0].campos.title).toBe('Reunião')
    // a dobra pode cair entre os dois bytes do "ã": só desdobrando em bytes o texto volta inteiro
    const bytes = bytesDe(texto)
    const corte = bytes.indexOf(0xc3) + 1
    const dobrado = new Uint8Array([...bytes.subarray(0, corte), 0x0d, 0x0a, 0x20, ...bytes.subarray(corte)])
    const r = lerIcs(dobrado)
    expect(r.ok && r.eventos[0].campos.title).toBe('Reunião')
  })
  it('título vazio vira "Sem título", o longo é cortado em 80 e a nota em 500', () => {
    const r = ler(umEvento(['UID:t@teste', `DTSTART;${TZ}:20261207T100000`, `DESCRIPTION:${'n'.repeat(600)}\\nfim`]))
    expect(r.eventos[0].campos.title).toBe('Sem título')
    expect(r.eventos[0].campos.note).toHaveLength(500)
    expect(ler(umEvento(['UID:l@teste', `DTSTART;${TZ}:20261207T100000`, `SUMMARY:${'t'.repeat(90)}`])).eventos[0].campos.title).toBe('t'.repeat(80))
    expect(ler(umEvento(['UID:q@teste', `DTSTART;${TZ}:20261207T100000`, 'SUMMARY:Linha 1\\nLinha 2\\; fim', 'DESCRIPTION:Um\\nDois'])).eventos[0].campos)
      .toMatchObject({ title: 'Linha 1 Linha 2; fim', note: 'Um\nDois' })
  })
  it('UID repetido no arquivo, ou em outro arquivo da mesma importação, entra uma vez só', () => {
    const duplo = S1.replace('END:VCALENDAR', ['BEGIN:VEVENT', 'UID:s1@teste', `DTSTART;${TZ}:20261208T100000`, 'SUMMARY:Cópia', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'))
    const r = ler(duplo)
    expect(r.eventos).toHaveLength(1)
    expect(r.fora).toEqual([{ titulo: 'Cópia', motivo: 'repetido no arquivo' }])
    const vistos = new Set<string>()
    lerIcs(bytesDe(S1), vistos)
    const segundo = lerIcs(bytesDe(S1), vistos)
    expect(segundo.ok && [segundo.eventos.length, segundo.fora[0].motivo]).toEqual([0, 'repetido no arquivo'])
  })
  it('recusa o arquivo inteiro: texto qualquer, calendário sem evento e mais de 500 eventos (CA236)', () => {
    expect(lerIcs(bytesDe('lista de compras\narroz\n'))).toEqual({ ok: false, erro: 'nao_calendario' })
    expect(lerIcs(new Uint8Array())).toEqual({ ok: false, erro: 'nao_calendario' })
    expect(lerIcs(bytesDe('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'))).toEqual({ ok: false, erro: 'sem_eventos' })
    // evento solto, fora de um calendário, não conta
    expect(lerIcs(bytesDe('BEGIN:VEVENT\r\nUID:x\r\nDTSTART:20261207T100000\r\nEND:VEVENT\r\n'))).toEqual({ ok: false, erro: 'nao_calendario' })
    const muitos = (n: number) => ['BEGIN:VCALENDAR', ...Array.from({ length: n }, (_, i) => `BEGIN:VEVENT\r\nUID:m${i}@teste\r\nDTSTART:20261207T100000\r\nEND:VEVENT`), 'END:VCALENDAR'].join('\r\n')
    expect(lerIcs(bytesDe(muitos(LIMITES_ICS.eventos + 1)))).toEqual({ ok: false, erro: 'eventos_demais' })
    const cheio = lerIcs(bytesDe(muitos(LIMITES_ICS.eventos)))
    expect(cheio.ok && cheio.eventos.length).toBe(500)
  })
})

describe('identificador, área sugerida e reimportação (RN219, RN220)', () => {
  it('o id sai do UID e é igual em qualquer aparelho (CA234)', async () => {
    const id = await idDoUid('s1@teste')
    expect(id).toMatch(/^ics:[0-9a-f]{32}$/)
    expect(await idDoUid('  s1@teste ')).toBe(id)
    expect(await idDoUid('s2@teste')).not.toBe(id)
  })
  it('sugere a área pelo nome do calendário ou do arquivo, sem depender de acento nem de caixa (CA235)', () => {
    expect(sugerirArea('Treino', NOMES)).toBe('treino')
    expect(sugerirArea('agenda-comunitaria', NOMES)).toBe('comunidade')
    expect(sugerirArea('Calendário SONO 2026', NOMES)).toBe('sono')
    expect(sugerirArea('Outra coisa', NOMES)).toBe('projeto')
    // área renomeada pelo usuário também serve de pista
    expect(sugerirArea('Corrida de rua', { ...NOMES, treino: 'Corrida' })).toBe('treino')
  })
  it('novo, igual, atualizado e mantido (CA232, CA233)', () => {
    const [e] = ler(S1).eventos
    expect(situacaoDe(e, 'treino', undefined, false)).toBe('novo')
    const gravado = registro(e)
    expect(situacaoDe(e, 'treino', gravado, false)).toBe('igual')
    expect(situacaoDe(e, 'estudo', gravado, false)).toBe('atualizado')
    const [as19] = ler(S1.replace('T200000', 'T190000')).eventos
    expect(as19.campos.start).toBe('19:00')
    expect(situacaoDe(as19, 'treino', gravado, false)).toBe('atualizado')
    const editado = { ...gravado, ics_edited: true, exceptions: { '2026-12-09': { deleted: true as const } } }
    expect(situacaoDe(as19, 'treino', editado, false)).toBe('mantido')
    expect(situacaoDe(as19, 'treino', editado, true)).toBe('atualizado')
    expect(registroDoIcs(gravado.id, as19, 'treino', gravado.created_at)).toMatchObject({ id: gravado.id, created_at: CRIADO, start: '19:00', exceptions: {}, ics_uid: 's1@teste', ics_edited: false })
  })
  it('evento do arquivo entra sem a marca de principal, e a marca do usuário não muda a situação (RN240, CA250)', () => {
    const [e] = ler(S1).eventos
    expect(registro(e).featured).toBe(false)
    const marcado = { ...registro(e), featured: true }
    expect(situacaoDe(e, 'treino', marcado, false)).toBe('igual')
    const [as19] = ler(S1.replace('T200000', 'T190000')).eventos
    expect(situacaoDe(as19, 'treino', marcado, false)).toBe('atualizado')
  })
})
