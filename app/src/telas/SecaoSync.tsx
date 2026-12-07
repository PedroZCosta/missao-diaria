import { useEffect, useRef, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { definirMeta, usarVersao } from '../dados/banco-sync'
import type { Ctx } from '../dados/contexto'
import { exportarBackup } from '../dados/exportar'
import { entrar, sair } from '../dados/sessao'
import { confirmarPrimeira, desistirDaPrimeira, ORDEM_CONTAGENS, sondarPrimeira, type Contagens, type EscolhaPrimeira, type Sondagem } from '../dados/sync'
import { META_SYNC } from '../dados/sync-estado'
import { normalizarEmail, soDigitos, TAMANHO_CODIGO } from '../dominio/sync'
import {
  DESVIO_ALERTA_MS, DIAS_SEM_SYNC_ALERTA, ESPERA_REENVIO_SEG, ICONE_ESTADO, indicadorDe, ladoDaVersao, mensagemDoLogin, milhar, quando, ROTULOS,
  rotuloDaVersao, textoDoEstado, VALIDADE_CODIGO_MS,
} from './sync-textos'

const dataCurta = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`

/** Texto do aviso "O que sai do aparelho" da sincronização (RN112), o mesmo na primeira vez e na consulta. */
function OQueSaiSync() {
  return (
    <>
      <p style={{ marginTop: 8 }}>Ao ligar, seus dados passam a ficar também em um servidor de terceiros (Supabase), pela internet, para aparecerem nos seus outros aparelhos.</p>
      <p style={{ marginTop: 8 }}>Vai para o servidor:</p>
      <ul style={{ margin: '8px 0', paddingLeft: 18 }}>
        <li>todos os seus registros, de todos os dias: peso, sono, energia, treino, dieta, água, metas e gastos;</li>
        <li>sua configuração: nome, agenda, orçamento, renda e metas de poupança;</li>
        <li>seu e-mail, usado só para entrar.</li>
      </ul>
      <p>Não vai: a chave da IA do Falar e os arquivos de backup.</p>
      <p style={{ marginTop: 8 }}><b>Peso, sono e gastos são dados pessoais. Quem administra o servidor consegue ler esses dados; eles não são embaralhados com uma senha só sua.</b></p>
      <p style={{ marginTop: 8 }}>Você pode sair da conta quando quiser, em Ajustes. O app continua funcionando sem internet e o backup continua existindo.</p>
    </>
  )
}

function ListaContagens({ c }: { c: Contagens }) {
  const linhas = ORDEM_CONTAGENS.filter((t) => (c[t] ?? 0) > 0)
  return (
    <ul style={{ margin: '12px 0', paddingLeft: 18 }}>
      {linhas.length ? linhas.map((t) => <li key={t}><span className="num">{milhar(c[t] ?? 0)}</span> {ROTULOS[t]}</li>) : <li>nenhum registro</li>}
    </ul>
  )
}

type Dlg = { tipo: 'aviso' } | { tipo: 'texto' } | { tipo: 'sair' } | { tipo: 'versoes' } | { tipo: 'folha'; s: Sondagem; substituir?: 'so_conta' | 'so_aparelho' } | null

/** Seção "Sincronização" de Ajustes: ligar, e-mail, código, primeira sincronização, estado, versões substituídas e sair (RN110 a RN160). */
export function SecaoSync({ ctx }: { ctx: Ctx }) {
  const { db, dados } = ctx
  const s = dados.sync
  const deps = ctx.sync.deps!
  // "Ver" no aviso de conflito abre Ajustes já na lista de versões
  const [dlg, setDlg] = useState<Dlg>(ctx.sync.abrirVersoes ? { tipo: 'versoes' } : null)
  const [passoEmail, setPassoEmail] = useState(false)
  const [email, setEmail] = useState('')
  const [codigo, setCodigo] = useState('')
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [configEscolhida, setConfigEscolhida] = useState<'conta' | 'aparelho' | null>(null)
  const [palavra, setPalavra] = useState('')
  const [tique, setTique] = useState(() => Date.now())
  const campoCodigo = useRef<HTMLInputElement>(null)
  const trava = useRef(false) // um pedido por toque, mesmo com toque duplo (RN117)

  // "esperando o código" sobrevive a fechar o app (RN121) e some quando o código vence
  const login = s.login && tique - Date.parse(s.login.enviado_em) < VALIDADE_CODIGO_MS ? s.login : null
  const faltam = login ? Math.max(0, ESPERA_REENVIO_SEG - Math.floor((tique - Date.parse(login.enviado_em)) / 1000)) : 0
  useEffect(() => {
    if (!login) return
    const t = setInterval(() => setTique(Date.now()), 1000)
    return () => clearInterval(t)
  }, [login])
  const abrirVersoes = ctx.sync.abrirVersoes
  const fecharVersoes = ctx.sync.fecharVersoes
  useEffect(() => {
    if (abrirVersoes) fecharVersoes()
  }, [abrirVersoes, fecharVersoes])

  const estado = indicadorDe(dados, ctx.sync.online, ctx.sync.ocupado || ocupado)

  async function unico(fn: () => Promise<void>) {
    if (trava.current) return
    trava.current = true
    setOcupado(true)
    try {
      await fn()
    } finally {
      trava.current = false
      setOcupado(false)
    }
  }

  function ligar() {
    setErro('')
    // primeira vez neste aparelho: o aviso vem antes do e-mail e de qualquer chamada (RN112)
    if (!s.avisoAceito) return setDlg({ tipo: 'aviso' })
    setEmail(s.conta ?? '')
    setPassoEmail(true)
  }
  async function aceitarAviso() {
    setDlg(null)
    await definirMeta(db, META_SYNC.aviso, new Date().toISOString())
    await ctx.recarregar()
    setEmail(s.conta ?? '')
    setPassoEmail(true)
  }

  const pedirCodigo = (para: string) => unico(async () => {
    setErro('')
    try {
      await deps.cliente.pedirCodigo(para)
      await definirMeta(db, META_SYNC.login, JSON.stringify({ email: para, enviado_em: new Date().toISOString() }))
      setTique(Date.now())
      setCodigo('')
      setPassoEmail(false)
      await ctx.recarregar()
      ctx.avisar('Se este e-mail estiver liberado, o código chega em instantes.')
    } catch (e) {
      setErro(mensagemDoLogin(e, navigator.onLine))
    }
  })
  function enviarEmail() {
    const normal = normalizarEmail(email)
    if (!normal) return setErro('Confira o e-mail.')
    void pedirCodigo(normal)
  }
  async function trocarEmail() {
    setErro('')
    setEmail(login?.email ?? '')
    await definirMeta(db, META_SYNC.login, null)
    await ctx.recarregar()
    setPassoEmail(true)
  }

  /** Depois de entrar: compara o aparelho com a conta e só pergunta quando há o que decidir (RN126). */
  async function compararEContinuar() {
    const d = await ctx.recarregar()
    if (d.sync.vinculada) {
      await ctx.sync.sincronizar()
      return ctx.avisar('Sincronização ligada.')
    }
    const sondagem = await sondarPrimeira(db, deps)
    if (sondagem.caso === 'vazios' || sondagem.caso === 'identicos') return concluir(sondagem, { modo: 'juntar' })
    setConfigEscolhida(null)
    setPalavra('')
    setDlg({ tipo: 'folha', s: sondagem })
  }
  const verificar = (digitos: string) => unico(async () => {
    if (!login || digitos.length !== TAMANHO_CODIGO) return
    setErro('')
    try {
      await entrar(db, deps.cliente, login.email, digitos, Date.now())
    } catch (e) {
      setCodigo('')
      setErro(mensagemDoLogin(e, navigator.onLine, Date.now() - Date.parse(login.enviado_em) > VALIDADE_CODIGO_MS))
      campoCodigo.current?.focus()
      return
    }
    setCodigo('')
    try {
      await compararEContinuar()
    } catch (e) {
      await ctx.recarregar()
      ctx.avisar(mensagemDoLogin(e, navigator.onLine), 'erro')
    }
  })
  function mudarCodigo(bruto: string) {
    const digitos = soDigitos(bruto)
    setCodigo(digitos)
    setErro('')
    // ao completar, verifica sozinho; o botão "Entrar" faz o mesmo (RN118)
    if (digitos.length === TAMANHO_CODIGO) void verificar(digitos)
  }

  async function concluir(sondagem: Sondagem, escolha: EscolhaPrimeira) {
    setDlg(null)
    try {
      const r = await confirmarPrimeira(db, deps, sondagem, escolha)
      await ctx.recarregar()
      if (r.estado === 'ok') ctx.avisar('Sincronização ligada.')
      else ctx.avisar('A sincronização foi ligada, mas ainda não terminou. Ela continua sozinha quando der.', 'erro')
    } catch (e) {
      await ctx.recarregar()
      ctx.avisar(mensagemDoLogin(e, navigator.onLine), 'erro')
    }
  }
  const escolher = (sondagem: Sondagem, escolha: EscolhaPrimeira) => unico(() => concluir(sondagem, escolha))
  /** "Agora não" ou fechar a folha: sai da conta, sem ter enviado nem baixado nada (RN132). */
  const desistir = () => unico(async () => {
    setDlg(null)
    await desistirDaPrimeira(db, deps)
    await ctx.recarregar()
  })
  const continuarPrimeira = () => unico(async () => {
    try {
      await compararEContinuar()
    } catch (e) {
      ctx.avisar(mensagemDoLogin(e, navigator.onLine), 'erro')
    }
  })

  const sincronizarAgora = () => unico(async () => {
    const r = await ctx.sync.sincronizar()
    if (r?.estado === 'ok') ctx.avisar('Sincronizado.')
  })
  const sairDaConta = (antes: boolean) => unico(async () => {
    setDlg(null)
    if (antes) {
      const r = await ctx.sync.sincronizar()
      if (r?.estado !== 'ok') return ctx.avisar('Não consegui sincronizar agora. Você continua conectado.', 'erro')
    }
    await sair(db, deps.cliente)
    setPassoEmail(false)
    await ctx.recarregar()
    ctx.avisar('Você saiu da conta. Os dados continuam neste aparelho.')
  })
  const usar = (chave: string) => unico(async () => {
    const ok = await usarVersao(db, chave)
    await ctx.recarregar()
    ctx.avisar(ok ? 'Versão trazida de volta.' : 'Não consegui usar esta versão.', ok ? 'ok' : 'erro')
  })
  async function exportarAntes() {
    try {
      await exportarBackup(ctx)
    } catch {
      ctx.avisar('Não consegui exportar. Tente de novo.', 'erro')
    }
  }

  const ultima = s.ultima.ok_em
  const diasSemSync = ultima ? Math.floor((ctx.agora.getTime() - Date.parse(ultima)) / 86_400_000) : 0
  const folha = dlg?.tipo === 'folha' ? dlg : null
  const sond = folha?.s
  const versoes = [...s.substituidas].sort((a, b) => (a.em < b.em ? 1 : -1))

  let corpo
  if (login && (!s.conta || s.expirada)) {
    corpo = (
      <>
        <p style={{ fontSize: 15 }}>Digite o código enviado para <b>{login.email}</b></p>
        <label className="field" style={{ marginTop: 12, display: 'block' }}>
          <span className="lb">Código</span>
          <input ref={campoCodigo} className="fld num" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={24}
            value={codigo} aria-invalid={erro ? true : undefined} onChange={(e) => mudarCodigo(e.target.value)} />
        </label>
        {erro && <p className="err" role="alert">{erro}</p>}
        <button type="button" className="cta" style={{ marginTop: 12 }} disabled={ocupado || codigo.length !== TAMANHO_CODIGO} onClick={() => void verificar(codigo)}>
          {ocupado ? <><span className="gira" />Entrando...</> : 'Entrar'}
        </button>
        <div className="row" style={{ marginTop: 8, gap: 8 }}>
          <button type="button" className="ghost" style={{ paddingLeft: 0 }} disabled={faltam > 0 || ocupado} aria-label="Reenviar código" onClick={() => void pedirCodigo(login.email)}>
            {faltam > 0 ? <span aria-hidden="true">Reenviar em 0:{String(faltam).padStart(2, '0')}</span> : 'Reenviar'}
          </button>
          <button type="button" className="ghost" onClick={() => void trocarEmail()}>Trocar e-mail</button>
        </div>
        <p className="help">Não chegou? Veja o spam. Use o código do e-mail mais recente. No iPhone, use o código: o link abre no Safari e não no app instalado.</p>
      </>
    )
  } else if (passoEmail && (!s.conta || s.expirada)) {
    corpo = (
      <>
        <label className="field" style={{ marginTop: 4, display: 'block' }}>
          <span className="lb">Seu e-mail</span>
          <input className="fld" type="email" inputMode="email" autoComplete="email" autoCorrect="off" autoCapitalize="none" spellCheck={false}
            value={email} aria-invalid={erro ? true : undefined} onChange={(e) => { setEmail(e.target.value); setErro('') }}
            onKeyDown={(e) => { if (e.key === 'Enter') enviarEmail() }} />
        </label>
        {erro && <p className="err" role="alert">{erro}</p>}
        <button type="button" className="cta" style={{ marginTop: 12 }} disabled={ocupado} onClick={enviarEmail}>
          {ocupado ? <><span className="gira" />Enviando...</> : 'Enviar código'}
        </button>
        <button type="button" className="btn2" style={{ marginTop: 8 }} onClick={() => { setPassoEmail(false); setErro('') }}>Cancelar</button>
      </>
    )
  } else if (!s.conta) {
    corpo = (
      <>
        {s.nota === 'conta_apagada' && <p className="err" role="status">A conta foi apagada em outro aparelho. Seus registros continuam aqui.</p>}
        <p className="mut" style={{ fontSize: 14 }}>Veja no Mac o que você registrou no iPhone, sem exportar arquivo. É opcional: sem ligar, tudo fica só neste aparelho.</p>
        <button type="button" className="cta" style={{ marginTop: 12 }} onClick={ligar}>Ligar sincronização</button>
      </>
    )
  } else if (!s.vinculada && !s.expirada) {
    corpo = (
      <>
        <div className="kv"><span>Conta</span><b>{s.conta}</b></div>
        <p className="mut" style={{ fontSize: 14, marginTop: 8 }}>Falta escolher o que fazer com os dados deste aparelho e da conta. Nada foi enviado nem baixado ainda.</p>
        <button type="button" className="cta" style={{ marginTop: 12 }} disabled={ocupado} onClick={() => void continuarPrimeira()}>
          {ocupado ? <><span className="gira" />Comparando...</> : 'Continuar'}
        </button>
        <button type="button" className="btn2" style={{ marginTop: 8 }} disabled={ocupado} onClick={() => void desistir()}>Agora não</button>
      </>
    )
  } else {
    const alerta = estado === 'erro' || estado === 'sessao'
    corpo = (
      <>
        <div className="kv"><span>Conta</span><b>{s.conta}</b></div>
        <div className="kv" style={{ alignItems: 'flex-start', padding: '10px 0' }}>
          <span>Estado</span>
          <b className={`longo ${alerta ? 'alerta' : estado === 'ok' ? 'good' : ''}`} role={alerta ? 'status' : undefined}>
            <Icone nome={ICONE_ESTADO[estado]} />{textoDoEstado(estado, dados, ctx.sync.progresso)}
          </b>
        </div>
        <div className="kv">
          <span>Última sincronização</span>
          {ultima
            ? <b className={`num ${diasSemSync >= DIAS_SEM_SYNC_ALERTA ? 'alerta' : ''}`}>{diasSemSync >= DIAS_SEM_SYNC_ALERTA ? `há ${diasSemSync} dias` : quando(ultima)}</b>
            : <b className="mut">ainda não</b>}
        </div>
        {s.pendentes > 0 && <div className="kv"><span>Esperando</span><b className="num">{milhar(s.pendentes)} {s.pendentes === 1 ? 'alteração' : 'alterações'}</b></div>}
        {s.recusados.length > 0 && (
          <p className="err" role="status">
            {s.recusados.length === 1 ? '1 registro não pôde ser enviado' : `${s.recusados.length} registros não puderam ser enviados`}
            {`: ${s.recusados.slice(0, 3).map((r) => `${ROTULOS[r.tabela] ?? 'configuração'}${r.dia ? ` de ${r.dia.length === 10 ? dataCurta(r.dia) : r.dia}` : ''}`).join(', ')}. `}
            Eles continuam neste aparelho e no backup.
          </p>
        )}
        {typeof s.nota === 'object' && s.nota !== null && (
          <p className="err" role="status">A conta foi restaurada de um backup em {quando(s.nota.restaurada_em)}. {s.nota.perdidas === 1 ? '1 alteração deste aparelho não entrou' : `${s.nota.perdidas} alterações deste aparelho não entraram`}.</p>
        )}
        {Math.abs(s.desvioMs) > DESVIO_ALERTA_MS && <p className="help">O relógio deste aparelho parece errado. Acerte a data e a hora para os registros ficarem na ordem certa.</p>}
        {s.expirada ? (
          <button type="button" className="cta" style={{ marginTop: 12 }} onClick={ligar}>Entrar de novo</button>
        ) : (
          <button type="button" className="btn2" style={{ marginTop: 12 }} disabled={ocupado || ctx.sync.ocupado} onClick={() => void sincronizarAgora()}>
            {ocupado || ctx.sync.ocupado ? <><span className="gira" />Sincronizando...</> : estado === 'erro' ? 'Tentar de novo' : 'Sincronizar agora'}
          </button>
        )}
        {versoes.length > 0 && <button type="button" className="btn2" style={{ marginTop: 8 }} onClick={() => setDlg({ tipo: 'versoes' })}>Versões substituídas ({versoes.length})</button>}
        <button type="button" className="btn2" style={{ marginTop: 8 }} onClick={() => setDlg({ tipo: 'sair' })}>Sair da conta</button>
      </>
    )
  }

  return (
    <>
      <h2 id="sincronizacao">Sincronização</h2>
      <section className="card" style={{ paddingTop: s.conta && !passoEmail ? 4 : undefined }}>
        {corpo}
        <button type="button" className="ghost" style={{ marginTop: 8, paddingLeft: 0 }} onClick={() => setDlg({ tipo: 'texto' })}>O que sai do aparelho</button>
      </section>

      <Dialogo aberto={dlg?.tipo === 'aviso' || dlg?.tipo === 'texto'} aoFechar={() => setDlg(null)} titulo="O que sai do aparelho">
        <OQueSaiSync />
        <div className="acoes">
          {dlg?.tipo === 'aviso' ? (
            <>
              <button type="button" className="cta" onClick={() => void aceitarAviso()}>Entendi, continuar</button>
              <button type="button" className="btn2" onClick={() => setDlg(null)}>Agora não</button>
            </>
          ) : <button type="button" className="btn2" onClick={() => setDlg(null)}>Fechar</button>}
        </div>
      </Dialogo>

      <Dialogo aberto={dlg?.tipo === 'sair'} aoFechar={() => setDlg(null)} titulo="Sair da conta?">
        <p className="mut">Seus registros continuam neste aparelho e no servidor. Este aparelho deixa de enviar e de receber.</p>
        {s.pendentes > 0 && <p style={{ marginTop: 8 }}><b>{s.pendentes === 1 ? '1 alteração ainda não foi enviada.' : `${milhar(s.pendentes)} alterações ainda não foram enviadas.`}</b></p>}
        <div className="acoes">
          {s.pendentes > 0 && ctx.sync.online && !s.expirada && <button type="button" className="cta" onClick={() => void sairDaConta(true)}>Sincronizar e sair</button>}
          <button type="button" className="btn2 danger" onClick={() => void sairDaConta(false)}>{s.pendentes > 0 ? 'Sair mesmo assim' : 'Sair da conta'}</button>
          <button type="button" className="btn2" onClick={() => setDlg(null)}>Cancelar</button>
        </div>
      </Dialogo>

      <Dialogo aberto={dlg?.tipo === 'versoes'} aoFechar={() => setDlg(null)} titulo="Versões substituídas">
        {versoes.length === 0 && <p className="mut">Nenhuma versão guardada.</p>}
        {versoes.map((v) => (
          <div key={v.chave} className="versao">
            <b>{rotuloDaVersao(v)}</b>
            <p>Ficou: {ladoDaVersao(v.tabela, v.ficou)}</p>
            <p>Substituída: {ladoDaVersao(v.tabela, v.perdeu)}</p>
            {v.perdeu.dados && <button type="button" className="ghost" style={{ paddingLeft: 0 }} disabled={ocupado} onClick={() => void usar(v.chave)}>Usar esta versão</button>}
          </div>
        ))}
        <p className="help">Guardadas por 30 dias, só neste aparelho.</p>
        <div className="acoes"><button type="button" className="btn2" onClick={() => setDlg(null)}>Fechar</button></div>
      </Dialogo>

      <Dialogo aberto={folha !== null} aoFechar={() => { if (folha) void desistir() }}
        titulo={!sond ? '' : folha?.substituir === 'so_conta' ? 'Usar só os dados da conta?' : folha?.substituir === 'so_aparelho' ? 'Usar só os dados deste aparelho?'
          : sond.caso === 'A' ? 'Enviar seus dados para a conta?' : sond.caso === 'B' ? 'Baixar os dados da conta?' : 'Este aparelho e a conta têm dados'}>
        {sond && folha && (
          <>
            {sond.contaAnterior && <p className="err" role="status">Este aparelho tem dados sincronizados com {sond.contaAnterior}.</p>}
            {folha.substituir ? (
              <>
                <p className="mut">{folha.substituir === 'so_conta'
                  ? 'Serão apagados deste aparelho, e trocados pelos da conta:'
                  : 'Serão apagados da conta, em todos os aparelhos, e trocados pelos deste aparelho:'}</p>
                <ListaContagens c={folha.substituir === 'so_conta' ? sond.local : sond.remoto} />
                <button type="button" className="btn2" onClick={() => void exportarAntes()}><Icone nome="download" />Exportar backup antes</button>
                <label className="field" style={{ marginTop: 12, display: 'block' }}>
                  <span className="lb">Digite SUBSTITUIR para confirmar</span>
                  <input className="fld" autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false} value={palavra} onChange={(e) => setPalavra(e.target.value)} />
                </label>
                <div className="acoes">
                  <button type="button" className="btn2 danger" disabled={ocupado || palavra.trim().toUpperCase() !== 'SUBSTITUIR'} onClick={() => void escolher(sond, { modo: folha.substituir! })}>
                    {folha.substituir === 'so_conta' ? 'Usar só os da conta' : 'Usar só os deste aparelho'}
                  </button>
                  <button type="button" className="btn2" onClick={() => { setPalavra(''); setDlg({ tipo: 'folha', s: sond }) }}>Voltar</button>
                </div>
              </>
            ) : sond.caso === 'A' ? (
              <>
                <ListaContagens c={sond.local} />
                {sond.desde && <p className="mut">desde {dataCurta(sond.desde)}</p>}
                <p className="mut">A configuração deste aparelho vai junto.</p>
                <div className="acoes">
                  <button type="button" className="cta" disabled={ocupado} onClick={() => void escolher(sond, { modo: 'enviar' })}>Enviar meus dados</button>
                  <button type="button" className="btn2" onClick={() => void desistir()}>Agora não</button>
                </div>
              </>
            ) : sond.caso === 'B' ? (
              <>
                <ListaContagens c={sond.remoto} />
                {sond.ultimaAlteracao && <p className="mut">Última alteração: {quando(sond.ultimaAlteracao)}</p>}
                {sond.configLocal && sond.configNaConta && <p style={{ marginTop: 8 }}>A configuração deste aparelho será trocada pela da conta.</p>}
                <div className="acoes">
                  <button type="button" className="cta" disabled={ocupado} onClick={() => void escolher(sond, { modo: 'baixar' })}>Baixar</button>
                  <button type="button" className="btn2" onClick={() => void desistir()}>Agora não</button>
                </div>
              </>
            ) : (
              <>
                <div className="nums">
                  <div><b>{milhar(sond.soAparelho)}</b>Só neste aparelho</div>
                  <div><b>{milhar(sond.soConta)}</b>Só na conta</div>
                  <div><b>{milhar(sond.iguais)}</b>Iguais nos dois</div>
                  <div><b>{milhar(sond.diferentes)}</b>Diferentes nos dois</div>
                </div>
                <p className="mut">Juntar não apaga nada. Onde os dois têm versões diferentes, fica a mais recente e a outra vai para Versões substituídas.</p>
                <p className="help">Gastos iguais lançados nos dois aparelhos aparecem duas vezes; remova o repetido no Bolso.</p>
                {sond.configDiferente && (
                  <fieldset style={{ border: 0, padding: 0, marginTop: 12 }}>
                    <legend style={{ fontWeight: 700, marginBottom: 8 }}>Configuração e orçamento</legend>
                    <div className="row" style={{ gap: 8 }}>
                      <button type="button" className="chip" aria-pressed={configEscolhida === 'conta'} onClick={() => setConfigEscolhida('conta')}>da conta</button>
                      <button type="button" className="chip" aria-pressed={configEscolhida === 'aparelho'} onClick={() => setConfigEscolhida('aparelho')}>deste aparelho</button>
                    </div>
                  </fieldset>
                )}
                <div className="acoes">
                  <button type="button" className="cta" disabled={ocupado || (sond.configDiferente && !configEscolhida)}
                    onClick={() => void escolher(sond, { modo: 'juntar', config: sond.configDiferente ? configEscolhida ?? undefined : undefined })}>
                    Juntar os dois<span className="selo">recomendado</span>
                  </button>
                  <button type="button" className="btn2" onClick={() => setDlg({ tipo: 'folha', s: sond, substituir: 'so_conta' })}>Usar só os da conta</button>
                  <button type="button" className="btn2" onClick={() => setDlg({ tipo: 'folha', s: sond, substituir: 'so_aparelho' })}>Usar só os deste aparelho</button>
                  <button type="button" className="btn2" onClick={() => void desistir()}>Agora não</button>
                </div>
              </>
            )}
          </>
        )}
      </Dialogo>
    </>
  )
}
