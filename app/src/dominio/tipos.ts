// Entidades e campos seguem docs/arquitetura.md (seção 5), para migrar depois para a API.
export type AreaSlug = 'treino' | 'dieta' | 'sono' | 'trabalho' | 'projeto' | 'estudo' | 'faculdade'
export type CheckinKind = 'morning' | 'night'
export type WorkoutStatus = 'done' | 'rest' | 'skipped'

export interface Checkin {
  id: string // `${day}:${kind}`, garante um por dia e tipo (RN1)
  day: string // YYYY-MM-DD, dia lógico em America/Sao_Paulo (RN6)
  kind: CheckinKind
  sleep_hours: number | null
  sleep_quality: number | null
  energy: number | null // 1 a 5
  workout_status: WorkoutStatus | null
  diet_score: 1 | 2 | 3 | null // 3 dentro, 2 mais ou menos, 1 fora
  created_at: string
  updated_at: string
}

export interface DayGoal {
  id: string // `${day}:${position}`
  day: string
  position: 1 | 2 | 3
  title: string
  area_slug: AreaSlug
  done: boolean
  updated_at: string
}

export interface WeightEntry {
  id: string // `${day}:${source}`
  day: string
  weight_kg: number
  source: 'manual' | 'shortcuts'
  measured_at: string
  updated_at: string // carimbo da última alteração, base da sincronização
}

export interface Expense {
  id: string
  day: string
  category: string
  amount_cents: number
  note: string | null
  checkin_id: string | null
  updated_at: string // carimbo da última alteração, base da sincronização
}

export interface WaterLog {
  day: string // um registro por dia (RN26)
  bottle1: boolean
  bottle2: boolean
  half_cups: number
  total_ml: number // derivado, guardado para os gráficos
  xp_granted: boolean
  updated_at: string // carimbo da última alteração, base da sincronização
}

export interface XpEvent {
  id: string
  day: string
  area_slug: AreaSlug | null
  points: number
  reason: string
  source_id: string
}

export interface RestDay {
  day: string
  updated_at: string // carimbo da última alteração, base da sincronização
}

/** Aporte numa meta de poupança (RN50). `day` é a data do aporte; `registered_day`, o dia lógico em que foi registrado. */
export interface SavingsDeposit {
  id: string
  meta_id: string
  amount_cents: number
  day: string
  registered_day: string
  created_at: string
  updated_at: string // carimbo da última alteração, base da sincronização
}

/** Marca de fixo automático removido do mês (RN44): o fixo não volta naquele mês. */
export interface FixedRemoval {
  mes: string // AAAA-MM
  item_id: string
  removed_at: string
  updated_at: string // carimbo da última alteração, base da sincronização
}

/** Área de um bloco ou evento da agenda: as sete áreas das metas e mais "comunidade", que só existe na agenda. */
export type AreaBloco = AreaSlug | 'comunidade'

/** Exceção de uma ocorrência de série (RN191): apagada, ou alterada com todos os campos, sem herdar nada da série. */
export interface ExcecaoApagada { deleted: true }
export interface ExcecaoAlterada { deleted: false; day: string; start: string; duration_min: number; title: string; area_slug: AreaBloco; note: string | null }
export type ExcecaoEvento = ExcecaoApagada | ExcecaoAlterada

/** Evento da agenda, ou a série inteira quando `weekdays` não é vazia (spec da agenda, seção 6.1). Dia e hora são de relógio de parede. */
export interface AgendaEvent {
  id: string // criado no app: UUID; importado: `ics:` + 32 hex do SHA-256 do UID (RN219)
  title: string
  area_slug: AreaBloco
  day: string // AAAA-MM-DD, dia civil em que a primeira ocorrência começa
  start: string // HH:MM
  duration_min: number // 0 a 1439; 0 é evento pontual
  note: string | null
  weekdays: number[] // 0 = domingo; vazia quando não repete
  until: string | null // último dia em que uma ocorrência pode começar
  exceptions: Record<string, ExcecaoEvento> // chave: dia original da ocorrência
  featured: boolean // "principal": vale para o evento ou para a série inteira; registro antigo sem o campo vale falso (RN239)
  ics_uid: string | null
  ics_edited: boolean // evento importado que o usuário alterou no app
  created_at: string
  updated_at: string // carimbo da última alteração, base da sincronização
}

export interface TabelasApp {
  checkins: Checkin[]
  goals: DayGoal[]
  weights: WeightEntry[]
  expenses: Expense[] // fixos automáticos usam id `fixo:AAAA-MM:<item>` (RN43)
  water_logs: WaterLog[]
  xp_events: XpEvent[]
  rest_days: RestDay[]
  savings_deposits: SavingsDeposit[] // a partir do backup v3
  fixed_removals: FixedRemoval[] // a partir do backup v3
  events: AgendaEvent[] // a partir do backup v5
}

/** Nomes padrão e cores. O usuário pode trocar os nomes pela configuração (ver personalizacao.ts). */
export const AREAS: Record<AreaSlug, { nome: string; cor: string }> = {
  treino: { nome: 'Treino', cor: 'var(--treino)' },
  dieta: { nome: 'Dieta', cor: 'var(--dieta)' },
  sono: { nome: 'Sono', cor: 'var(--sono)' },
  trabalho: { nome: 'Trabalho', cor: 'var(--trabalho)' },
  projeto: { nome: 'Projeto pessoal', cor: 'var(--projeto)' },
  estudo: { nome: 'Estudo', cor: 'var(--estudo)' },
  faculdade: { nome: 'Faculdade', cor: 'var(--faculdade)' },
}
export const AREA_SLUGS = Object.keys(AREAS) as AreaSlug[]
