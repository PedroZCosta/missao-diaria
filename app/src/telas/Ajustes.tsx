import { useRef, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { importarConfiguracao, importarTabelas } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { primeiroDiaComDados } from '../dados/derivados'
import { exportarBackup } from '../dados/exportar'
import { backupAtrasado, tabelasDaVersao, validarArquivoConfiguracao, validarBackup, type ResultadoBackup } from '../dominio/backup'
import { reais } from '../dominio/dinheiro'
import { CONFIG } from '../dominio/config'
import { agendaEstaVazia, type Personalizacao } from '../dominio/personalizacao'

const ROTULOS: Record<string, string> = {
  checkins: 'check-ins', goals: 'metas do dia', weights: 'pesos', expenses: 'gastos', water_logs: 'registros de água', xp_events: 'eventos de XP', rest_days: 'folgas',
  savings_deposits: 'valores guardados em metas', fixed_removals: 'fixos removidos do mês',
}
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: CONFIG.timezone })

export function Ajustes({ ctx }: { ctx: Ctx }) {
  const { dados, db, hoje } = ctx
  const arquivo = useRef<HTMLInputElement>(null)
  const arquivoConfig = useRef<HTMLInputElement>(null)
  const [erroConfig, setErroConfig] = useState('')
  const [configPendente, setConfigPendente] = useState<Personalizacao | null>(null)
  const [erro, setErro] = useState('')
  const [pendente, setPendente] = useState<Extract<ResultadoBackup, { ok: true }> | null>(null)
  const atrasado = backupAtrasado(dados.ultimoExport, primeiroDiaComDados(dados), hoje)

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
    setPendente(r)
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
    setConfigPendente(r.config)
  }

  async function confirmarConfig() {
    if (!configPendente) return
    try {
      await importarConfiguracao(db, configPendente, hoje)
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
      <header className="top"><div className="sp"><h1>Ajustes</h1><p className="sub">Seus dados ficam só neste aparelho.</p></div></header>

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
        <p className="help">Salve o arquivo de backup pelo menos uma vez por semana. Restaurar troca tudo o que está no aparelho pelo conteúdo do arquivo.</p>
        <button type="button" className="btn2" style={{ marginTop: 12, minHeight: 44 }} onClick={() => arquivo.current?.click()}><Icone nome="upload" />Restaurar de um backup</button>
        <input ref={arquivo} type="file" accept="application/json,.json" hidden onChange={escolher} aria-label="Arquivo de backup" />
        {erro && <p className="err" role="alert">{erro}</p>}
      </section>

      <h2>Configuração</h2>
      <section className="card" style={{ paddingTop: 4 }}>
        <div className="kv"><span>Nome</span><b>{dados.config.nome || 'não definido'}</b></div>
        <div className="kv"><span>Agenda</span><b>{agendaEstaVazia(dados.config.agenda) ? 'vazia' : 'carregada'}</b></div>
        <div className="kv"><span>Orçamento</span><b className="num">{dados.config.bolso ? `${dados.config.bolso.itens.length} itens, ${dados.config.bolso.metas.length} metas` : 'não importado'}</b></div>
        <button type="button" className="btn2" style={{ marginTop: 12 }} onClick={() => arquivoConfig.current?.click()}><Icone nome="upload" />Importar configuração</button>
        <input ref={arquivoConfig} type="file" accept="application/json,.json" hidden onChange={escolherConfig} aria-label="Arquivo de configuração" />
        {erroConfig && <p className="err" role="alert">{erroConfig}</p>}
        <p className="help">Arquivo com seu nome, áreas, metas sugeridas, agenda e orçamento. Fica só neste aparelho e vai junto no backup.</p>
      </section>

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
        <p className="mut" style={{ fontSize: 14 }}>Missão Diária, versão local sem servidor. Fuso America/Sao_Paulo, o dia vira às {CONFIG.rolloverHour}h. Metas de sono: {CONFIG.sleepGoalWeekday} h em dia útil e {CONFIG.sleepGoalWeekend} h no fim de semana. Água: {CONFIG.waterGoalMl / 1000} L.</p>
        <p className="mut" style={{ fontSize: 14, marginTop: 8 }}>Formatos: o backup é um arquivo JSON na versão v{CONFIG.schemaVersion}; backups da v1 e da v2 continuam valendo (a v1 mantém a configuração atual e nenhuma das duas apaga metas e valores guardados). A configuração aceita as versões 1 e 2; só a 2 traz o orçamento.</p>
      </section>

      <Dialogo aberto={configPendente !== null} aoFechar={() => setConfigPendente(null)} titulo="Importar esta configuração?">
        {configPendente && (
          <>
            <ul style={{ margin: '12px 0', paddingLeft: 18 }}>
              <li>Nome: {configPendente.nome || 'não definido'}</li>
              <li>Agenda: {agendaEstaVazia(configPendente.agenda) ? 'vazia' : 'com blocos'}</li>
              <li>{configPendente.metas_sugeridas.length} metas sugeridas</li>
              {configPendente.bolso && (
                <li>Orçamento: renda de {reais(configPendente.bolso.renda_mensal_cents)}, {configPendente.bolso.itens.length} itens e {configPendente.bolso.metas.length} metas</li>
              )}
            </ul>
            {!configPendente.bolso && <p className="mut">O orçamento atual será mantido.</p>}
            <p><b>Isto substitui a configuração atual. Seus registros não mudam.</b></p>
            <div className="acoes">
              <button type="button" className="cta" onClick={confirmarConfig}>Importar configuração</button>
              <button type="button" className="btn2" onClick={() => setConfigPendente(null)}>Cancelar</button>
            </div>
          </>
        )}
      </Dialogo>

      <Dialogo aberto={pendente !== null} aoFechar={() => setPendente(null)} titulo="Restaurar este backup?">
        {pendente && (
          <>
            <p className="mut">Exportado em {quando(pendente.backup.exported_at)}.</p>
            <ul style={{ margin: '12px 0', paddingLeft: 18 }}>
              {tabelasDaVersao(pendente.backup.schema_version).map((n) => <li key={n}>{pendente.contagem[n]} {ROTULOS[n]}</li>)}
            </ul>
            <p className="mut">{pendente.configuracao ? 'A configuração pessoal do backup também será restaurada.' : 'Este backup não traz configuração: a atual será mantida.'}</p>
            {pendente.backup.schema_version < 3 && <p className="mut">Metas e valores guardados do aparelho serão mantidos.</p>}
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
