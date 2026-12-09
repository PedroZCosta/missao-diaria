// Única configuração das fórmulas (spec RN9, RN23, RN25, RN26, RN28). Valores ajustáveis aqui.
export const CONFIG = {
  timezone: 'America/Sao_Paulo',
  rolloverHour: 4, // o dia vira às 4h (RN6)
  sleepGoalWeekday: 8, // RN23
  sleepGoalWeekend: 9,
  waterGoalMl: 3000, // RN26
  bottleMl: 1500,
  halfCupMl: 250,
  waterMaxMl: 6000,
  xp: {
    morning: 10,
    night: 10,
    goalDone: 15,
    workout: 30,
    dietBest: 15, // nota 3
    dietMid: 8, // nota 2
    weight: 5,
    sleepFull: 10, // RN25
    sleepNear: 5,
    water: 20, // RN28
    savingsDeposit: 15, // RN55, uma vez por dia com aporte
    savingsGoalDone: 50, // RN55, meta concluída
  },
  dailyCap: 400, // teto de XP por dia (RN9)
  dayRingTarget: 150, // alvo visual do anel do painel (não é regra da spec)
  shieldEvery: 7, // RN13
  shieldMax: 2,
  backupWarnDays: 7,
  weightMin: 30, // RN3
  weightMax: 300,
  weightConfirmDelta: 3,
  expenseMaxCents: 9_999_999, // RN5
  schemaVersion: 7, // versão do arquivo de backup. v2: configuração pessoal; v3: aportes e fixos removidos; v4: updated_at nos registros; v5: eventos da agenda; v6: até 6 metas por dia e áreas próprias; v7: entradas extras, me devem e dados de extrato no bolso (v1 a v6 continuam importáveis)
} as const

export const CATEGORIAS_GASTO = [
  'Moradia', 'Mercado', 'Restaurante', 'Transporte', 'Saúde', 'Lazer', 'Assinaturas', 'Estudo', 'Outros',
] as const
