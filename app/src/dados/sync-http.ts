// Único arquivo que conhece endereços e formatos do Supabase (Auth e PostgREST). Sem biblioteca: `fetch` puro.
// Tudo o que ainda não foi conferido num projeto real fica em SUPABASE, logo abaixo, para ajustar num lugar só.

/**
 * Pontos a confirmar com o projeto real (ver o relatório da entrega):
 * 1. `tipoVerificacao`: valor de `type` aceito em /auth/v1/verify para o código do e-mail.
 * 2. `campoCodigoErro`: campos do corpo de erro que trazem o código (Auth usa `error_code`, PostgREST usa `code`).
 * 3. `statusSessao` e `codigosSessao`: como chega "sem sessão" (SQLSTATE 42501 e token vencido).
 * 4. `statusInvalido` e `codigosInvalido`: como chega a recusa de um lote inteiro (SQLSTATE 22023).
 * 5. `codigosEmailNaoLiberado`: resposta do pedido de código para e-mail sem conta, com o cadastro desligado.
 * 6. `codigosContaNaoLiberada`, `codigosCotaEstourada` e `codigosLoginRecente`: SQLSTATE próprios que o SQL ainda vai fixar.
 *    Os valores abaixo são provisórios: troque aqui quando o script do banco definir os definitivos.
 * 7. `codigosContaApagada`: resposta da renovação quando o usuário não existe mais no servidor.
 * 8. `loginRecenteMs`: idade máxima do login para apagar os dados do servidor (o mesmo prazo que o SQL exigir).
 */
export const SUPABASE = {
  caminhos: {
    pedirCodigo: '/auth/v1/otp',
    verificarCodigo: '/auth/v1/verify',
    renovar: '/auth/v1/token?grant_type=refresh_token',
    sair: '/auth/v1/logout?scope=local',
    rpc: '/rest/v1/rpc/',
  },
  tipoVerificacao: 'email',
  campoCodigoErro: ['error_code', 'code'],
  statusSessao: [401],
  codigosSessao: ['42501', 'PGRST301', 'PGRST302', 'PGRST303', 'bad_jwt', 'session_not_found', 'session_expired'],
  statusInvalido: [400, 422],
  codigosInvalido: ['22023'],
  codigosSemEspaco: ['53100', '53400'],
  /** Conta fora da lista de liberadas do servidor: "Este e-mail não está liberado neste servidor." */
  codigosContaNaoLiberada: ['MD001'],
  /** Cota de registros por conta estourada: "O servidor recusou novos registros: limite de armazenamento atingido." */
  codigosCotaEstourada: ['MD002', 'MD003'],
  /** O servidor pede login recente para apagar ou substituir tudo. */
  codigosLoginRecente: ['MD005'],
  codigosContaApagada: ['user_not_found'],
  loginRecenteMs: 10 * 60_000,
  statusCodigoRecusado: [400, 401, 403, 422],
  statusRenovacaoRecusada: [400, 401, 403],
  codigosEmailNaoLiberado: ['otp_disabled', 'signup_disabled', 'user_not_found', 'email_address_not_authorized'],
  codigosEmailInvalido: ['validation_failed', 'email_address_invalid'],
  tempoLimiteMs: 20_000,
} as const

export interface ConfigServidor { url: string; chave: string }

/**
 * Endereço do projeto e chave pública vêm do build (`VITE_SUPABASE_URL` e `VITE_SUPABASE_KEY`). Sem as duas, não há sincronização.
 * Só `https://` serve: e-mail, código e tokens nunca trafegam sem TLS. A única exceção é `http://localhost` (ou 127.0.0.1) no servidor de desenvolvimento.
 */
export function configDoBuild(env: Record<string, unknown> = import.meta.env): ConfigServidor | null {
  const url = typeof env.VITE_SUPABASE_URL === 'string' ? env.VITE_SUPABASE_URL.trim().replace(/\/+$/, '') : ''
  const chave = typeof env.VITE_SUPABASE_KEY === 'string' ? env.VITE_SUPABASE_KEY.trim() : ''
  const segura = /^https:\/\/[^\s/]+\S*$/.test(url)
  const local = env.DEV === true && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/.test(url)
  return (segura || local) && chave ? { url, chave } : null
}

export type TipoErroHttp = 'rede' | 'sessao' | 'limite' | 'invalido' | 'servidor' | 'codigo' | 'sem_espaco' | 'nao_liberada' | 'cota' | 'login_recente' | 'conta_apagada'

/** Erro de qualquer chamada. A mensagem nunca leva token, e-mail nem conteúdo de registro (RN174). */
export class ErroHttp extends Error {
  readonly tipo: TipoErroHttp
  readonly status: number
  readonly codigo: string
  /** Espera pedida pelo serviço (cabeçalho Retry-After), em segundos, quando houver. */
  readonly esperaSeg: number | null
  constructor(tipo: TipoErroHttp, status = 0, codigo = '', esperaSeg: number | null = null) {
    super(`Sincronização: ${tipo}${status ? ` (${status})` : ''}`)
    this.name = 'ErroHttp'
    this.tipo = tipo
    this.status = status
    this.codigo = codigo
    this.esperaSeg = esperaSeg
  }
}

export interface SessaoRemota { user_id: string; email: string; access_token: string; refresh_token: string; expira_em_seg: number }

export interface ClienteSync {
  /**
   * Pede o código por e-mail. Não lança para e-mail não liberado, e a tela trata as duas respostas do mesmo jeito (RN124).
   * `nao_liberado` só serve ao aparelho que já tinha uma sessão dessa mesma conta: para ele, quer dizer que a conta foi apagada (RN162).
   */
  pedirCodigo(email: string): Promise<'enviado' | 'nao_liberado'>
  verificarCodigo(email: string, codigo: string): Promise<SessaoRemota>
  renovar(refreshToken: string): Promise<SessaoRemota>
  sair(accessToken: string): Promise<void>
  rpc<T>(nome: string, corpo: Record<string, unknown>, accessToken: string): Promise<T>
}

type Fetch = (entrada: string, init?: RequestInit) => Promise<Response>
type Contexto = 'pedir' | 'verificar' | 'renovar' | 'sair' | 'rpc'

const lista = (x: readonly (string | number)[]) => x as readonly unknown[]

function codigoDoCorpo(corpo: unknown): string {
  if (typeof corpo !== 'object' || corpo === null) return ''
  for (const campo of SUPABASE.campoCodigoErro) {
    const v = (corpo as Record<string, unknown>)[campo]
    if (typeof v === 'string' && v) return v
  }
  return ''
}

/** Traduz status e código do corpo no tipo de erro que o app trata. O texto do corpo (`msg`, `message`) nunca é usado. */
export function classificarErro(contexto: Contexto, status: number, codigo: string, esperaSeg: number | null = null): ErroHttp {
  const e = (tipo: TipoErroHttp) => new ErroHttp(tipo, status, codigo, esperaSeg)
  if (status === 429) return e('limite')
  if (lista(SUPABASE.codigosSemEspaco).includes(codigo)) return e('sem_espaco')
  if (lista(SUPABASE.codigosContaNaoLiberada).includes(codigo)) return e('nao_liberada')
  if (lista(SUPABASE.codigosCotaEstourada).includes(codigo)) return e('cota')
  if (contexto === 'renovar' && lista(SUPABASE.codigosContaApagada).includes(codigo)) return e('conta_apagada')
  if (contexto === 'rpc') {
    if (lista(SUPABASE.codigosLoginRecente).includes(codigo)) return e('login_recente')
    if (lista(SUPABASE.statusSessao).includes(status) || lista(SUPABASE.codigosSessao).includes(codigo)) return e('sessao')
    if (lista(SUPABASE.codigosInvalido).includes(codigo)) return e('invalido')
    if (status >= 500 || status === 404) return e('servidor')
    return e(lista(SUPABASE.statusInvalido).includes(status) ? 'invalido' : 'servidor')
  }
  if (status >= 500) return e('servidor')
  if (contexto === 'verificar') return e(lista(SUPABASE.statusCodigoRecusado).includes(status) ? 'codigo' : 'servidor')
  if (contexto === 'renovar') return e(lista(SUPABASE.statusRenovacaoRecusada).includes(status) ? 'sessao' : 'servidor')
  return e(lista(SUPABASE.statusInvalido).includes(status) ? 'invalido' : 'servidor')
}

function sessaoDoCorpo(corpo: unknown): SessaoRemota {
  const c = (corpo ?? {}) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; user?: { id?: unknown; email?: unknown } }
  if (typeof c.access_token !== 'string' || typeof c.refresh_token !== 'string' || typeof c.user?.id !== 'string') throw new ErroHttp('servidor', 200, 'resposta_sem_sessao')
  return {
    user_id: c.user.id, email: typeof c.user.email === 'string' ? c.user.email : '',
    access_token: c.access_token, refresh_token: c.refresh_token,
    expira_em_seg: typeof c.expires_in === 'number' && c.expires_in > 0 ? c.expires_in : 3600,
  }
}

export function criarCliente(opcoes: ConfigServidor & { fetch?: Fetch; tempoLimiteMs?: number }): ClienteSync {
  const base = opcoes.url.replace(/\/+$/, '')
  const buscar: Fetch = opcoes.fetch ?? ((entrada, init) => fetch(entrada, init))
  const limite = opcoes.tempoLimiteMs ?? SUPABASE.tempoLimiteMs

  async function chamar(contexto: Contexto, caminho: string, corpo: unknown, accessToken?: string): Promise<unknown> {
    const controle = new AbortController()
    const relogio = setTimeout(() => controle.abort(), limite)
    let resposta: Response
    try {
      resposta = await buscar(base + caminho, {
        method: 'POST',
        headers: {
          apikey: opcoes.chave,
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        cache: 'no-store',
        signal: controle.signal,
      })
    } catch {
      // sem rede, tempo esgotado ou bloqueio do navegador: o motor decide se é "sem rede" ou "servidor não respondeu"
      throw new ErroHttp('rede')
    } finally {
      clearTimeout(relogio)
    }
    let lido: unknown = null
    try {
      const texto = await resposta.text()
      lido = texto ? JSON.parse(texto) : null
    } catch { /* corpo vazio ou ilegível: vale só o status */ }
    if (resposta.ok) return lido
    const espera = Number(resposta.headers.get('Retry-After'))
    throw classificarErro(contexto, resposta.status, codigoDoCorpo(lido), Number.isFinite(espera) && espera > 0 ? espera : null)
  }

  return {
    async pedirCodigo(email) {
      try {
        // `create_user: false`: o app nunca cria conta; quem libera o e-mail é o dono do servidor
        await chamar('pedir', SUPABASE.caminhos.pedirCodigo, { email, create_user: false })
        return 'enviado'
      } catch (e) {
        // e-mail não liberado se comporta igual ao liberado, sem revelar quais existem (RN124)
        if (e instanceof ErroHttp && e.tipo === 'invalido' && !lista(SUPABASE.codigosEmailInvalido).includes(e.codigo)) {
          return lista(SUPABASE.codigosEmailNaoLiberado).includes(e.codigo) ? 'nao_liberado' : 'enviado'
        }
        throw e
      }
    },
    async verificarCodigo(email, codigo) {
      return sessaoDoCorpo(await chamar('verificar', SUPABASE.caminhos.verificarCodigo, { type: SUPABASE.tipoVerificacao, email, token: codigo }))
    },
    async renovar(refreshToken) {
      return sessaoDoCorpo(await chamar('renovar', SUPABASE.caminhos.renovar, { refresh_token: refreshToken }))
    },
    async sair(accessToken) {
      await chamar('sair', SUPABASE.caminhos.sair, undefined, accessToken)
    },
    async rpc<T>(nome: string, corpo: Record<string, unknown>, accessToken: string) {
      return (await chamar('rpc', SUPABASE.caminhos.rpc + nome, corpo, accessToken)) as T
    },
  }
}
