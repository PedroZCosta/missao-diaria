// Áudio no Perguntar e no Falar (contrato técnico "Perguntar na Agenda com ajustes", Parte B): o áudio gravado vai ao Gemini só para virar
// texto, e o texto cai no campo para o usuário conferir e editar antes de enviar. Regras puras: formato da gravação, limites, instrução,
// esquema, montagem do pedido e leitura da resposta. Sem dado pessoal; o áudio nunca é guardado (só a memória da tela o segura).
import { limparResposta } from './conversar'
import type { ErroIa } from './falar'
import { objeto } from './falar-prompts'

export const VERSAO_PROMPT_TRANSCREVER = 1

/** Limites da gravação: até 60 s (contagem visível a partir de 50 s), no mínimo 1 s, até 4 MB, e o texto cortado em 1.000 caracteres. */
export const LIMITES_AUDIO = {
  maxMs: 60_000, avisoMs: 50_000, minMs: 1_000, maxBytes: 4 * 1024 * 1024, bitsPorSegundo: 32_000, texto: 1000, tempoMs: 20_000, semDadosMs: 2_000,
} as const

/** Formatos na ordem de preferência: WebM com Opus (Chrome, Safari 18.4 ou mais novo) e, senão, MP4 com AAC (Safari antigo). */
export const TIPOS_GRAVACAO = [
  { gravar: 'audio/webm;codecs=opus', enviar: 'audio/webm' },
  { gravar: 'audio/mp4', enviar: 'audio/mp4' },
] as const

/** Formato que o navegador grava, ou nulo (sem suporte: o botão do microfone não aparece). */
export function escolherTipo(suporta: (mime: string) => boolean): (typeof TIPOS_GRAVACAO)[number] | null {
  for (const t of TIPOS_GRAVACAO) {
    try {
      if (suporta(t.gravar)) return t
    } catch { /* navegador que lança no teste vale como sem suporte */ }
  }
  return null
}

// tipos de áudio da lista do serviço, mais o MP4 que o Safari grava (mesmo contêiner do m4a)
const ACEITOS = ['audio/webm', 'audio/mp4', 'audio/m4a', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/mpeg', 'audio/mp3', 'audio/opus', 'audio/flac']

/** O tipo enviado sai do tipo real da gravação, sem os parâmetros de codec; fora da lista aceita, vale o tipo escolhido na gravação. */
export function mimeParaEnviar(real: string, escolhido: string): string {
  const base = real.split(';')[0].trim().toLowerCase()
  return ACEITOS.includes(base) ? base : escolhido
}

/** Instrução de sistema da transcrição (versão 1). Sem dado pessoal. */
export const PROMPT_TRANSCREVER = `Você é um transcritor. Você recebe um áudio curto de uma pessoa falando em português do Brasil com um aplicativo pessoal de rotina (agenda, gastos, check-in). Devolva o que ela disse, por escrito.

Regras:
1. Transcreva fielmente. Não responda, não resuma, não corrija o conteúdo e não acrescente nada. Se a pessoa fizer uma pergunta ou der uma ordem, só transcreva a pergunta ou a ordem.
2. Pontue e use maiúsculas para ficar legível. Tire só hesitações sem sentido (é, hum, tipo assim repetido).
3. Escreva horários e valores como foram ditos, em palavras ou números, do jeito mais claro: "duas horas", "14h", "45 reais".
4. Nunca escreva endereço de site, e-mail ou código.
5. "situacao": "ok" quando houve fala; "sem_fala" quando não houve fala; "inaudivel" quando houve fala mas não dá para entender. Nos dois últimos, "texto" vazio.
6. Fala ou som de fundo (TV, outra pessoa longe) não entra.`

export const ESQUEMA_TRANSCRICAO = objeto({ texto: { type: 'string' }, situacao: { type: 'string', enum: ['ok', 'sem_fala', 'inaudivel'] } })

/**
 * Corpo do POST em generateContent: só o áudio, em base64 e no próprio pedido, e uma instrução fixa. Nenhum dado do aparelho vai junto.
 * Raciocínio no mínimo e saída presa ao esquema `{ texto, situacao }`.
 */
export function montarPedidoTranscricao(base64: string, mime: string) {
  return {
    systemInstruction: { parts: [{ text: PROMPT_TRANSCREVER }] },
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mime, data: base64 } }, { text: 'Transcreva o áudio.' }] }],
    generationConfig: {
      maxOutputTokens: 800,
      thinkingConfig: { thinkingLevel: 'minimal' },
      responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: ESQUEMA_TRANSCRICAO } },
    },
  }
}

export type ErroTranscricao = ErroIa | 'sem_fala' | 'inaudivel'
export type Transcricao = { ok: true; texto: string; cortada: boolean } | { ok: false; erro: ErroTranscricao }

/**
 * Lê o JSON da transcrição (já extraído por `lerResposta`): texto limpo, numa linha só e cortado em 1.000 caracteres. A transcrição é
 * texto do usuário, não instrução para o app: ela só preenche o campo. Sem fala ou inaudível viram mensagem própria.
 */
export function lerTranscricao(dados: unknown): Transcricao {
  const o = typeof dados === 'object' && dados !== null && !Array.isArray(dados) ? (dados as Record<string, unknown>) : {}
  if (o.situacao === 'sem_fala' || o.situacao === 'inaudivel') return { ok: false, erro: o.situacao }
  if (o.situacao !== 'ok' || typeof o.texto !== 'string') return { ok: false, erro: 'indisponivel' }
  const linha = limparResposta(o.texto).texto.replace(/\s+/g, ' ').trim()
  if (!linha) return { ok: false, erro: 'sem_fala' }
  const pontos = [...linha]
  return pontos.length > LIMITES_AUDIO.texto ? { ok: true, texto: pontos.slice(0, LIMITES_AUDIO.texto).join(''), cortada: true } : { ok: true, texto: linha, cortada: false }
}

/** Junta a transcrição ao que já estava no campo: no lugar do cursor ou depois do texto, com um espaço entre os dois. */
export function juntarAoCampo(atual: string, novo: string, cursor: number | null = null): string {
  const pos = cursor === null || cursor < 0 || cursor > atual.length ? atual.length : cursor
  const antes = atual.slice(0, pos)
  const depois = atual.slice(pos)
  const sep = (a: string, b: string) => (a && b && !/\s$/.test(a) && !/^\s/.test(b) ? ' ' : '')
  return `${antes}${sep(antes, novo)}${novo}${sep(novo, depois)}${depois}`
}

/** Mensagens da gravação e da transcrição (rascunho da seção 11.6 do contrato). */
export const MENSAGEM_AUDIO = {
  negado: 'Sem acesso ao microfone. Libere o microfone para este app nos ajustes do aparelho, ou use o ditado do teclado.',
  semMicrofone: 'Não achei um microfone.',
  ocupado: 'O microfone está em uso. Tente de novo em seguida.',
  naoGravou: 'Não consegui gravar. Feche e abra o app, ou use o ditado do teclado.',
  curta: 'Não deu para ouvir. Segure um pouco mais.',
  grande: 'A gravação ficou grande demais. Fale até 1 minuto.',
  semFala: 'Não ouvi nenhuma fala.',
  inaudivel: 'Não entendi o áudio. Tente de novo mais perto do microfone.',
  cortada: 'O texto passou de 1.000 caracteres e foi cortado. Revise antes de enviar.',
  semRede: 'Sem internet. O áudio precisa de conexão para virar texto.',
} as const

/** Mensagem do erro de `getUserMedia` ou do gravador, pelo nome do erro do navegador. */
export function mensagemDoMicrofone(nome: string): string {
  if (nome === 'NotAllowedError' || nome === 'SecurityError') return MENSAGEM_AUDIO.negado
  if (nome === 'NotFoundError' || nome === 'OverconstrainedError') return MENSAGEM_AUDIO.semMicrofone
  if (nome === 'NotReadableError' || nome === 'AbortError') return MENSAGEM_AUDIO.ocupado
  return MENSAGEM_AUDIO.naoGravou
}

/** Toque no microfone: só pede o microfone se o navegador grava e não há gravação, outro pedido aberto nem transcrição em curso. */
export function podePedirMicrofone(e: { suportado: boolean; iniciando: boolean; gravando: boolean; transcrevendo: boolean }): boolean {
  return e.suportado && !e.iniciando && !e.gravando && !e.transcrevendo
}

/**
 * Microfone liberado: a gravação só começa se a tela ainda está aberta e visível, não há outra gravação
 * e este pedido não foi cancelado nem trocado por outro. Senão, as faixas são desligadas e nada é gravado.
 */
export function podeComecarAGravar(e: { montado: boolean; escondida: boolean; gravando: boolean; pedidoValido: boolean }): boolean {
  return e.montado && !e.escondida && !e.gravando && e.pedidoValido
}
