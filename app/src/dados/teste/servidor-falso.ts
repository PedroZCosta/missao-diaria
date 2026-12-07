// Servidor de sincronização falso, em memória, só para testes e para a conferência no navegador. Não entra no app publicado.
// Segue o contrato de `docs/sql/001_sincronizacao.sql` (época, teto de futuro, última alteração vence, lápide, recusa por item)
// e o formato das respostas do Auth e do PostgREST que o cliente espera. Não importa nada do app, para rodar sozinho no Node.

export interface LinhaFalsa {
  user_id: string; tabela: string; id: string; dados: Record<string, unknown> | null; excluido: boolean
  alterado_em: string; device_id: string; formato: number; seq: number
}
export interface RespostaFalsa { status: number; corpo: unknown; cabecalhos?: Record<string, string> }
export interface OpcoesFalso {
  agora?: () => number
  /** Código que o "e-mail" entrega. */
  codigo?: string
  /** E-mails com conta. Os outros recebem a recusa de cadastro desligado. */
  liberados?: string[]
  validadeTokenSeg?: number
  validadeCodigoMs?: number
}

const TABELAS = ['checkins', 'goals', 'weights', 'expenses', 'water_logs', 'rest_days', 'savings_deposits', 'fixed_removals', 'config']
const CINCO_MIN = 5 * 60_000
const CARIMBO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/

class ErroSql extends Error {
  sqlstate: string
  constructor(sqlstate: string, mensagem: string) {
    super(mensagem)
    this.sqlstate = sqlstate
  }
}
const ehObjeto = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

export function criarServidorFalso(op: OpcoesFalso = {}) {
  const agora = op.agora ?? (() => Date.now())
  const iso = (ms: number) => new Date(ms).toISOString()
  const liberados = new Set(op.liberados ?? ['ana@exemplo.com'])
  const linhas = new Map<string, LinhaFalsa>() // chave: user|tabela|id
  const contas = new Map<string, { epoca: number; epoca_em: string }>()
  const codigos = new Map<string, { codigo: string; em: number }>()
  // `criada` é quando o código foi verificado: a renovação mantém, como a sessão do Auth
  const acessos = new Map<string, { user_id: string; email: string; vence: number; criada: number }>()
  const renovacoes = new Map<string, { user_id: string; email: string; criada: number }>()
  const apagados = new Set<string>()
  let seq = 0
  let fichas = 0

  const controle = {
    /** Sem rede: toda chamada falha como falha de `fetch`. */
    offline: false,
    /** Status devolvido a toda chamada (503 para "servidor pausado"), ou nulo. */
    falha: null as number | null,
    /** Pedidos de código recusados por limite de envio. */
    limiteDeEnvio: false,
    /** Motivo de recusa extra por item, para simular um registro que o servidor não aceita. */
    recusar: null as ((item: Record<string, unknown>) => string | null) | null,
    /** Atraso de cada resposta, em ms (só no `fetch`). */
    atrasoMs: 0,
    pedidos: [] as { caminho: string; autorizado: boolean }[],
    /** Erro de SQL devolvido pelas funções listadas (conta não liberada, cota estourada), com o SQLSTATE que o teste escolher. */
    erroSql: null as { funcoes: string[]; sqlstate: string } | null,
    /** Login recente exigido nas funções listadas: sessão criada há mais que `ms` recebe o SQLSTATE dado. */
    loginRecente: null as { funcoes: string[]; ms: number; sqlstate: string } | null,
    /** O token de acesso é um JWT: continua aceito até vencer, mesmo depois de a conta ser apagada (o aparelho vê a época ausente). */
    jwtSobreviveAoApagar: false,
    /** O dono do banco não consegue remover o usuário do Auth: os registros saem e `conta_apagada` volta falso. */
    semPermissaoNoAuth: false,
  }

  const idDe = (email: string) => {
    let h = 0
    for (const c of email) h = (h * 31 + c.charCodeAt(0)) >>> 0
    return `00000000-0000-4000-8000-${h.toString(16).padStart(12, '0')}`
  }
  function novaSessao(user_id: string, email: string, criada = agora()) {
    const access_token = `acesso-ficticio-${++fichas}`
    const refresh_token = `renovacao-ficticia-${++fichas}`
    const expires_in = op.validadeTokenSeg ?? 3600
    acessos.set(access_token, { user_id, email, vence: agora() + expires_in * 1000, criada })
    renovacoes.set(refresh_token, { user_id, email, criada })
    return { access_token, refresh_token, expires_in, token_type: 'bearer', user: { id: user_id, email } }
  }

  // ---------- regras do gatilho e das funções SQL ----------

  function gravarLinha(nova: Omit<LinhaFalsa, 'seq'>): boolean {
    const chave = `${nova.user_id}|${nova.tabela}|${nova.id}`
    let alterado = Date.parse(nova.alterado_em)
    if (alterado > agora() + CINCO_MIN) alterado = agora()
    const alterado_em = iso(alterado)
    const antiga = linhas.get(chave)
    if (antiga && !(alterado_em > antiga.alterado_em || (alterado_em === antiga.alterado_em && nova.device_id > antiga.device_id))) return false
    linhas.set(chave, { ...nova, alterado_em, seq: ++seq })
    return true
  }
  function validarItem(item: unknown): string | null {
    if (!ehObjeto(item)) return 'item_invalido'
    if (typeof item.tabela !== 'string' || !TABELAS.includes(item.tabela)) return 'tabela_desconhecida'
    if (typeof item.id !== 'string' || item.id.length < 1 || item.id.length > 100) return 'id_invalido'
    if ('excluido' in item && typeof item.excluido !== 'boolean') return 'excluido_invalido'
    if (!item.excluido && !ehObjeto(item.dados)) return 'dados_invalidos'
    if (!item.excluido && JSON.stringify(item.dados).length > 524288) return 'dados_grandes'
    if (typeof item.formato !== 'number' || !/^[1-9][0-9]{0,3}$/.test(String(item.formato))) return 'formato_invalido'
    if (typeof item.alterado_em !== 'string' || !CARIMBO.test(item.alterado_em) || Number(item.alterado_em.slice(0, 4)) < 2000 || Number.isNaN(Date.parse(item.alterado_em))) return 'alterado_em_invalido'
    return controle.recusar?.(item) ?? null
  }
  function validarAparelho(d: unknown): asserts d is string {
    if (typeof d !== 'string' || d.length < 8 || d.length > 64 || /[^0-9A-Za-z_-]/.test(d)) throw new ErroSql('22023', 'Identificador do aparelho inválido.')
  }
  const daConta = (uid: string) => [...linhas.values()].filter((l) => l.user_id === uid)

  /** Conta removida do Auth: a chave estrangeira com o usuário recusa qualquer gravação. */
  const exigirUsuario = (uid: string) => {
    if (apagados.has(uid)) throw new ErroSql('23503', 'Usuário inexistente.')
  }

  function syncEnviar(uid: string, p: Record<string, unknown>) {
    exigirUsuario(uid)
    validarAparelho(p.p_device_id)
    if (!Array.isArray(p.p_mudancas)) throw new ErroSql('22023', 'O lote de mudanças precisa ser uma lista.')
    if (p.p_mudancas.length > 500) throw new ErroSql('22023', 'Lote acima de 500 mudanças.')
    const epocaDoAparelho = typeof p.p_epoca === 'number' ? p.p_epoca : null
    let conta = contas.get(uid)
    if (!conta) {
      if (epocaDoAparelho !== null) return { agora: iso(agora()), epoca: null, epoca_em: null, epoca_divergente: true, resultados: [] }
      conta = { epoca: ++seq, epoca_em: iso(agora()) }
      contas.set(uid, conta)
    } else if (epocaDoAparelho !== null && epocaDoAparelho !== conta.epoca) {
      return { agora: iso(agora()), epoca: conta.epoca, epoca_em: conta.epoca_em, epoca_divergente: true, resultados: [] }
    }
    const itens = p.p_mudancas as unknown[]
    const motivos = itens.map(validarItem)
    const efetivo = (i: number) => {
      const ms = Date.parse((itens[i] as { alterado_em: string }).alterado_em)
      return ms > agora() + CINCO_MIN ? agora() : ms
    }
    const escolhido = new Map<string, number>()
    itens.forEach((item, i) => {
      if (motivos[i]) return
      const m = item as { tabela: string; id: string }
      const chave = `${m.tabela}|${m.id}`
      const atual = escolhido.get(chave)
      if (atual === undefined || efetivo(i) >= efetivo(atual)) escolhido.set(chave, i)
    })
    const gravados = new Set<number>()
    for (const i of escolhido.values()) {
      const m = itens[i] as { tabela: string; id: string; dados: Record<string, unknown>; excluido?: boolean; alterado_em: string; formato: number }
      const excluido = Boolean(m.excluido)
      if (gravarLinha({ user_id: uid, tabela: m.tabela, id: m.id, dados: excluido ? null : structuredClone(m.dados), excluido, alterado_em: m.alterado_em, device_id: p.p_device_id, formato: m.formato })) gravados.add(i)
    }
    const resultados = itens.map((item, i) => {
      const o = ehObjeto(item) ? item : {}
      if (motivos[i]) return { tabela: o.tabela ?? null, id: o.id ?? null, estado: 'recusado', motivo: motivos[i] }
      return { tabela: o.tabela, id: o.id, estado: gravados.has(i) ? 'aplicado' : 'ignorado' }
    })
    return { agora: iso(agora()), epoca: conta.epoca, epoca_em: conta.epoca_em, epoca_divergente: false, resultados }
  }

  function syncReceber(uid: string, p: Record<string, unknown>) {
    const cursor = Math.max(Number(p.p_cursor ?? 0) || 0, 0)
    const limite = Math.min(Math.max(Number(p.p_limite ?? 500) || 500, 1), 500)
    const depois = daConta(uid).filter((l) => l.seq > cursor).sort((a, b) => a.seq - b.seq)
    const pagina = depois.slice(0, limite)
    const conta = contas.get(uid)
    return {
      agora: iso(agora()), epoca: conta?.epoca ?? null, epoca_em: conta?.epoca_em ?? null,
      cursor: pagina.length ? pagina[pagina.length - 1].seq : cursor, tem_mais: depois.length > pagina.length,
      registros: pagina.map((l) => ({ tabela: l.tabela, id: l.id, dados: structuredClone(l.dados), excluido: l.excluido, alterado_em: l.alterado_em, device_id: l.device_id, formato: l.formato, seq: l.seq })),
    }
  }

  function syncSubstituirTudo(uid: string, p: Record<string, unknown>) {
    if (String(p.p_confirmacao ?? '').trim().toUpperCase() !== 'SUBSTITUIR') throw new ErroSql('22023', 'Confirmação ausente: envie a palavra SUBSTITUIR.')
    exigirUsuario(uid)
    validarAparelho(p.p_device_id)
    if (!Array.isArray(p.p_mudancas)) throw new ErroSql('22023', 'O conteúdo precisa ser uma lista.')
    if (p.p_mudancas.length > 20000) throw new ErroSql('22023', 'Conteúdo acima de 20.000 registros.')
    const escopo = Array.isArray(p.p_tabelas) ? (p.p_tabelas as string[]) : null
    if (escopo && escopo.some((t) => !TABELAS.includes(t))) throw new ErroSql('22023', 'Tabela desconhecida em p_tabelas.')
    const itens = p.p_mudancas as { tabela: string; id: string; dados: Record<string, unknown>; excluido?: boolean; formato: number }[]
    const vistos = new Set<string>()
    itens.forEach((item, i) => {
      const motivo = validarItem(item) ?? (item.excluido ? 'lapide_nao_permitida' : escopo && !escopo.includes(item.tabela) ? 'tabela_fora_do_escopo' : null)
      if (motivo) throw new ErroSql('22023', `Item ${i + 1} recusado: ${motivo}. Nada foi alterado.`)
      if (vistos.has(`${item.tabela}|${item.id}`)) throw new ErroSql('22023', 'Há registro repetido no conteúdo. Nada foi alterado.')
      vistos.add(`${item.tabela}|${item.id}`)
    })
    const maior = daConta(uid).reduce((m, l) => Math.max(m, Date.parse(l.alterado_em)), 0)
    const carimbo = iso(Math.max(agora(), maior + 1))
    for (const m of itens) {
      linhas.set(`${uid}|${m.tabela}|${m.id}`, { user_id: uid, tabela: m.tabela, id: m.id, dados: structuredClone(m.dados), excluido: false, alterado_em: carimbo, device_id: p.p_device_id, formato: m.formato, seq: ++seq })
    }
    let lapides = 0
    for (const l of daConta(uid)) {
      if (l.excluido || l.alterado_em >= carimbo || (escopo && !escopo.includes(l.tabela))) continue
      linhas.set(`${uid}|${l.tabela}|${l.id}`, { ...l, excluido: true, dados: null, alterado_em: carimbo, device_id: p.p_device_id, seq: ++seq })
      lapides++
    }
    const conta = { epoca: ++seq, epoca_em: iso(agora()) }
    contas.set(uid, conta)
    return { agora: iso(agora()), epoca: conta.epoca, epoca_em: conta.epoca_em, carimbo, gravados: itens.length, lapides }
  }

  function syncApagarTudo(uid: string, p: Record<string, unknown>) {
    if (String(p.p_confirmacao ?? '').trim().toUpperCase() !== 'APAGAR') throw new ErroSql('22023', 'Confirmação ausente: envie a palavra APAGAR.')
    const dela = daConta(uid)
    for (const l of dela) linhas.delete(`${uid}|${l.tabela}|${l.id}`)
    contas.delete(uid)
    if (controle.semPermissaoNoAuth) return { agora: iso(agora()), registros_apagados: dela.length, conta_apagada: false }
    apagados.add(uid)
    if (!controle.jwtSobreviveAoApagar) for (const [t, s] of acessos) if (s.user_id === uid) acessos.delete(t)
    for (const [t, s] of renovacoes) if (s.user_id === uid) renovacoes.delete(t)
    return { agora: iso(agora()), registros_apagados: dela.length, conta_apagada: true }
  }

  const FUNCOES: Record<string, (uid: string, p: Record<string, unknown>) => unknown> = {
    sync_enviar: syncEnviar, sync_receber: syncReceber, sync_substituir_tudo: syncSubstituirTudo, sync_apagar_tudo: syncApagarTudo,
  }

  // ---------- HTTP ----------

  function responder(url: string, cabecalhos: Record<string, string>, corpoTexto: string | null): RespostaFalsa {
    const u = new URL(url)
    const cab = Object.fromEntries(Object.entries(cabecalhos).map(([k, v]) => [k.toLowerCase(), v]))
    const autorizacao = cab.authorization?.replace(/^Bearer /, '') ?? ''
    controle.pedidos.push({ caminho: u.pathname, autorizado: Boolean(autorizacao) })
    if (controle.falha) return { status: controle.falha, corpo: { message: 'indisponível' } }
    if (!cab.apikey) return { status: 401, corpo: { message: 'No API key found in request' } }
    let corpo: Record<string, unknown> = {}
    try {
      corpo = corpoTexto ? JSON.parse(corpoTexto) : {}
    } catch { /* corpo ilegível vale como vazio */ }
    const email = typeof corpo.email === 'string' ? corpo.email : ''

    if (u.pathname === '/auth/v1/otp') {
      if (controle.limiteDeEnvio) return { status: 429, corpo: { code: 429, error_code: 'over_email_send_rate_limit', msg: 'limite' }, cabecalhos: { 'Retry-After': '180' } }
      if (!liberados.has(email) || apagados.has(idDe(email))) return { status: 422, corpo: { code: 422, error_code: 'otp_disabled', msg: 'Signups not allowed for otp' } }
      codigos.set(email, { codigo: op.codigo ?? '123456', em: agora() })
      return { status: 200, corpo: {} }
    }
    if (u.pathname === '/auth/v1/verify') {
      const c = codigos.get(email)
      if (corpo.type !== 'email') return { status: 400, corpo: { code: 400, error_code: 'validation_failed', msg: 'tipo' } }
      if (!c || c.codigo !== corpo.token || agora() - c.em > (op.validadeCodigoMs ?? 3_600_000)) return { status: 403, corpo: { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' } }
      codigos.delete(email)
      return { status: 200, corpo: novaSessao(idDe(email), email) }
    }
    if (u.pathname === '/auth/v1/token') {
      const r = renovacoes.get(String(corpo.refresh_token ?? ''))
      if (!r) return { status: 400, corpo: { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' } }
      renovacoes.delete(String(corpo.refresh_token))
      return { status: 200, corpo: novaSessao(r.user_id, r.email, r.criada) }
    }
    if (u.pathname === '/auth/v1/logout') {
      acessos.delete(autorizacao)
      return { status: 204, corpo: null }
    }
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const sessao = acessos.get(autorizacao)
      if (!sessao) return { status: 401, corpo: { code: 'PGRST301', message: 'JWT inválido', details: null, hint: null } }
      if (sessao.vence <= agora()) return { status: 401, corpo: { code: 'PGRST303', message: 'JWT expired', details: null, hint: null } }
      const nome = u.pathname.slice('/rest/v1/rpc/'.length)
      const funcao = FUNCOES[nome]
      if (!funcao) return { status: 404, corpo: { code: 'PGRST202', message: 'função não encontrada', details: null, hint: null } }
      try {
        if (controle.erroSql?.funcoes.includes(nome)) throw new ErroSql(controle.erroSql.sqlstate, 'recusado pelo servidor')
        const lr = controle.loginRecente
        if (lr?.funcoes.includes(nome) && agora() - sessao.criada > lr.ms) throw new ErroSql(lr.sqlstate, 'login recente exigido')
        return { status: 200, corpo: funcao(sessao.user_id, corpo) }
      } catch (e) {
        if (!(e instanceof ErroSql)) throw e
        return { status: e.sqlstate === '42501' ? 403 : 400, corpo: { code: e.sqlstate, message: e.message, details: null, hint: null } }
      }
    }
    return { status: 404, corpo: { message: 'rota desconhecida' } }
  }

  /** `fetch` falso para o cliente do app nos testes. */
  async function fetchFalso(entrada: string, init?: RequestInit): Promise<Response> {
    if (controle.offline) throw new TypeError('Failed to fetch')
    if (controle.atrasoMs) await new Promise((ok) => setTimeout(ok, controle.atrasoMs))
    const r = responder(entrada, (init?.headers ?? {}) as Record<string, string>, typeof init?.body === 'string' ? init.body : null)
    return new Response(r.corpo === null || r.status === 204 ? null : JSON.stringify(r.corpo), { status: r.status, headers: { 'Content-Type': 'application/json', ...r.cabecalhos } })
  }

  return {
    controle,
    responder,
    fetch: fetchFalso,
    idDe,
    /** Linhas guardadas de uma conta, em ordem de `seq`. */
    linhas: (email: string) => daConta(idDe(email)).sort((a, b) => a.seq - b.seq),
    vivos: (email: string) => daConta(idDe(email)).filter((l) => !l.excluido),
    /** Vence todos os tokens de acesso (o de renovação continua valendo). */
    vencerAcessos: () => acessos.forEach((s) => { s.vence = 0 }),
    /** Derruba todas as sessões: nem o token de renovação vale mais. */
    revogarSessoes: () => {
      acessos.clear()
      renovacoes.clear()
    },
    tudoComoTexto: () => JSON.stringify([...linhas.values()]),
  }
}
export type ServidorFalso = ReturnType<typeof criarServidorFalso>
