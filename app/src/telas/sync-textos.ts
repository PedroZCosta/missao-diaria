// Textos da sincronização usados em mais de uma tela (Ajustes, Hoje e o aviso de conflito do App).
import type { NomeIcone } from '../componentes/Icone'
import type { Dados } from '../dados/banco'
import { ErroHttp } from '../dados/sync-http'
import type { Progresso } from '../dados/sync'
import type { VersaoSubstituida } from '../dados/sync-estado'
import { CONFIG } from '../dominio/config'
import { dataCompleta, diaCurto } from '../dominio/datas'
import { reais } from '../dominio/dinheiro'
import { litros } from '../dominio/agua'
import { estadoDoIndicador, type Conteudo, type EstadoIndicador, type TipoErroSync } from '../dominio/sync'

export const ROTULOS: Record<string, string> = {
  checkins: 'check-ins', goals: 'metas do dia', weights: 'pesos', expenses: 'gastos', water_logs: 'registros de água', xp_events: 'eventos de XP', rest_days: 'folgas',
  savings_deposits: 'valores guardados em metas', fixed_removals: 'fixos removidos do mês', events: 'eventos da agenda',
}
/**
 * Registros recusados no envio, cada tabela uma vez só: "eventos da agenda (3), gastos de 05/12/2026".
 * Com um registro só na tabela vai o dia dele; com vários, a contagem.
 */
export function resumoDosRecusados(recusados: { tabela: string; dia: string | null }[]): string {
  const porTabela = new Map<string, (string | null)[]>()
  for (const r of recusados) {
    const rotulo = ROTULOS[r.tabela] ?? 'configuração'
    porTabela.set(rotulo, [...(porTabela.get(rotulo) ?? []), r.dia])
  }
  return [...porTabela].map(([rotulo, dias]) => {
    if (dias.length > 1) return `${rotulo} (${milhar(dias.length)})`
    const dia = dias[0]
    return `${rotulo}${dia ? ` de ${dia.length === 10 ? dataCompleta(dia) : dia}` : ''}`
  }).join(', ')
}
export const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: CONFIG.timezone })
export const milhar = (n: number) => n.toLocaleString('pt-BR')

/** Depois disto com erro e rede disponível, Hoje mostra a faixa (RN155). */
export const ERRO_LONGO_MS = 24 * 60 * 60_000
/** Depois disto sem sincronizar, Ajustes mostra a data em alerta (RN157). */
export const DIAS_SEM_SYNC_ALERTA = 7
/** Desvio do relógio a partir do qual Ajustes avisa. */
export const DESVIO_ALERTA_MS = 10 * 60_000

export const MENSAGEM_ERRO_SYNC: Record<TipoErroSync, string> = {
  rede: 'Sem rede.',
  servidor: 'O servidor de sincronização não respondeu. Se você ficou dias sem usar, ele pode estar pausado: reative no painel do Supabase e toque em Tentar de novo. Seus registros continuam salvos aqui.',
  app_antigo: 'Atualize o app para voltar a sincronizar.',
  sem_espaco: 'O servidor está sem espaço.',
  invalido: 'O servidor não aceitou a sincronização agora. Seus registros continuam salvos aqui.',
  nao_liberada: 'Este e-mail não está liberado neste servidor. Seus registros continuam salvos aqui.',
  cota: 'O servidor recusou novos registros: limite de armazenamento atingido. Seus registros continuam salvos aqui.',
}
export const MENSAGEM_NAO_LIBERADA = 'Este e-mail não está liberado neste servidor.'
export const MENSAGEM_COTA = 'O servidor recusou novos registros: limite de armazenamento atingido.'
export const MENSAGEM_CONTA_APAGADA = 'A conta foi apagada em outro aparelho. Seus registros continuam aqui.'

/** "A conta foi restaurada de um backup em 07/12 às 10:02. 3 alterações deste aparelho não entraram." (RN166) */
export function avisoDeRestauracao(em: string, perdidas: number): string {
  const d = new Date(em)
  const dia = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: CONFIG.timezone })
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: CONFIG.timezone })
  return `A conta foi restaurada de um backup em ${dia} às ${hora}. ${perdidas === 1 ? '1 alteração deste aparelho não entrou' : `${milhar(perdidas)} alterações deste aparelho não entraram`}.`
}

/** Mensagem de erro do login (seção 7.8 da spec), sem código técnico. */
export function mensagemDoLogin(e: unknown, online: boolean): string {
  if (!(e instanceof ErroHttp)) return 'Não consegui concluir agora. Tente de novo.'
  if (e.tipo === 'rede') return online ? 'Não consegui falar com o servidor agora. Tente de novo mais tarde.' : 'Sem internet. Para entrar é preciso estar conectado.'
  if (e.tipo === 'limite') return `Muitas tentativas. Tente de novo ${e.esperaSeg ? `em ${Math.ceil(e.esperaSeg / 60)} ${Math.ceil(e.esperaSeg / 60) === 1 ? 'minuto' : 'minutos'}` : 'mais tarde'}.`
  if (e.tipo === 'credencial') return 'E-mail ou senha incorretos.'
  if (e.tipo === 'nao_liberada') return MENSAGEM_NAO_LIBERADA
  if (e.tipo === 'cota') return MENSAGEM_COTA
  if (e.tipo === 'conta_apagada') return MENSAGEM_CONTA_APAGADA
  if (e.tipo === 'invalido') return e.codigo === 'resposta_invalida' ? 'O servidor respondeu de um jeito inesperado. Tente de novo mais tarde.' : 'Confira o e-mail.'
  return 'Não consegui falar com o servidor agora. Tente de novo mais tarde.'
}

export const ICONE_ESTADO: Record<EstadoIndicador, NomeIcone> = {
  ok: 'nuvem_ok', enviando: 'nuvem_seta', sem_rede: 'nuvem_off', erro: 'nuvem_alerta', sessao: 'nuvem_cadeado',
}
export const NOME_ESTADO: Record<EstadoIndicador, string> = {
  ok: 'sincronizado', enviando: 'enviando', sem_rede: 'sem rede', erro: 'erro', sessao: 'sessão expirada',
}

export function indicadorDe(d: Dados, online: boolean, ocupado: boolean): EstadoIndicador {
  return estadoDoIndicador({ expirada: d.sync.expirada, erro: d.sync.ultima.erro?.tipo ?? null, online, ocupado })
}

const esperando = (n: number) => (n > 0 ? ` ${milhar(n)} ${n === 1 ? 'alteração esperando' : 'alterações esperando'}.` : '')
/** Texto da linha "Estado" em Ajustes (tabela 7.5 da spec). */
export function textoDoEstado(estado: EstadoIndicador, d: Dados, progresso: Progresso | null): string {
  if (estado === 'sessao') return 'Sessão expirada. Entre de novo para sincronizar.'
  if (estado === 'erro') return MENSAGEM_ERRO_SYNC[d.sync.ultima.erro?.tipo ?? 'servidor']
  if (estado === 'sem_rede') return `Sem rede.${esperando(d.sync.pendentes)}`
  if (estado === 'enviando') {
    if (!progresso) return 'Sincronizando...'
    const verbo = progresso.fase === 'enviando' ? 'Enviando' : 'Baixando'
    return progresso.total ? `${verbo} ${milhar(progresso.feitos)} de ${milhar(progresso.total)}` : `${verbo} ${milhar(progresso.feitos)}`
  }
  return 'Sincronizado'
}

const hora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: CONFIG.timezone })

/** "Manhã de 05/12", "Gasto de 05/12", "Configuração". */
export function rotuloDaVersao(v: VersaoSubstituida): string {
  const de = v.dia ? ` de ${v.dia.length === 10 ? diaCurto(v.dia) : `${v.dia.slice(5, 7)}/${v.dia.slice(0, 4)}`}` : ''
  const nome: Record<string, string> = {
    checkins: v.id.endsWith(':night') ? 'Noite' : 'Manhã', goals: 'Meta', weights: 'Peso', expenses: 'Gasto', water_logs: 'Água', rest_days: 'Folga',
    savings_deposits: 'Valor guardado', fixed_removals: 'Fixo removido', events: 'Evento', config: 'Configuração',
  }
  return `${nome[v.tabela] ?? 'Registro'}${de}`
}

const horas = (h: number) => `${Math.floor(h)} h${h % 1 ? ` ${Math.round((h % 1) * 60)}` : ''}`
/** Resumo curto do conteúdo de uma versão, para comparar as duas lado a lado. */
export function resumoDoConteudo(tabela: string, dados: Conteudo | null): string {
  if (!dados) return 'excluído'
  const partes: string[] = []
  if (tabela === 'checkins') {
    if (typeof dados.sleep_hours === 'number') partes.push(`sono ${horas(dados.sleep_hours)}`)
    if (typeof dados.energy === 'number') partes.push(`energia ${dados.energy}`)
    if (typeof dados.workout_status === 'string') partes.push({ done: 'treino feito', rest: 'descanso', skipped: 'treino pulado' }[dados.workout_status] ?? '')
    if (typeof dados.diet_score === 'number') partes.push(`dieta ${dados.diet_score}`)
  } else if (tabela === 'goals') partes.push(String(dados.title), dados.done ? 'feita' : 'não feita')
  else if (tabela === 'weights') partes.push(`${String(dados.weight_kg).replace('.', ',')} kg`)
  else if (tabela === 'expenses') partes.push(String(dados.category), reais(Number(dados.amount_cents)))
  else if (tabela === 'water_logs') partes.push(litros(Number(dados.total_ml ?? 0)))
  else if (tabela === 'savings_deposits') partes.push(reais(Number(dados.amount_cents)))
  else if (tabela === 'config') partes.push(typeof dados.nome === 'string' && dados.nome ? `nome ${dados.nome}` : 'sem nome')
  else if (tabela === 'rest_days') partes.push('folga marcada')
  // evento: "título, dd/mm, HH:MM" e "repete" quando é série (RN229)
  else if (tabela === 'events') partes.push(String(dados.title), typeof dados.day === 'string' ? diaCurto(dados.day) : '', String(dados.start ?? ''), Array.isArray(dados.weekdays) && dados.weekdays.length ? 'repete' : '')
  return partes.filter(Boolean).join(', ') || 'sem detalhes'
}
export const ladoDaVersao = (tabela: string, l: VersaoSubstituida['ficou']) =>
  `${l.aparelho === 'backup' ? 'backup' : l.aparelho}, ${hora(l.alterado_em)} (${resumoDoConteudo(tabela, l.dados)})`

/** Aviso discreto de conflito (RN146): um registro, ou a contagem quando são vários. */
export function avisoDeConflito(versoes: VersaoSubstituida[], novos: number): string {
  const ultimas = [...versoes].sort((a, b) => (a.em < b.em ? 1 : -1)).slice(0, novos)
  if (ultimas.length === 1) return `${rotuloDaVersao(ultimas[0])}: ficou a versão do ${ultimas[0].ficou.aparelho}.`
  return `${milhar(Math.max(novos, ultimas.length))} registros tinham versões diferentes.`
}
