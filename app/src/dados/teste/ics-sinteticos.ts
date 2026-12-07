// Arquivos `.ics` sintéticos da spec da agenda (S1 a S4), só para os testes: títulos genéricos, nada de calendário real.
const CRLF = '\r\n'
const arquivo = (linhas: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Teste//Agenda//PT', ...linhas, 'END:VCALENDAR', ''].join(CRLF)
const evento = (linhas: string[]) => ['BEGIN:VEVENT', ...linhas, 'END:VEVENT']
const TZ = 'TZID=America/Sao_Paulo'
const FUSO = [
  'BEGIN:VTIMEZONE', 'TZID:America/Sao_Paulo', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:-0300', 'TZOFFSETTO:-0300', 'TZNAME:-03',
  'END:STANDARD', 'END:VTIMEZONE',
]

/** S1: série de segunda, quarta e sexta com `UNTIL` em UTC, vírgula escapada no título e um alarme com descrição própria. */
export const S1 = arquivo([
  'X-WR-CALNAME:Treino',
  ...FUSO,
  ...evento([
    'UID:s1@teste', `DTSTART;${TZ}:20261207T200000`, `DTEND;${TZ}:20261207T214500`, 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20270303T025959Z',
    'SUMMARY:Treino\\, parte A', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Lembrete', 'TRIGGER:-PT15M', 'END:VALARM',
  ]),
])

/** S2: série de sábado com duas datas excluídas e a descrição dobrada em duas linhas; mais um evento avulso. */
export const S2 = arquivo([
  ...FUSO,
  ...evento([
    'UID:s2-serie@teste', `DTSTART;${TZ}:20261212T090000`, `DTEND;${TZ}:20261212T100000`, 'RRULE:FREQ=WEEKLY;BYDAY=SA;UNTIL=20270303T025959Z',
    `EXDATE;${TZ}:20270109T090000`, `EXDATE;${TZ}:20270213T090000`, 'SUMMARY:Revisão da semana', 'DESCRIPTION:Separar o material antes e con', ' ferir a lista no final.',
  ]),
  ...evento(['UID:s2-avulso@teste', `DTSTART;${TZ}:20270109T090000`, `DTEND;${TZ}:20270109T110000`, 'SUMMARY:Oficina']),
])

/** S3: série que cruza a meia-noite, de domingo a quinta, e um evento pontual (fim igual ao início). */
export const S3 = arquivo([
  ...evento(['UID:s3-noite@teste', `DTSTART;${TZ}:20261207T223000`, `DTEND;${TZ}:20261208T064000`, 'RRULE:FREQ=WEEKLY;BYDAY=SU,MO,TU,WE,TH', 'SUMMARY:Sono']),
  ...evento(['UID:s3-pontual@teste', `DTSTART;${TZ}:20261208T080000`, `DTEND;${TZ}:20261208T080000`, 'SUMMARY:Remédio']),
])

/** S4: um dia inteiro, um mensal, um sem `UID` e um válido. */
export const S4 = arquivo([
  ...evento(['UID:s4-dia@teste', 'DTSTART;VALUE=DATE:20261225', 'DTEND;VALUE=DATE:20261226', 'SUMMARY:Feriado']),
  ...evento(['UID:s4-mensal@teste', `DTSTART;${TZ}:20261210T100000`, `DTEND;${TZ}:20261210T110000`, 'RRULE:FREQ=MONTHLY', 'SUMMARY:Fechamento']),
  ...evento([`DTSTART;${TZ}:20261211T100000`, `DTEND;${TZ}:20261211T110000`, 'SUMMARY:Sem identificador']),
  ...evento(['UID:s4-ok@teste', `DTSTART;${TZ}:20261212T140000`, `DTEND;${TZ}:20261212T150000`, 'SUMMARY:Consulta']),
])

export const bytesDe = (texto: string) => new TextEncoder().encode(texto)
/** Um `VCALENDAR` com um só evento, para os casos avulsos. */
export const umEvento = (linhas: string[]) => arquivo(evento(linhas))
