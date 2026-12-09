import { describe, expect, it } from 'vitest'
import { bloqueioFalar, dicaFalar, OCIOSO, passoFalar, soltouDentro, TOQUE_CURTO_MS, type EstadoFalar, type EventoFalar } from './apertar-falar'

/** Roda uma sequência de eventos e devolve o estado final e os efeitos pedidos, na ordem. */
function rodar(eventos: EventoFalar[], inicio: EstadoFalar = OCIOSO) {
  let e = inicio
  const efeitos: string[] = []
  for (const ev of eventos) {
    const r = passoFalar(e, ev)
    e = r.estado
    if (r.efeito) efeitos.push(r.efeito)
  }
  return { e, efeitos }
}

describe('apertar para falar: segurar', () => {
  it('apertar pede o microfone; segurar e soltar em cima envia', () => {
    const { e, efeitos } = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'liberado' }, { tipo: 'soltar', em: 2000, dentro: true }])
    expect(e.fase).toBe('enviando')
    expect(efeitos).toEqual(['pedir', 'enviar'])
  })
  it('arrastar para fora e soltar cancela sem envio', () => {
    const { e, efeitos } = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'liberado' }, { tipo: 'soltar', em: 2000, dentro: false }])
    expect(e.fase).toBe('cancelado')
    expect(efeitos).toEqual(['pedir', 'descartar'])
  })
  it('soltar fora com o pedido do microfone aberto também desiste', () => {
    const { e, efeitos } = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'soltar', em: 900, dentro: false }, { tipo: 'liberado' }])
    expect(e.fase).toBe('cancelado')
    expect(efeitos).toEqual(['pedir', 'descartar'])
  })
  it('o navegador tomando o toque no meio da gravação segurada descarta', () => {
    const { e, efeitos } = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'liberado' }, { tipo: 'interrompido' }])
    expect(e.fase).toBe('cancelado')
    expect(efeitos).toEqual(['pedir', 'descartar'])
  })
  it('com o pedido de permissão na frente, o toque interrompido segue no modo de alternar', () => {
    const { e } = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'interrompido' }, { tipo: 'liberado' }])
    expect(e).toMatchObject({ fase: 'gravando', modo: 'alternar' })
  })
})

describe('apertar para falar: toque curto alterna', () => {
  it('toque curto começa e continua gravando; o próximo toque envia', () => {
    let r = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'liberado' }, { tipo: 'soltar', em: TOQUE_CURTO_MS - 50, dentro: true }])
    expect(r.e).toMatchObject({ fase: 'gravando', modo: 'alternar' })
    r = rodar([{ tipo: 'apertar', em: 5000 }], r.e)
    expect(r.e.fase).toBe('gravando')
    r = rodar([{ tipo: 'soltar', em: 5100, dentro: true }], r.e)
    expect(r.e.fase).toBe('enviando')
    expect(r.efeitos).toEqual(['enviar'])
  })
  it('soltar em cima antes do microfone liberar vira modo de alternar', () => {
    const { e, efeitos } = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'soltar', em: 2000, dentro: true }, { tipo: 'liberado' }])
    expect(e).toMatchObject({ fase: 'gravando', modo: 'alternar' })
    expect(efeitos).toEqual(['pedir'])
  })
  it('no modo de alternar, o segundo toque arrastado para fora cancela', () => {
    const { e, efeitos } = rodar([{ tipo: 'teclado' }, { tipo: 'liberado' }, { tipo: 'apertar', em: 3000 }, { tipo: 'soltar', em: 3100, dentro: false }])
    expect(e.fase).toBe('cancelado')
    expect(efeitos).toEqual(['pedir', 'descartar'])
  })
  it('teclado: Enter ou Espaço começa e, gravando, envia', () => {
    const { e, efeitos } = rodar([{ tipo: 'teclado' }, { tipo: 'liberado' }, { tipo: 'teclado' }])
    expect(e.fase).toBe('enviando')
    expect(efeitos).toEqual(['pedir', 'enviar'])
  })
})

describe('apertar para falar: travas', () => {
  it('não pede o microfone de novo enquanto pede, grava ou envia', () => {
    for (const fase of ['pedindo', 'enviando'] as const) {
      const e: EstadoFalar = { fase, modo: 'segurar', desde: 0 }
      expect(passoFalar(e, { tipo: 'apertar', em: 10 }).efeito).toBeNull()
      expect(passoFalar(e, { tipo: 'teclado' }).efeito).toBeNull()
    }
    expect(passoFalar({ fase: 'gravando', modo: 'segurar', desde: 0 }, { tipo: 'apertar', em: 10 }).efeito).toBeNull()
  })
  it('o limite de 60 s envia sozinho; o fim da transcrição volta a ocioso', () => {
    const { e } = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'liberado' }, { tipo: 'parou' }])
    expect(e.fase).toBe('enviando')
    expect(rodar([{ tipo: 'pronto' }], e).e).toEqual(OCIOSO)
  })
  it('pedido que falha volta a ocioso; gravação liberada depois de cancelar é ignorada', () => {
    expect(rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'falhou' }]).e).toEqual(OCIOSO)
    const { e } = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'cancelar' }, { tipo: 'liberado' }, { tipo: 'falhou' }])
    expect(e.fase).toBe('cancelado')
  })
  it('cancelar durante o envio descarta; o "Cancelado" some com limpar e um novo toque recomeça', () => {
    const r = rodar([{ tipo: 'teclado' }, { tipo: 'liberado' }, { tipo: 'teclado' }, { tipo: 'cancelar' }, { tipo: 'pronto' }])
    expect(r.e.fase).toBe('cancelado')
    expect(r.efeitos).toEqual(['pedir', 'enviar', 'descartar'])
    expect(rodar([{ tipo: 'limpar' }], r.e).e).toEqual(OCIOSO)
    expect(passoFalar(r.e, { tipo: 'apertar', em: 1 }).efeito).toBe('pedir')
  })
  it('a gravação que cai sozinha (app escondido, erro) volta a ocioso sem envio', () => {
    const r = rodar([{ tipo: 'apertar', em: 0 }, { tipo: 'liberado' }, { tipo: 'pronto' }])
    expect(r.e).toEqual(OCIOSO)
    expect(r.efeitos).toEqual(['pedir'])
  })
})

describe('apertar para falar: antes de gravar', () => {
  const base = { online: true, estadoChave: 'ativa', vozAceita: 1, perguntarAceito: 1, perguntarBolsoAceito: 1, bolso: false }
  it('sem internet, sem chave e sem aceite, nessa ordem', () => {
    expect(bloqueioFalar({ ...base, online: false, estadoChave: 'sem_chave' })).toBe('sem_rede')
    expect(bloqueioFalar({ ...base, estadoChave: 'sem_chave' })).toBe('sem_chave')
    expect(bloqueioFalar({ ...base, estadoChave: 'recusada' })).toBe('sem_chave')
    expect(bloqueioFalar({ ...base, vozAceita: null })).toBe('aviso')
    expect(bloqueioFalar({ ...base, perguntarAceito: null })).toBe('aviso')
    expect(bloqueioFalar(base)).toBeNull()
  })
  it('o aceite novo do Bolso só pesa no Bolso', () => {
    expect(bloqueioFalar({ ...base, perguntarBolsoAceito: null })).toBeNull()
    expect(bloqueioFalar({ ...base, perguntarBolsoAceito: null, bolso: true })).toBe('aviso')
  })
})

describe('apertar para falar: dicas e área do botão', () => {
  it('dica de cada momento', () => {
    expect(dicaFalar({ fase: 'gravando', modo: 'segurar', desde: 0 }, false)).toBe('Solte para enviar')
    expect(dicaFalar({ fase: 'gravando', modo: 'segurar', desde: 0 }, true)).toBe('Solte para cancelar')
    expect(dicaFalar({ fase: 'gravando', modo: 'alternar', desde: 0 }, false)).toBe('Toque para enviar')
    expect(dicaFalar(OCIOSO, false)).toBe('')
  })
  it('soltar um pouco fora ainda vale como dentro; longe, não', () => {
    const r = { left: 100, top: 100, right: 156, bottom: 156 }
    expect(soltouDentro(128, 128, r)).toBe(true)
    expect(soltouDentro(165, 128, r)).toBe(true)
    expect(soltouDentro(200, 128, r)).toBe(false)
    expect(soltouDentro(128, 40, r)).toBe(false)
  })
})
