import type { Banco, Dados } from './banco'

export type Tela = 'hoje' | 'semana' | 'gastos' | 'ajustes' | 'manha' | 'noite'

export interface Ctx {
  db: Banco
  dados: Dados
  hoje: string
  agora: Date
  persistente: boolean | null
  recarregar: () => Promise<Dados>
  avisar: (texto: string, tipo?: 'ok' | 'erro') => void
  irPara: (t: Tela) => void
}
