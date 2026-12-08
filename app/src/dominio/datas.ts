import { CONFIG } from './config'

const MS_HORA = 3_600_000
const MS_DIA = 24 * MS_HORA

const fmtLocal = new Intl.DateTimeFormat('en-CA', {
  timeZone: CONFIG.timezone,
  hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

function partesLocais(d: Date) {
  const p = Object.fromEntries(fmtLocal.formatToParts(d).map((x) => [x.type, x.value]))
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute }
}

/** Dia lógico (YYYY-MM-DD) em America/Sao_Paulo; antes das 4h ainda vale o dia anterior (RN6). */
export function diaLogico(agora: Date, virada: number = CONFIG.rolloverHour): string {
  const l = partesLocais(agora)
  const ms = Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi) - virada * MS_HORA
  return new Date(ms).toISOString().slice(0, 10)
}

/** Minutos desde as 4h do dia lógico (0 a 1439). Serve para marcar a agenda. */
export function minutosDoDiaLogico(agora: Date, virada: number = CONFIG.rolloverHour): number {
  const l = partesLocais(agora)
  return (((l.h - virada) * 60 + l.mi) % 1440 + 1440) % 1440
}

/** Dia civil (00:00 a 24:00) e hora de relógio de parede em America/Sao_Paulo. A aba Agenda usa o dia civil, não o lógico (RN177). */
export function localDe(instante: Date): { dia: string; hora: string; minutos: number } {
  const l = partesLocais(instante)
  const dois = (n: number) => String(n).padStart(2, '0')
  return { dia: `${String(l.y).padStart(4, '0')}-${dois(l.mo)}-${dois(l.d)}`, hora: `${dois(l.h)}:${dois(l.mi)}`, minutos: l.h * 60 + l.mi }
}
export const diaCivil = (agora: Date): string => localDe(agora).dia

export function somarDias(dia: string, n: number): string {
  return new Date(Date.parse(`${dia}T00:00:00Z`) + n * MS_DIA).toISOString().slice(0, 10)
}

export function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / MS_DIA)
}

/** 0 = domingo ... 6 = sábado */
export function diaDaSemana(dia: string): number {
  return new Date(`${dia}T00:00:00Z`).getUTCDay()
}

/** Mesmo número de dia `n` meses depois (ou antes); quando o número não existe no mês de destino, o último dia dele (RN246). */
export function mudarMes(dia: string, n: number): string {
  const total = +dia.slice(0, 4) * 12 + (+dia.slice(5, 7) - 1) + n
  const ano = Math.floor(total / 12)
  const mes = total - ano * 12
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate()
  return `${String(ano).padStart(4, '0')}-${String(mes + 1).padStart(2, '0')}-${String(Math.min(+dia.slice(8, 10), ultimo)).padStart(2, '0')}`
}

export const ehFimDeSemana = (dia: string) => [0, 6].includes(diaDaSemana(dia))

export function segundaDaSemana(dia: string): string {
  const dow = diaDaSemana(dia)
  return somarDias(dia, -((dow + 6) % 7))
}

const NOMES_DIA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
const NOMES_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
export const nomeDia = (dia: string) => NOMES_DIA[diaDaSemana(dia)]
export const nomeMes = (dia: string) => NOMES_MES[+dia.slice(5, 7) - 1]
export const dataLonga = (dia: string) => `${nomeDia(dia)}, ${+dia.slice(8, 10)} de ${nomeMes(dia)}`
export const mesDe = (dia: string) => dia.slice(0, 7)
export const nomeDiaCurto = (dia: string) => NOMES_DIA[diaDaSemana(dia)].slice(0, 3).toLowerCase()
export const dataCompleta = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`
export const diaCurto = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`

export const ehDiaValido = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
  new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s

/** Hora local (0 a 23) em America/Sao_Paulo, para a saudação. */
export const horaLocal = (agora: Date): number => (Math.floor(minutosDoDiaLogico(agora) / 60) + CONFIG.rolloverHour) % 24
