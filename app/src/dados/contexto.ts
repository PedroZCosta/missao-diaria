import type { Banco, Dados } from './banco'
import type { Deps, Progresso, ResultadoSync } from './sync'

export type Tela = 'hoje' | 'semana' | 'agenda' | 'gastos' | 'ajustes' | 'manha' | 'noite' | 'fotos' | 'dieta'

/** Sincronização vista pelas telas. `deps` é nulo quando o build não traz o endereço do servidor: aí nada de conta aparece. */
export interface SyncCtx {
  deps: Deps | null
  online: boolean
  /** Ciclo em andamento há mais de 1 segundo (antes disso o ícone não muda, RN156). */
  ocupado: boolean
  progresso: Progresso | null
  /** Roda um ciclo agora e atualiza as telas. Nunca lança. */
  sincronizar: () => Promise<ResultadoSync | null>
  /** Ajustes deve abrir em "Versões substituídas" (toque em "Ver" no aviso de conflito). */
  abrirVersoes: boolean
  fecharVersoes: () => void
}

export interface Ctx {
  db: Banco
  dados: Dados
  hoje: string
  agora: Date
  persistente: boolean | null
  recarregar: () => Promise<Dados>
  avisar: (texto: string, tipo?: 'ok' | 'erro') => void
  /** Aviso com um botão, por 8 segundos (o "Desfazer" da agenda). Tocar no botão fecha o aviso e roda a ação. */
  avisarComAcao: (texto: string, rotulo: string, aoTocar: () => void) => void
  /** Fecha o aviso com botão, se houver um na tela: sair da aba Bolso encerra o "Desfazer" (RN294). */
  dispensarAcao: () => void
  /** `ditar`: abre o check-in "pronto para ditar", com o campo do Falar em foco; vale só para essa abertura (RN259). */
  irPara: (t: Tela, ditar?: boolean) => void
  /** Lê e apaga a marca "pronto para ditar" deixada pelo microfone do Hoje: só a primeira leitura devolve verdadeiro. */
  consumirDitar: () => boolean
  sync: SyncCtx
}
