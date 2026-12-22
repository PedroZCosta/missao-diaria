// Sugestões derivadas na leitura dos dados que já existem (nada novo é gravado).
import { CATEGORIAS_GASTO } from './config'
import { ehFimDeSemana, somarDias } from './datas'
import { metaSono } from './sono'
import { MAX_METAS_DIA, type AreaId, type Checkin, type DayGoal, type Expense } from './tipos'

export interface MetaRascunho { title: string; area_slug: AreaId }

/** Metas do dia lógico anterior mais recente com metas, até 7 dias para trás (M2). Vazio se não houver. */
export function metasDeOntem(goals: DayGoal[], hoje: string): MetaRascunho[] {
  for (let i = 1; i <= 7; i++) {
    const dia = somarDias(hoje, -i)
    const doDia = goals.filter((g) => g.day === dia && g.title.trim()).sort((a, b) => a.position - b.position)
    if (doDia.length) return doDia.map((g) => ({ title: g.title, area_slug: g.area_slug }))
  }
  return []
}

/** Linhas do check-in da manhã (RN330): o maior entre 3 e a última posição preenchida, até 6. */
export const LINHAS_INICIAIS = 3
export const linhasVisiveis = (metas: MetaRascunho[]) => {
  let ultima = 0
  metas.forEach((m, i) => { if (m.title.trim()) ultima = i + 1 })
  return Math.min(MAX_METAS_DIA, Math.max(LINHAS_INICIAIS, ultima))
}

/**
 * Preenche só os campos vazios, na ordem, com as metas de origem que ainda não estão na lista; o que sobrar cria linhas novas,
 * até 6 (RN330). Nunca troca uma meta preenchida.
 */
export function preencherVazias(atuais: MetaRascunho[], origem: MetaRascunho[]): MetaRascunho[] {
  const fila = origem.filter((o) => !atuais.some((a) => a.title.trim() === o.title.trim()))
  const saida = atuais.map((a) => (a.title.trim() || !fila.length ? a : { ...fila.shift()! }))
  while (fila.length && saida.length < MAX_METAS_DIA) saida.push({ ...fila.shift()! })
  return saida
}

const ehDaNoite = (e: Expense) => e.checkin_id?.endsWith(':night') ?? false
const dosUltimos30 = (expenses: Expense[], hoje: string) => {
  const ini = somarDias(hoje, -29)
  return expenses.filter((e) => ehDaNoite(e) && e.day >= ini && e.day <= hoje)
}

/** Categorias de gasto por frequência nos últimos 30 dias (check-in da noite); empate e sem uso seguem a ordem padrão (M3). */
export function categoriasPorFrequencia(expenses: Expense[], hoje: string): string[] {
  const conta = new Map<string, number>()
  for (const e of dosUltimos30(expenses, hoje)) conta.set(e.category, (conta.get(e.category) ?? 0) + 1)
  const padrao: string[] = [...CATEGORIAS_GASTO]
  return [...padrao].sort((a, b) => (conta.get(b) ?? 0) - (conta.get(a) ?? 0) || padrao.indexOf(a) - padrao.indexOf(b))
}

/** Categoria inicial do gasto: a mais usada nos últimos 30 dias; sem histórico, Mercado (M3). */
export function categoriaProvavel(expenses: Expense[], hoje: string): string {
  return dosUltimos30(expenses, hoje).length ? categoriasPorFrequencia(expenses, hoje)[0] : 'Mercado'
}

export interface GastoRepetido { category: string; amount_cents: number; vezes: number }

/** Até 4 pares categoria e valor com 2 ou mais ocorrências nos últimos 30 dias, do mais repetido ao menos (M3). */
export function gastosRepetidos(expenses: Expense[], hoje: string, max = 4): GastoRepetido[] {
  const conta = new Map<string, GastoRepetido>()
  for (const e of dosUltimos30(expenses, hoje)) {
    const k = `${e.category}|${e.amount_cents}`
    const atual = conta.get(k)
    if (atual) atual.vezes++
    else conta.set(k, { category: e.category, amount_cents: e.amount_cents, vezes: 1 })
  }
  return [...conta.values()].filter((r) => r.vezes >= 2)
    .sort((a, b) => b.vezes - a.vezes || a.category.localeCompare(b.category) || a.amount_cents - b.amount_cents)
    .slice(0, max)
}

/**
 * Sono inicial da manhã (M7): o valor gravado se já houver check-in do dia; senão a mediana dos últimos 7 registros
 * preenchidos em dias do mesmo tipo (útil ou fim de semana), em meia hora; sem histórico, a meta do dia.
 */
export function sonoInicial(checkins: Checkin[], hoje: string): number | null {
  const existente = checkins.find((c) => c.id === `${hoje}:morning`)
  if (existente) return existente.sleep_hours
  const fds = ehFimDeSemana(hoje)
  const ultimos = checkins
    .filter((c) => c.kind === 'morning' && c.day < hoje && c.sleep_hours !== null && ehFimDeSemana(c.day) === fds)
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, 7)
    .map((c) => c.sleep_hours as number)
    .sort((a, b) => a - b)
  if (!ultimos.length) return metaSono(hoje)
  const m = Math.floor(ultimos.length / 2)
  const mediana = ultimos.length % 2 ? ultimos[m] : (ultimos[m - 1] + ultimos[m]) / 2
  return Math.round(mediana * 2) / 2
}

/** Qual check-in a barra do Hoje oferece (M1): noite a partir das 18h (ou antes das 4h), senão a manhã pendente. */
export function checkinPendente(manhaFeita: boolean, noiteFeita: boolean, hora: number): 'manha' | 'noite' | null {
  if (!noiteFeita && (hora >= 18 || hora < 4)) return 'noite'
  if (!manhaFeita) return 'manha'
  return null
}

export interface MicrofoneDoHoje { destino: 'manha' | 'noite'; nome: string; semRede: boolean }

/**
 * Microfone do Hoje, ao lado do botão do check-in pendente (RN257 a RN264): mesmo destino do botão, só com o Falar ligado
 * (chave ativa ou não testada). Sem internet continua lá, esmaecido, e abre o check-in sem foco no campo.
 */
export function microfoneDoHoje(pendente: 'manha' | 'noite' | null, estadoChave: 'ativa' | 'nao_testada' | 'recusada' | 'sem_chave', online: boolean): MicrofoneDoHoje | null {
  if (!pendente || estadoChave === 'sem_chave' || estadoChave === 'recusada') return null
  return { destino: pendente, nome: `Falar o check-in da ${pendente === 'manha' ? 'manhã' : 'noite'}${online ? '' : ', sem internet'}`, semRede: !online }
}

/** Abas com o microfone flutuante. Nos check-ins e em Ajustes ele não existe. */
const TELAS_COM_MICROFONE = ['hoje', 'semana', 'agenda', 'gastos']

export type MicrofoneFlutuante = ({ modo: 'checkin' } & MicrofoneDoHoje) | { modo: 'perguntar' }

/**
 * Um microfone só por tela (H4.1). No Hoje, com check-in pendente e o Falar ligado, ele abre o check-in pronto para ditar;
 * em qualquer outro caso, a fala vira pergunta à IA no assunto da aba. Fora das quatro abas de registros, nenhum.
 */
export function microfoneFlutuante(tela: string, pendente: 'manha' | 'noite' | null, estadoChave: 'ativa' | 'nao_testada' | 'recusada' | 'sem_chave', online: boolean): MicrofoneFlutuante | null {
  if (!TELAS_COM_MICROFONE.includes(tela)) return null
  const checkin = tela === 'hoje' ? microfoneDoHoje(pendente, estadoChave, online) : null
  return checkin ? { modo: 'checkin', ...checkin } : { modo: 'perguntar' }
}

/** Rolagem mínima, em pixels, para o microfone flutuante sair ou voltar; perto do topo ele fica sempre (E.1). */
export const ROLAGEM_MICROFONE = { limiar: 24, topo: 48 }

export interface RolagemMicrofone { recolhido: boolean; ancora: number }

/**
 * Microfone flutuante ao rolar (E.1, como o botão do Gmail): sai ao descer e volta ao subir. A âncora guarda o ponto em que a
 * direção mudou, para pequenos tremores do dedo não fazerem o botão piscar.
 */
export function rolarMicrofone(atual: RolagemMicrofone, y: number): RolagemMicrofone {
  if (y <= ROLAGEM_MICROFONE.topo) return { recolhido: false, ancora: y }
  if (atual.recolhido) {
    if (y > atual.ancora) return { recolhido: true, ancora: y }
    return atual.ancora - y >= ROLAGEM_MICROFONE.limiar ? { recolhido: false, ancora: y } : atual
  }
  if (y < atual.ancora) return { recolhido: false, ancora: y }
  return y - atual.ancora >= ROLAGEM_MICROFONE.limiar ? { recolhido: true, ancora: y } : atual
}
