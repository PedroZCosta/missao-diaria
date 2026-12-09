// Botão "apertar para falar" (canto inferior direito de Hoje, Semana, Agenda e Bolso): segurar grava e soltar envia; toque curto alterna
// (toca começa, toca de novo envia); arrastar o dedo para fora e soltar cancela. Regras puras da máquina de estados; quem grava, transcreve e
// pergunta é o gravador e a folha do Perguntar, que seguem com as mesmas travas. Nada aqui grava dado: a fala vira pergunta, e só o toque em
// "Confirmar" de um cartão grava.

/** ocioso: parado; pedindo: microfone pedido ao navegador; gravando; enviando: parado e transcrevendo; cancelado: descartado, sem envio. */
export type FaseFalar = 'ocioso' | 'pedindo' | 'gravando' | 'enviando' | 'cancelado'
/** segurar: soltar envia; alternar: um toque começa e outro envia. */
export type ModoFalar = 'segurar' | 'alternar'

export interface EstadoFalar { fase: FaseFalar; modo: ModoFalar; /** instante (ms) do último apertar */ desde: number }

export type EventoFalar =
  | { tipo: 'apertar'; em: number } // dedo ou botão do mouse desceu no botão
  | { tipo: 'soltar'; em: number; dentro: boolean } // subiu; `dentro` diz se foi em cima do botão
  | { tipo: 'teclado' } // Enter ou Espaço (ou o "Entendi, gravar" do aviso): sempre alterna
  | { tipo: 'interrompido' } // o navegador tomou o toque (pointercancel), por exemplo com o pedido de permissão na frente
  | { tipo: 'liberado' } // a gravação começou
  | { tipo: 'falhou' } // o pedido do microfone não virou gravação
  | { tipo: 'parou' } // o gravador parou sozinho e foi transcrever (limite de 60 s)
  | { tipo: 'cancelar' } // Esc, ou o "Cancelar" durante o envio
  | { tipo: 'pronto' } // o gravador voltou a parado (transcrição terminada, erro, app escondido)
  | { tipo: 'limpar' } // fim do aviso "Cancelado"

/** pedir: pede o microfone e começa; enviar: para e manda transcrever; descartar: cancela o pedido ou a gravação, sem envio. */
export type EfeitoFalar = 'pedir' | 'enviar' | 'descartar' | null

/** Até aqui, soltar depois de apertar conta como toque curto: a gravação continua e o próximo toque envia. */
export const TOQUE_CURTO_MS = 350
/** Quanto tempo o "Cancelado" fica à vista. */
export const CANCELADO_MS = 1500
/** Folga em volta do botão: soltar um pouco fora ainda vale como dentro. */
export const FOLGA_PX = 12

export const OCIOSO: EstadoFalar = { fase: 'ocioso', modo: 'segurar', desde: 0 }

const mesmo = (estado: EstadoFalar) => ({ estado, efeito: null as EfeitoFalar })

/** Um passo da máquina: o estado novo e o que o componente deve fazer. Evento fora de hora não muda nada. */
export function passoFalar(e: EstadoFalar, ev: EventoFalar): { estado: EstadoFalar; efeito: EfeitoFalar } {
  const livre = e.fase === 'ocioso' || e.fase === 'cancelado'
  switch (ev.tipo) {
    case 'apertar':
      if (livre) return { estado: { fase: 'pedindo', modo: 'segurar', desde: ev.em }, efeito: 'pedir' }
      // no modo alternar, o segundo toque só conta quando sobe
      if (e.fase === 'gravando' && e.modo === 'alternar') return mesmo({ ...e, desde: ev.em })
      return mesmo(e)
    case 'teclado':
      if (livre) return { estado: { fase: 'pedindo', modo: 'alternar', desde: 0 }, efeito: 'pedir' }
      if (e.fase === 'gravando') return { estado: { ...e, fase: 'enviando' }, efeito: 'enviar' }
      return mesmo(e)
    case 'soltar':
      if (e.fase === 'pedindo') {
        // soltou fora: desiste. Soltou em cima com o pedido aberto: segue gravando, e o próximo toque envia
        return ev.dentro ? mesmo({ ...e, modo: 'alternar' }) : { estado: { ...e, fase: 'cancelado' }, efeito: 'descartar' }
      }
      if (e.fase !== 'gravando') return mesmo(e)
      if (!ev.dentro) return { estado: { ...e, fase: 'cancelado' }, efeito: 'descartar' }
      if (e.modo === 'segurar' && ev.em - e.desde < TOQUE_CURTO_MS) return mesmo({ ...e, modo: 'alternar' })
      return { estado: { ...e, fase: 'enviando' }, efeito: 'enviar' }
    case 'interrompido':
      if (e.fase === 'pedindo') return mesmo({ ...e, modo: 'alternar' })
      if (e.fase === 'gravando' && e.modo === 'segurar') return { estado: { ...e, fase: 'cancelado' }, efeito: 'descartar' }
      return mesmo(e)
    case 'liberado':
      return e.fase === 'pedindo' ? mesmo({ ...e, fase: 'gravando' }) : mesmo(e)
    case 'falhou':
      return e.fase === 'pedindo' ? mesmo(OCIOSO) : mesmo(e)
    case 'parou':
      return e.fase === 'gravando' ? mesmo({ ...e, fase: 'enviando' }) : mesmo(e)
    case 'cancelar':
      return e.fase === 'pedindo' || e.fase === 'gravando' || e.fase === 'enviando' ? { estado: { ...e, fase: 'cancelado' }, efeito: 'descartar' } : mesmo(e)
    case 'pronto':
      // o "Cancelado" fica até o próprio tempo acabar; pedindo espera a resposta do pedido
      return e.fase === 'gravando' || e.fase === 'enviando' ? mesmo(OCIOSO) : mesmo(e)
    case 'limpar':
      return e.fase === 'cancelado' ? mesmo(OCIOSO) : mesmo(e)
  }
}

/** Soltar conta como dentro do botão com até `FOLGA_PX` de folga em volta. */
export function soltouDentro(x: number, y: number, r: { left: number; top: number; right: number; bottom: number }): boolean {
  return x >= r.left - FOLGA_PX && x <= r.right + FOLGA_PX && y >= r.top - FOLGA_PX && y <= r.bottom + FOLGA_PX
}

/** O que o toque faz antes de gravar: sem internet avisa, sem chave leva à orientação, sem aceite mostra os avisos; senão, grava. */
export type BloqueioFalar = 'sem_rede' | 'sem_chave' | 'aviso' | null

export function bloqueioFalar(e: {
  online: boolean; estadoChave: string; vozAceita: unknown; perguntarAceito: unknown; perguntarBolsoAceito: unknown; bolso: boolean
}): BloqueioFalar {
  if (!e.online) return 'sem_rede'
  if (e.estadoChave === 'sem_chave' || e.estadoChave === 'recusada') return 'sem_chave'
  if (e.vozAceita === null || e.perguntarAceito === null || (e.bolso && e.perguntarBolsoAceito === null)) return 'aviso'
  return null
}

/** Dica ao lado do botão enquanto grava ou envia. */
export function dicaFalar(e: EstadoFalar, fora: boolean): string {
  if (e.fase === 'pedindo') return 'Abrindo o microfone...'
  if (e.fase === 'gravando') return e.modo === 'alternar' ? 'Toque para enviar' : fora ? 'Solte para cancelar' : 'Solte para enviar'
  if (e.fase === 'enviando') return 'Ouvindo o áudio...'
  if (e.fase === 'cancelado') return 'Cancelado. Nada foi enviado.'
  return ''
}

export const MENSAGEM_FALAR = {
  semFala: 'Não ouvi nada. Tente de novo.',
  semRede: 'Sem internet. Falar com a IA precisa de conexão.',
} as const
