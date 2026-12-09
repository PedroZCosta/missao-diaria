import { describe, expect, it } from 'vitest'
import {
  ESQUEMA_TRANSCRICAO, escolherTipo, juntarAoCampo, LIMITES_AUDIO, lerTranscricao, MENSAGEM_AUDIO, mensagemDoMicrofone, mimeParaEnviar, montarPedidoTranscricao, podeComecarAGravar, podePedirMicrofone,
  PROMPT_TRANSCREVER,
} from './transcrever'

// Contrato "Perguntar na Agenda com ajustes", Parte B (seções 11.1 a 11.6). Sem áudio real: o base64 é fictício.
const AUDIO = 'R2VtaW5pIGZpY3RpY2lv'

describe('pedido de transcrição (seção 11.4)', () => {
  it('só o áudio em base64, com o tipo, e uma instrução fixa; raciocínio mínimo, 800 tokens e saída presa ao esquema', () => {
    const p = montarPedidoTranscricao(AUDIO, 'audio/webm')
    expect(Object.keys(p)).toEqual(['systemInstruction', 'contents', 'generationConfig'])
    expect(p.systemInstruction).toEqual({ parts: [{ text: PROMPT_TRANSCREVER }] })
    expect(p.contents).toEqual([{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/webm', data: AUDIO } }, { text: 'Transcreva o áudio.' }] }])
    expect(p.generationConfig).toEqual({ maxOutputTokens: 800, thinkingConfig: { thinkingLevel: 'minimal' }, responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: ESQUEMA_TRANSCRICAO } } })
    expect(ESQUEMA_TRANSCRICAO).toEqual({
      type: 'object', additionalProperties: false, required: ['texto', 'situacao'],
      properties: { texto: { type: 'string' }, situacao: { type: 'string', enum: ['ok', 'sem_fala', 'inaudivel'] } },
    })
    // nenhum dado do aparelho, nenhuma ferramenta
    expect(JSON.stringify(p)).not.toMatch(/<dados>|<pergunta>|"tools"|functionDeclarations/)
  })
  it('a instrução manda transcrever e não responder, e não tem dado pessoal', () => {
    for (const trecho of ['Transcreva fielmente', 'Não responda', 'como foram ditos', 'sem_fala', 'inaudivel']) expect(PROMPT_TRANSCREVER).toContain(trecho)
    expect(PROMPT_TRANSCREVER).not.toMatch(/@|https?:/)
  })
})

describe('leitura da transcrição', () => {
  it('texto limpo numa linha só; sem fala e inaudível viram mensagem própria; fora do esquema é indisponível', () => {
    expect(lerTranscricao({ texto: '  Marquei um negócio para amanhã,\nnão vai dar hoje.  ', situacao: 'ok' })).toEqual({ ok: true, texto: 'Marquei um negócio para amanhã, não vai dar hoje.', cortada: false })
    expect(lerTranscricao({ texto: '', situacao: 'sem_fala' })).toEqual({ ok: false, erro: 'sem_fala' })
    expect(lerTranscricao({ texto: '', situacao: 'inaudivel' })).toEqual({ ok: false, erro: 'inaudivel' })
    expect(lerTranscricao({ texto: '   ', situacao: 'ok' })).toEqual({ ok: false, erro: 'sem_fala' })
    for (const ruim of [null, 'oi', { texto: 3, situacao: 'ok' }, { texto: 'oi', situacao: 'talvez' }]) expect(lerTranscricao(ruim)).toEqual({ ok: false, erro: 'indisponivel' })
    expect(lerTranscricao({ texto: 'ver https://x.example/a e​ fim', situacao: 'ok' })).toMatchObject({ texto: 'ver [link] e fim' })
  })
  it('acima de 1.000 caracteres o texto é cortado e marcado para revisar', () => {
    const r = lerTranscricao({ texto: 'ã'.repeat(1200), situacao: 'ok' })
    expect(r).toMatchObject({ ok: true, cortada: true })
    expect(r.ok && [...r.texto].length).toBe(LIMITES_AUDIO.texto)
  })
})

describe('gravação: formato, tamanho e erros (seções 11.1, 11.2 e 11.6)', () => {
  it('WebM com Opus quando o navegador grava assim; senão MP4; nenhum, sem microfone', () => {
    expect(escolherTipo(() => true)?.gravar).toBe('audio/webm;codecs=opus')
    expect(escolherTipo((t) => t === 'audio/mp4')).toEqual({ gravar: 'audio/mp4', enviar: 'audio/mp4' })
    expect(escolherTipo(() => false)).toBeNull()
    expect(escolherTipo(() => { throw new Error('x') })).toBeNull()
  })
  it('o tipo enviado sai do tipo real, sem codec, e só da lista aceita', () => {
    expect(mimeParaEnviar('audio/webm;codecs=opus', 'audio/webm')).toBe('audio/webm')
    expect(mimeParaEnviar('audio/mp4; codecs="mp4a.40.2"', 'audio/mp4')).toBe('audio/mp4')
    expect(mimeParaEnviar('', 'audio/webm')).toBe('audio/webm')
    expect(mimeParaEnviar('video/x-estranho', 'audio/mp4')).toBe('audio/mp4')
  })
  it('limites: 60 s, contagem a partir de 50 s, mínimo de 1 s, 32 kbps e 4 MB', () => {
    expect(LIMITES_AUDIO).toMatchObject({ maxMs: 60_000, avisoMs: 50_000, minMs: 1_000, bitsPorSegundo: 32_000, maxBytes: 4 * 1024 * 1024, tempoMs: 20_000 })
  })
  it('permissão negada, sem microfone e microfone ocupado têm mensagem própria; o resto sugere o ditado do teclado', () => {
    expect(mensagemDoMicrofone('NotAllowedError')).toBe(MENSAGEM_AUDIO.negado)
    expect(MENSAGEM_AUDIO.negado).toContain('ditado do teclado')
    expect(mensagemDoMicrofone('NotFoundError')).toBe(MENSAGEM_AUDIO.semMicrofone)
    expect(mensagemDoMicrofone('NotReadableError')).toBe(MENSAGEM_AUDIO.ocupado)
    expect(mensagemDoMicrofone('TypeError')).toBe(MENSAGEM_AUDIO.naoGravou)
  })
  it('o texto entra no lugar do cursor ou depois do que já estava, com espaço', () => {
    expect(juntarAoCampo('', 'muda as duas horas')).toBe('muda as duas horas')
    expect(juntarAoCampo('O dentista', 'vai para amanhã')).toBe('O dentista vai para amanhã')
    expect(juntarAoCampo('O  amanhã', 'dentista', 2)).toBe('O dentista amanhã')
    expect(juntarAoCampo('abc', 'x', 99)).toBe('abc x')
  })
})

describe('início da gravação (revisão de segurança)', () => {
  const livre = { suportado: true, iniciando: false, gravando: false, transcrevendo: false }
  it('segundo toque com o pedido do microfone aberto não pede de novo', () => {
    expect(podePedirMicrofone(livre)).toBe(true)
    expect(podePedirMicrofone({ ...livre, iniciando: true })).toBe(false)
    expect(podePedirMicrofone({ ...livre, gravando: true })).toBe(false)
    expect(podePedirMicrofone({ ...livre, transcrevendo: true })).toBe(false)
    expect(podePedirMicrofone({ ...livre, suportado: false })).toBe(false)
  })
  const ok = { montado: true, escondida: false, gravando: false, pedidoValido: true }
  it('microfone liberado depois de fechar a tela, esconder o app, cancelar ou com outra gravação: não grava', () => {
    expect(podeComecarAGravar(ok)).toBe(true)
    expect(podeComecarAGravar({ ...ok, montado: false })).toBe(false)
    expect(podeComecarAGravar({ ...ok, escondida: true })).toBe(false)
    expect(podeComecarAGravar({ ...ok, gravando: true })).toBe(false)
    expect(podeComecarAGravar({ ...ok, pedidoValido: false })).toBe(false)
  })
})
