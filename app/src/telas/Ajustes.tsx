import { useRef, useState } from 'react'
import { AvisoPerguntar } from '../componentes/Conversar'
import { AvisoVoz } from '../componentes/Gravador'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { apagarChaveIa, importarConfiguracao, importarTabelas, lerChaveIa, marcarChaveIa, salvarChaveIa } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { primeiroDiaComDados } from '../dados/derivados'
import { exportarBackup } from '../dados/exportar'
import { testarChave } from '../dados/ia'
import { restaurarComConta } from '../dados/sync'
import { ErroHttp } from '../dados/sync-http'
import { entradasDe, meDevemDe } from '../dominio/bolso'
import { backupAtrasado, tabelasDaVersao, validarArquivoConfiguracao, validarBackup, type ResultadoBackup } from '../dominio/backup'
import { dataCompleta, localDe } from '../dominio/datas'
import { reais } from '../dominio/dinheiro'
import { CONFIG } from '../dominio/config'
import { mascararChave, MENSAGEM_ERRO, validarChave } from '../dominio/falar'
import { agendaEstaVazia, type Personalizacao } from '../dominio/personalizacao'
import { TABELAS_SYNC } from '../dominio/sync'
import { BotaoImportar } from './BolsoImportar'
import { SecaoDieta } from './SecaoDieta'
import { BotaoOrcamento } from './BolsoOrcamento'
import { SecaoAreas } from './SecaoAreas'
import { SecaoSync } from './SecaoSync'
import { MENSAGEM_COTA, MENSAGEM_NAO_LIBERADA, milhar, quando, ROTULOS } from './sync-textos'


export function Ajustes({ ctx }: { ctx: Ctx }) {
  const { dados, db, hoje } = ctx
  const arquivo = useRef<HTMLInputElement>(null)
  const arquivoConfig = useRef<HTMLInputElement>(null)
  const [erroConfig, setErroConfig] = useState('')
  const [configPendente, setConfigPendente] = useState<Personalizacao | null>(null)
  const [arquivoPendente, setArquivoPendente] = useState('') // nome do arquivo, para a origem da renda (RN363)
  const [erro, setErro] = useState('')
  const [pendente, setPendente] = useState<Extract<ResultadoBackup, { ok: true }> | null>(null)
  const atrasado = backupAtrasado(dados.ultimoExport, primeiroDiaComDados(dados), hoje)
  // conta conectada (mesmo com a sessão expirada): os textos deixam de dizer "só neste aparelho" (RN115)
  const conta = ctx.sync.deps ? dados.sync.conta : null
  // restaurar com conta troca também a conta: precisa de rede, sessão válida e a primeira sincronização concluída (RN165)
  const podeRestaurarNaConta = ctx.sync.online && !dados.sync.expirada && dados.sync.vinculada
  // RN393: backup de antes da v7 com configuração troca o bolso inteiro e leva as entradas extras e os me devem de agora
  const nEntradas = entradasDe(dados.config.bolso).length
  const nDevem = meDevemDe(dados.config.bolso).length
  const avisoExtras = pendente?.configuracao && pendente.backup.schema_version <= 6 && nEntradas + nDevem > 0
    ? <p className="mut">Este backup é de antes das entradas extras. {nEntradas === 1 ? 'A entrada extra' : `As ${nEntradas} entradas extras`} e {nDevem === 1 ? 'o me devem' : `os ${nDevem} me devem`} de agora serão apagados.</p>
    : null
  const [palavra, setPalavra] = useState('')
  const [restaurando, setRestaurando] = useState(false)
  const totalAtual = TABELAS_SYNC.reduce((n, t) => n + dados[t].length, 0)

  const [exportando, setExportando] = useState(false)
  async function exportar() {
    if (exportando) return
    setExportando(true)
    try {
      await exportarBackup(ctx)
    } catch {
      ctx.avisar('Não consegui exportar. Tente de novo.', 'erro')
    } finally {
      setExportando(false)
    }
  }

  async function escolher(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    setErro('')
    if (!f) return
    let bruto: unknown
    try {
      bruto = JSON.parse(await f.text())
    } catch {
      return setErro('Não consegui ler o arquivo. Escolha um arquivo de backup exportado pelo app.')
    }
    const r = validarBackup(bruto)
    if (!r.ok) return setErro(r.erro)
    setPalavra('')
    setPendente(r)
  }

  /** Com conta conectada: a conta é trocada primeiro, numa chamada só, e depois o aparelho. Se a chamada falhar, nada mudou (RN166). */
  async function confirmarNaConta() {
    if (!pendente || !ctx.sync.deps || restaurando) return
    setRestaurando(true)
    try {
      const r = await restaurarComConta(db, ctx.sync.deps, pendente, hoje)
      setPendente(null)
      await ctx.recarregar()
      if (r === 'ok') ctx.avisar('Backup restaurado neste aparelho e na conta.')
      else ctx.avisar('A conta foi restaurada, mas este aparelho não terminou de gravar. Toque em Sincronizar agora.', 'erro')
    } catch (e) {
      setPendente(null)
      await ctx.recarregar()
      const tipo = e instanceof ErroHttp ? e.tipo : null
      ctx.avisar(tipo === 'login_recente' ? 'O servidor pede um login recente para restaurar. Saia da conta, entre de novo e restaure. Nada foi alterado.'
        : tipo === 'nao_liberada' ? `${MENSAGEM_NAO_LIBERADA} Nada foi alterado.`
          : tipo === 'cota' ? `${MENSAGEM_COTA} Nada foi alterado.`
            : e instanceof ErroHttp && e.codigo === 'acima_do_limite' ? 'Este backup passa de 20.000 registros, o limite para restaurar na conta. Saia da conta para restaurar só neste aparelho.'
              : 'Não consegui restaurar. Nada foi alterado.', 'erro')
    } finally {
      setRestaurando(false)
    }
  }

  async function confirmarImport() {
    if (!pendente) return
    try {
      await importarTabelas(db, pendente.tabelas, pendente.configuracao, hoje)
      setPendente(null)
      await ctx.recarregar()
      ctx.avisar('Backup restaurado. Os dados deste aparelho foram substituídos.')
    } catch {
      setPendente(null)
      ctx.avisar('Não consegui importar. Nada foi alterado.', 'erro')
    }
  }

  async function escolherConfig(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    setErroConfig('')
    if (!f) return
    let bruto: unknown
    try {
      bruto = JSON.parse(await f.text())
    } catch {
      return setErroConfig('Não consegui ler o arquivo. Escolha um arquivo de configuração do app.')
    }
    const r = validarArquivoConfiguracao(bruto)
    if (!r.ok) return setErroConfig(r.erro)
    setArquivoPendente(f.name)
    setConfigPendente(r.config)
  }

  async function confirmarConfig() {
    if (!configPendente) return
    try {
      await importarConfiguracao(db, configPendente, hoje, arquivoPendente)
      setConfigPendente(null)
      await ctx.recarregar()
      ctx.avisar('Configuração importada.')
    } catch {
      setConfigPendente(null)
      ctx.avisar('Não consegui importar. Nada foi alterado.', 'erro')
    }
  }

  async function pedirPersistencia() {
    const ok = (await navigator.storage?.persist?.()) ?? false
    ctx.avisar(ok ? 'Armazenamento protegido neste aparelho.' : 'O navegador não concedeu agora. Tente depois de instalar o app.', ok ? 'ok' : 'erro')
    await ctx.recarregar()
  }

  return (
    <>
      <header className="top"><div className="sp"><h1>Ajustes</h1><p className="sub">{conta
        ? `Seus dados ficam neste aparelho e na sua conta de sincronização.${dados.falar.estado === 'sem_chave' ? '' : ` ${SAI_PARA_A_IA}`}`
        : dados.falar.estado === 'sem_chave'
          ? 'Seus dados ficam só neste aparelho.'
          : `Seus dados ficam neste aparelho. ${SAI_PARA_A_IA}`}</p></div></header>

      <div className="grade tres">
      <div className="coluna">
      {ctx.sync.deps && <SecaoSync ctx={ctx} />}

      <h2>Backup</h2>
      <section className="card dest">
        <div className="kv">
          <span>Último backup</span>
          {dados.ultimoExport
            ? <b className={`num ${atrasado ? 'alerta' : 'good'}`}><Icone nome={atrasado ? 'alert' : 'check'} />{quando(dados.ultimoExport)}{atrasado ? ', atrasado' : ''}</b>
            : <b className={atrasado ? 'alerta' : 'mut'}>{atrasado && <Icone nome="alert" />}nunca feito</b>}
        </div>
        {atrasado && (
          <div className="banner" role="status" style={{ marginTop: 8, marginBottom: 0 }}>
            <Icone nome="alert" /><span>Faz mais de {CONFIG.backupWarnDays} dias sem backup. Exporte agora para não perder o histórico.</span>
          </div>
        )}
        <button type="button" className="cta" style={{ marginTop: 16 }} disabled={exportando} onClick={exportar}><Icone nome="download" />Exportar backup</button>
        <p className="help">{conta
          ? 'Salve o arquivo de backup pelo menos uma vez por semana: a sincronização não substitui o backup. Com a conta conectada, restaurar troca os dados deste aparelho e da conta.'
          : 'Salve o arquivo de backup pelo menos uma vez por semana. Restaurar troca tudo o que está no aparelho pelo conteúdo do arquivo.'}</p>
        <button type="button" className="btn2" style={{ marginTop: 12, minHeight: 44 }} onClick={() => arquivo.current?.click()}><Icone nome="upload" />Restaurar de um backup</button>
        <input ref={arquivo} type="file" accept="application/json,.json" hidden onChange={escolher} aria-label="Arquivo de backup" />
        {erro && <p className="err" role="alert">{erro}</p>}
      </section>

      </div>
      <div className="coluna">
      <h2>Configuração</h2>
      <section className="card" style={{ paddingTop: 4 }}>
        <div className="kv"><span>Nome</span><b>{dados.config.nome || 'não definido'}</b></div>
        <div className="kv"><span>Agenda do arquivo</span><b>{agendaEstaVazia(dados.config.agenda) ? 'vazia' : dados.events.length ? 'carregada, sem uso' : 'carregada'}</b></div>
        <div className="kv"><span>Orçamento</span><b className="num">{dados.config.bolso ? `${dados.config.bolso.itens.length} itens, ${dados.config.bolso.metas.length} metas${dados.config.bolso.origem ? ` · importado em ${dataCompleta(localDe(new Date(dados.config.bolso.origem.importado_em)).dia)}` : dados.config.bolso.origem === null ? ' · feito no app' : ''}` : 'não criado'}</b></div>
        <div className="acoes-orc">
          <BotaoOrcamento ctx={ctx} />
          <button type="button" className="btn2" onClick={() => arquivoConfig.current?.click()}><Icone nome="upload" />Importar configuração</button>
          <BotaoImportar ctx={ctx} classe="btn2" />
        </div>
        <input ref={arquivoConfig} type="file" accept="application/json,.json" hidden onChange={escolherConfig} aria-label="Arquivo de configuração" />
        {erroConfig && <p className="err" role="alert">{erroConfig}</p>}
        {dados.events.length > 0 && <p className="help">Com eventos na aba Agenda, a agenda do arquivo deixa de aparecer em Hoje.</p>}
        <p className="help">Arquivo com seu nome, áreas, metas sugeridas, agenda e orçamento. {conta ? 'Vai junto no backup e na sincronização.' : 'Fica só neste aparelho e vai junto no backup.'}</p>
        {dados.config.bolso && <p className="help">Importar um arquivo com orçamento troca a renda e as contas feitas no app. Metas, entradas extras e quem te deve ficam.</p>}
      </section>

      <SecaoAreas ctx={ctx} />

      <SecaoFalar ctx={ctx} />

      <SecaoDieta ctx={ctx} />

      </div>
      <div className="coluna">
      <h2>Armazenamento</h2>
      <section className="card" style={{ paddingTop: 4 }}>
        <div className="kv">
          <span>Proteção contra limpeza</span>
          {ctx.persistente === null ? <b className="mut">verificando</b>
            : ctx.persistente ? <b className="good"><Icone nome="check" />ativa</b> : <b className="alerta"><Icone nome="alert" />não ativa</b>}
        </div>
        <p className="help">Sem ela, o navegador pode apagar os dados quando faltar espaço. Instale o app na Tela de Início e mantenha o backup em dia.</p>
        {ctx.persistente === false && <button type="button" className="btn2" style={{ marginTop: 12 }} onClick={pedirPersistencia}>Pedir proteção de novo</button>}
      </section>

      <h2>Sobre</h2>
      <section className="card">
        <p className="mut" style={{ fontSize: 'calc(14 * var(--pt))' }}>Missão Diária, {conta ? 'sincronização ligada' : 'versão local sem servidor'}. Fuso America/Sao_Paulo, o dia vira às {CONFIG.rolloverHour}h. Metas de sono: {CONFIG.sleepGoalWeekday} h em dia útil e {CONFIG.sleepGoalWeekend} h no fim de semana. Água: {CONFIG.waterGoalMl / 1000} L.</p>
        <p className="mut" style={{ fontSize: 'calc(14 * var(--pt))', marginTop: 8 }}>Formatos: o backup é um arquivo JSON na versão v{CONFIG.schemaVersion}; backups da v1 à v5 continuam valendo (a v1 mantém a configuração atual, nem ela nem a v2 apagam metas e valores guardados, e da v5 em diante trazem os eventos da agenda, e só a v7 traz entradas extras e me devem). A configuração aceita as versões 1 e 2; só a 2 traz o orçamento.</p>
      </section>
      </div>
      </div>

      <Dialogo aberto={configPendente !== null} aoFechar={() => setConfigPendente(null)} titulo="Importar esta configuração?">
        {configPendente && (
          <>
            <ul style={{ margin: '12px 0', paddingLeft: 18 }}>
              <li>Nome: {configPendente.nome || 'não definido'}</li>
              <li>Agenda: {agendaEstaVazia(configPendente.agenda) ? 'vazia' : 'com blocos'}</li>
              <li>{configPendente.metas_sugeridas.length} metas sugeridas</li>
              {configPendente.bolso && (
                <li>Orçamento: renda de {reais(configPendente.bolso.renda_mensal_cents)}, {configPendente.bolso.itens.length} itens{!dados.config.bolso && ` e ${configPendente.bolso.metas.length} metas`}</li>
              )}
            </ul>
            {!configPendente.bolso && <p className="mut">O orçamento atual será mantido.</p>}
            {configPendente.bolso && dados.config.bolso && <p className="mut">As metas do aparelho serão mantidas. Agora elas são editadas no Bolso.</p>}
            {configPendente.bolso && dados.config.bolso && <p className="mut">Entradas extras e Me devem continuam as do app.</p>}
            {configPendente.areas_proprias.length > 0 && dados.config.areas_proprias.length > 0 && <p className="mut">Suas áreas do aparelho serão mantidas.</p>}
            <p><b>Isto substitui a configuração atual. Seus registros não mudam.</b></p>
            {conta && <p className="mut">Vale para todos os aparelhos da conta.</p>}
            <div className="acoes">
              <button type="button" className="cta" onClick={confirmarConfig}>Importar configuração</button>
              <button type="button" className="btn2" onClick={() => setConfigPendente(null)}>Cancelar</button>
            </div>
          </>
        )}
      </Dialogo>

      <Dialogo aberto={pendente !== null} aoFechar={() => { if (!restaurando) setPendente(null) }} titulo="Restaurar este backup?">
        {pendente && conta && !podeRestaurarNaConta && (
          <>
            <p className="mut">Exportado em {quando(pendente.backup.exported_at)}.</p>
            <p style={{ marginTop: 8 }} role="status">Conecte para restaurar com a sincronização ligada, ou saia da conta para restaurar só neste aparelho.</p>
            <div className="acoes"><button type="button" className="btn2" onClick={() => setPendente(null)}>Fechar</button></div>
          </>
        )}
        {pendente && conta && podeRestaurarNaConta && (
          <>
            <p className="mut">Exportado em {quando(pendente.backup.exported_at)}.</p>
            <ul style={{ margin: '12px 0', paddingLeft: 18 }}>
              {tabelasDaVersao(pendente.backup.schema_version).filter((n) => n !== 'events').map((n) => <li key={n}>{pendente.contagem[n]} {ROTULOS[n]}</li>)}
              <li>{eventosDoBackup(pendente)}</li>
            </ul>
            <p className="mut">{pendente.configuracao ? 'A configuração pessoal do backup também será restaurada.' : 'Este backup não traz configuração: a atual será mantida.'}</p>
            {pendente.backup.schema_version < 3 && <p className="mut">Metas e valores guardados serão mantidos.</p>}
            {avisoExtras}
            <p style={{ marginTop: 8 }}>Agora: <span className="num">{milhar(totalAtual)}</span> {totalAtual === 1 ? 'registro' : 'registros'} neste aparelho e na conta.</p>
            <p style={{ marginTop: 8 }}><b>{pendente.backup.schema_version < 3
              ? 'Isto vai apagar e substituir os registros listados acima.'
              : 'Isto vai apagar e substituir tudo.'} Isto vale para a conta e para todos os aparelhos ligados a ela.</b></p>
            <button type="button" className="btn2" style={{ marginTop: 12 }} disabled={exportando || restaurando} onClick={exportar}><Icone nome="download" />Exportar backup antes</button>
            <label className="field" style={{ marginTop: 12, display: 'block' }}>
              <span className="lb">Digite SUBSTITUIR para confirmar</span>
              <input className="fld" autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false} value={palavra} onChange={(e) => setPalavra(e.target.value)} />
            </label>
            <div className="acoes">
              <button type="button" className="btn2 danger" disabled={restaurando || palavra.trim().toUpperCase() !== 'SUBSTITUIR'} onClick={() => void confirmarNaConta()}>
                {restaurando ? <><span className="gira" />Restaurando...</> : 'Substituir meus dados'}
              </button>
              <button type="button" className="btn2" disabled={restaurando} onClick={() => setPendente(null)}>Cancelar</button>
            </div>
          </>
        )}
        {pendente && !conta && (
          <>
            <p className="mut">Exportado em {quando(pendente.backup.exported_at)}.</p>
            <ul style={{ margin: '12px 0', paddingLeft: 18 }}>
              {tabelasDaVersao(pendente.backup.schema_version).filter((n) => n !== 'events').map((n) => <li key={n}>{pendente.contagem[n]} {ROTULOS[n]}</li>)}
              <li>{eventosDoBackup(pendente)}</li>
            </ul>
            <p className="mut">{pendente.configuracao ? 'A configuração pessoal do backup também será restaurada.' : 'Este backup não traz configuração: a atual será mantida.'}</p>
            {pendente.backup.schema_version < 3 && <p className="mut">Metas e valores guardados do aparelho serão mantidos.</p>}
            {avisoExtras}
            <p><b>{pendente.backup.schema_version < 3
              ? 'Isto vai apagar e substituir os registros listados acima neste aparelho.'
              : 'Isto vai apagar e substituir tudo o que está neste aparelho.'}</b></p>
            <div className="acoes">
              <button type="button" className="cta" onClick={confirmarImport}>Substituir meus dados</button>
              <button type="button" className="btn2" onClick={() => setPendente(null)}>Cancelar</button>
            </div>
          </>
        )}
      </Dialogo>
    </>
  )
}

/** Com a chave da IA guardada, o que sai do aparelho: a frase do Falar e, no Perguntar, a pergunta com o resumo do assunto. */
const SAI_PARA_A_IA = 'Com a chave da IA guardada, vão para a IA do Google: no Falar, a frase que você dita; no Perguntar, a pergunta com um resumo dos dados do assunto; no áudio, quando você grava, a sua voz, só para virar texto.'

/** Linha dos eventos no diálogo de restauração: só o backup v5 os traz; os mais antigos não mexem neles (RN227). */
const eventosDoBackup = (b: Extract<ResultadoBackup, { ok: true }>) =>
  (b.backup.schema_version >= 5 ? `Eventos da agenda: ${b.contagem.events ?? 0}` : 'Eventos da agenda: não fazem parte deste backup e ficam como estão.')

/** Texto do aviso "O que sai do aparelho" (RN72), o mesmo na primeira vez e na consulta em Ajustes. O trecho do Perguntar é o do aviso dele (RN287). */
function OQueSai() {
  return (
    <>
      <h4 className="saih">Falar</h4>
      <p>Para entender a frase, o app envia para a IA do Google (Gemini), pela internet:</p>
      <ul style={{ margin: '8px 0', paddingLeft: 18 }}>
        <li>a frase que você ditar ou digitar (ela pode ter seu peso, sono e gastos de hoje);</li>
        <li>a data de hoje e os nomes das categorias, das áreas e das metas de hoje.</li>
      </ul>
      <p>No Falar, não envia: seu histórico, pesos anteriores, orçamento, renda, metas de poupança nem o backup.</p>
      <p style={{ marginTop: 8 }}><b>No nível gratuito, o Google pode usar a frase e a resposta para melhorar os produtos dele.</b> Revisores humanos podem ler esse conteúdo, sem ligação com sua conta nem com a chave. O próprio Google pede para não enviar dado sensível ou pessoal no nível gratuito.</p>
      <p style={{ marginTop: 8 }}>Se isso incomoda, ative o faturamento no projeto da chave (no nível pago o Google diz que não usa o conteúdo para melhorar produtos) ou preencha à mão.</p>
      <p className="mut" style={{ marginTop: 8 }}>A chave fica só neste aparelho e não entra no backup. O nível gratuito tem limite de uso por minuto e por dia. Prefira uma chave só para este app, restrita à API do Gemini.</p>
      <h4 className="saih">Perguntar</h4>
      <AvisoPerguntar />
      <h4 className="saih">Voz</h4>
      <AvisoVoz />
    </>
  )
}

const ESTADO_CHAVE = { ativa: 'ativa', nao_testada: 'não testada', recusada: 'recusada' } as const

/** Seção "Falar" (RN64 a RN67, RN72): colar, salvar e testar, mascarar e remover a chave do Google AI Studio. */
function SecaoFalar({ ctx }: { ctx: Ctx }) {
  const { db } = ctx
  const f = ctx.dados.falar
  const temChave = f.estado !== 'sem_chave'
  const [campo, setCampo] = useState('')
  const [mostrar, setMostrar] = useState(false)
  const [trocando, setTrocando] = useState(false)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [dlg, setDlg] = useState<{ tipo: 'aviso'; chave: string } | { tipo: 'texto' } | { tipo: 'remover' } | null>(null)
  const podeColar = typeof navigator.clipboard?.readText === 'function'

  async function testar(chave: string) {
    const r = await testarChave(chave)
    await marcarChaveIa(db, r.estado)
    await ctx.recarregar()
    if (r.estado === 'ativa') ctx.avisar('Chave ativa. O Falar está ligado.')
    else if (r.estado === 'recusada') ctx.avisar(r.erro ? MENSAGEM_ERRO[r.erro] : MENSAGEM_ERRO.chave_recusada, 'erro')
    else ctx.avisar(r.erro === 'limite' ? MENSAGEM_ERRO.limite : 'Não deu para testar agora. A chave ficou guardada como não testada.', 'erro')
  }
  async function guardar(chave: string) {
    if (ocupado) return
    setOcupado(true)
    setDlg(null)
    try {
      await salvarChaveIa(db, chave)
      setCampo('')
      setMostrar(false)
      setTrocando(false)
      await testar(chave)
    } catch {
      ctx.avisar('Não consegui guardar a chave. Tente de novo.', 'erro')
    } finally {
      setOcupado(false)
    }
  }
  function salvarETestar() {
    const r = validarChave(campo)
    if (!r.ok) return setErro(r.erro)
    // primeira vez: o aviso vem antes de guardar e de qualquer chamada (RN72)
    if (!f.avisoAceito) return setDlg({ tipo: 'aviso', chave: r.chave })
    void guardar(r.chave)
  }
  async function testarDeNovo() {
    if (ocupado) return
    setOcupado(true)
    try {
      const chave = await lerChaveIa(db)
      if (chave) await testar(chave)
    } catch {
      ctx.avisar('Não deu para testar agora.', 'erro')
    } finally {
      setOcupado(false)
    }
  }
  async function remover() {
    setDlg(null)
    try {
      await apagarChaveIa(db)
      await ctx.recarregar()
      ctx.avisar('Chave removida. O Falar foi desligado.')
    } catch {
      ctx.avisar('Não consegui remover. Tente de novo.', 'erro')
    }
  }
  async function colar() {
    try {
      setCampo((await navigator.clipboard.readText()).trim())
      setErro('')
    } catch {
      setErro('O navegador não deixou colar. Toque no campo e cole por lá.')
    }
  }

  const formulario = (
    <>
      <label className="field" style={{ marginTop: 12, display: 'block' }}>
        <span className="lb">Chave do Google AI Studio</span>
        <input className="fld" type={mostrar ? 'text' : 'password'} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          value={campo} aria-invalid={erro ? true : undefined} onChange={(e) => { setCampo(e.target.value); setErro('') }} />
      </label>
      {erro && <p className="err" role="alert">{erro}</p>}
      <p className="help">Crie a chave de graça em <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>, com sua conta do Google, e cole aqui.</p>
      <div className="row" style={{ marginTop: 8, gap: 8 }}>
        {podeColar && <button type="button" className="chip" onClick={colar}>Colar</button>}
        <button type="button" className="chip" aria-pressed={mostrar} onClick={() => setMostrar(!mostrar)}>Mostrar</button>
        {trocando && <button type="button" className="ghost" onClick={() => { setTrocando(false); setCampo(''); setErro('') }}>Cancelar</button>}
      </div>
      <button type="button" className="cta" style={{ marginTop: 12 }} disabled={ocupado} onClick={salvarETestar}>
        {ocupado ? <><span className="gira" />Testando...</> : <><Icone nome="check" />Salvar e testar</>}
      </button>
    </>
  )

  return (
    <>
      <h2>Falar</h2>
      <section className="card" style={{ paddingTop: temChave ? 4 : undefined }}>
        {temChave ? (
          <>
            <div className="kv"><span>Chave</span><b className="num">{mascararChave(f.final)}</b></div>
            <div className="kv">
              <span>Estado</span>
              <b className={f.estado === 'ativa' ? 'good' : 'alerta'}>
                <Icone nome={f.estado === 'ativa' ? 'check' : 'alert'} />
                {ESTADO_CHAVE[f.estado as keyof typeof ESTADO_CHAVE]}{f.testadaEm ? `, testada em ${quando(f.testadaEm)}` : ''}
              </b>
            </div>
            {f.estado === 'recusada' && <p className="err">A chave foi recusada. Cole uma chave do Google AI Studio em "Trocar chave".</p>}
            {trocando ? formulario : (
              <>
                <button type="button" className="btn2" style={{ marginTop: 12 }} disabled={ocupado} onClick={testarDeNovo}>
                  {ocupado ? <><span className="gira" />Testando...</> : 'Testar de novo'}
                </button>
                <button type="button" className="btn2" style={{ marginTop: 8 }} onClick={() => setTrocando(true)}>Trocar chave</button>
                <button type="button" className="btn2 danger" style={{ marginTop: 8 }} onClick={() => setDlg({ tipo: 'remover' })}>Remover chave</button>
              </>
            )}
          </>
        ) : (
          <>
            <p className="mut" style={{ fontSize: 'calc(14 * var(--pt))' }}>Dite ou digite uma frase e o app preenche o check-in. Precisa de uma chave do Google AI Studio, que fica só neste aparelho e não entra no backup.</p>
            {formulario}
          </>
        )}
        <p className="help">Perguntar usa esta mesma chave.</p>
        <button type="button" className="ghost" style={{ marginTop: 8, paddingLeft: 0 }} onClick={() => setDlg({ tipo: 'texto' })}>O que sai do aparelho</button>
      </section>

      <Dialogo aberto={dlg?.tipo === 'aviso' || dlg?.tipo === 'texto'} aoFechar={() => setDlg(null)} titulo="O que sai do aparelho">
        <OQueSai />
        <div className="acoes">
          {dlg?.tipo === 'aviso' ? (
            <>
              <button type="button" className="cta" onClick={() => void guardar(dlg.chave)}>Entendi, ligar o Falar</button>
              <button type="button" className="btn2" onClick={() => setDlg(null)}>Agora não</button>
            </>
          ) : <button type="button" className="btn2" onClick={() => setDlg(null)}>Fechar</button>}
        </div>
      </Dialogo>
      <Dialogo aberto={dlg?.tipo === 'remover'} aoFechar={() => setDlg(null)} titulo="Remover a chave?">
        <p className="mut">O Falar e o Perguntar serão desligados. Seus registros não mudam.</p>
        <div className="acoes">
          <button type="button" className="btn2 danger" onClick={() => void remover()}>Remover chave</button>
          <button type="button" className="btn2" onClick={() => setDlg(null)}>Cancelar</button>
        </div>
      </Dialogo>
    </>
  )
}
