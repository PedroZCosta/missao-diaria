import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { desfazerImportacao, importarExtrato, lerExtratoIgnorados, lerUltimaImportacao, type DesfazerImportacao, type UltimaImportacao } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { estadoMeDevem, entradasDe, meDevemDe, TIPOS_DA_TELA, TIPOS_ENTRADA, type TipoEntrada } from '../dominio/bolso'
import { CATEGORIAS_GASTO } from '../dominio/config'
import { dataCompleta, diaCurto, nomeMes } from '../dominio/datas'
import { reais } from '../dominio/dinheiro'
import {
  ABAS_PREVIA, abaDe, avisoDoMes, comAjustes, DESTINOS, LIMITES_EXTRATO, lerArquivo, mensagemDaImportacao, montarPrevia, nomeDoArquivo, novaChaveExtrato, planoDaPrevia,
  resumoDaImportacao, textoCategoriaEmLote, textoDoBotao, totaisDaPrevia, trocarCategoria, type Aba, type AjusteLinha, type ArquivoLido, type Destino, type LinhaPrevia,
} from '../dominio/extrato'

type Lido = Extract<ArquivoLido, { ok: true }>
interface Leitura { ok: Lido[]; recusados: { nome: string; erro: string }[]; ignorados: Set<string> }

const AVISO_FATURA = 'Sem a fatura do cartão, cada pagamento de fatura entra como um gasto só, em Outros. Para ver por categoria, importe também o CSV da fatura. Os pagamentos de fatura vêm desmarcados: marque só se você não lançou as compras do cartão à mão.'

/** Botão "Importar extrato" (RN367): escolhe até 12 CSV, lê no aparelho e abre a prévia em tela cheia. */
export function BotaoImportar({ ctx, classe = 'ghost nova' }: { ctx: Ctx; classe?: string }) {
  const entrada = useRef<HTMLInputElement>(null)
  const [leitura, setLeitura] = useState<Leitura | null>(null)
  const [lendo, setLendo] = useState(false)

  async function escolher(lista: FileList | null) {
    if (!lista?.length) return
    if (lista.length > LIMITES_EXTRATO.arquivos) return ctx.avisar(`Escolha até ${LIMITES_EXTRATO.arquivos} arquivos por vez.`, 'erro')
    setLendo(true)
    try {
      const ok: Lido[] = []
      const recusados: Leitura['recusados'] = []
      for (const f of Array.from(lista)) {
        const nome = nomeDoArquivo(f.name)
        if (f.size > LIMITES_EXTRATO.bytes) {
          recusados.push({ nome, erro: `${nome} passa de 2 MB.` })
          continue
        }
        const a = lerArquivo(f.name, new Uint8Array(await f.arrayBuffer()))
        if (a.ok) ok.push(a)
        else recusados.push({ nome: a.nome, erro: a.erro })
      }
      setLeitura({ ok, recusados, ignorados: new Set(await lerExtratoIgnorados(ctx.db)) })
    } catch {
      ctx.avisar('Não consegui ler os arquivos. Tente de novo.', 'erro')
    } finally {
      setLendo(false)
      if (entrada.current) entrada.current.value = ''
    }
  }

  return (
    <>
      <button type="button" className={classe} disabled={lendo} onClick={() => entrada.current?.click()}>
        <Icone nome="upload" />{lendo ? 'Lendo...' : 'Importar extrato'}
      </button>
      <input ref={entrada} type="file" accept=".csv,text/csv" multiple hidden aria-hidden="true" tabIndex={-1} onChange={(e) => void escolher(e.target.files)} />
      <Dialogo aberto={leitura !== null} aoFechar={() => setLeitura(null)} titulo="Importar extrato" idTitulo="dlg-importar">
        {leitura && <Previa ctx={ctx} leitura={leitura} fechar={() => setLeitura(null)} outros={() => { setLeitura(null); entrada.current?.click() }}
          aoDesfazer={async () => {
            // desfazer volta a lista de deixados de fora; a prévia aberta passa a usar a de agora
            const ignorados = new Set(await lerExtratoIgnorados(ctx.db))
            setLeitura((l) => l && { ...l, ignorados })
          }} />}
      </Dialogo>
    </>
  )
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** RN378: desfaz e conta o resultado; gasto que mudou depois de importar fica como está. */
async function desfazerEAvisar(ctx: Ctx, d: DesfazerImportacao) {
  try {
    const r = await desfazerImportacao(ctx.db, d)
    await ctx.recarregar()
    const total = r.desfeitos + r.mudaram
    ctx.avisar(r.mudaram ? `Desfiz ${r.desfeitos} de ${total}. ${plural(r.mudaram, 'gasto mudou depois e ficou', 'gastos mudaram depois e ficaram')}.` : 'Importação desfeita.', r.mudaram ? 'erro' : 'ok')
  } catch {
    ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')
  }
}

const diaEMes = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

/**
 * "Desfazer a última importação": aparece enquanto houver uma importação guardada neste aparelho (sobrevive a fechar o app) e some
 * depois de desfeita. Uma importação nova substitui a anterior.
 */
export function DesfazerUltimaImportacao({ ctx, aoDesfazer }: { ctx: Ctx; aoDesfazer?: () => void | Promise<void> }) {
  const [ultima, setUltima] = useState<UltimaImportacao | null>(null)
  const [desfazendo, setDesfazendo] = useState(false)
  // relê a cada recarga dos dados: importar ou desfazer (aqui ou no aviso) muda o que aparece
  useEffect(() => {
    let vivo = true
    lerUltimaImportacao(ctx.db).then((u) => { if (vivo) setUltima(u) }, () => { if (vivo) setUltima(null) })
    return () => { vivo = false }
  }, [ctx.db, ctx.dados])
  if (!ultima) return null
  const u = ultima
  const partes = [u.gastos ? plural(u.gastos, 'gasto', 'gastos') : '', u.entradas ? plural(u.entradas, 'entrada', 'entradas') : '',
    u.meDevem ? `${plural(u.meDevem, 'valor', 'valores')} em Me devem` : ''].filter(Boolean)
  const lista = partes.length < 2 ? partes.join('') : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`

  async function desfazer() {
    setDesfazendo(true)
    try {
      await desfazerEAvisar(ctx, u.desfazer)
      await aoDesfazer?.()
    } finally {
      setDesfazendo(false)
    }
  }

  return (
    <div className="desfazer-ultima">
      <button type="button" className="ghost" disabled={desfazendo} onClick={() => void desfazer()}>
        {desfazendo ? 'Desfazendo...' : `Desfazer a última importação (${lista}, em ${diaEMes(u.em)})`}
      </button>
      <small>Gastos que você editou ou apagou depois de importar ficam como estão.</small>
    </div>
  )
}

/** Folha da prévia (RN377). Tudo fica na memória até "Importar"; cancelar não grava nem lembra nada. */
function Previa({ ctx, leitura, fechar, outros, aoDesfazer }: { ctx: Ctx; leitura: Leitura; fechar: () => void; outros: () => void; aoDesfazer: () => Promise<void> }) {
  const { dados, hoje } = ctx
  const bolso = dados.config.bolso
  const [ajustes, setAjustes] = useState<Record<string, AjusteLinha>>({})
  const [contas, setContas] = useState(() => new Set(bolso?.extrato?.contas_proprias ?? []))
  const [salario, setSalario] = useState(() => new Set(bolso?.extrato?.fontes_salario ?? []))
  // RN372: a chave das impressões é a do Bolso; na primeira importação nasce aqui e o plano a grava
  const [chave] = useState(() => bolso?.extrato?.chave ?? novaChaveExtrato())
  const [aba, setAba] = useState<Aba>('importar')
  const [nota, setNota] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const ocupado = useRef(false)
  const nomeUsuario = dados.config.nome
  const ctxPrevia = { expenses: dados.expenses, bolso, ignorados: leitura.ignorados, contasProprias: contas, fontesSalario: salario, chave, hoje, nomeUsuario }
  const base = useMemo(() => montarPrevia(leitura.ok, ctxPrevia),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [leitura, dados.expenses, bolso, contas, salario, chave, hoje, nomeUsuario])
  const linhas = comAjustes(base.linhas, ajustes)
  const t = totaisDaPrevia(linhas)
  const renda = bolso?.renda_mensal_cents ?? null
  const resumo = resumoDaImportacao(linhas, dados.expenses, renda)
  const nomeDoMes = (mes: string) => `${nomeMes(`${mes}-01`)}${mes.slice(0, 4) === hoje.slice(0, 4) ? '' : ` de ${mes.slice(0, 4)}`}`
  const abertos = bolso ? meDevemDe(bolso).filter((m) => !estadoMeDevem(m, entradasDe(bolso)).quitado) : []

  if (!leitura.ok.length) {
    return (
      <>
        <Recusados lista={leitura.recusados} />
        <div className="acoes">
          <button type="button" className="cta" onClick={outros}><Icone nome="upload" />Escolher outros arquivos</button>
          <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
        </div>
      </>
    )
  }

  const dias = linhas.map((l) => l.dia).sort()
  const periodos = leitura.ok.flatMap((a) => (a.periodo ? [a.periodo] : []))
  const meses = [...new Set(linhas.map((l) => l.dia.slice(0, 7)))]
  const avisosMes = meses.map((m) => avisoDoMes(periodos, m, hoje)).filter((x): x is string => !!x)
  // F20: "Nada novo" quando tudo já está no app, nunca entra ou foi deixado de fora antes
  const novas = linhas.filter((l) => !l.ja && !l.nunca && !leitura.ignorados.has(l.id)).length
  const ajustar = (id: string, a: AjusteLinha) => setAjustes((x) => ({ ...x, [id]: { ...x[id], ...a } }))
  const semAjustesDe = (impressao: string) => setAjustes((x) => Object.fromEntries(Object.entries(x).filter(([id]) => base.linhas.find((l) => l.id === id)?.impressao !== impressao)))

  function trocar(l: LinhaPrevia, categoria: string) {
    const r = trocarCategoria(linhas, ajustes, l.id, categoria)
    setAjustes(r.ajustes)
    setNota(r.outras ? textoCategoriaEmLote(r.outras, r.descricao) : '')
  }
  function contaMinha(l: LinhaPrevia) {
    if (!l.impressao) return
    const imp = l.impressao
    const nova = new Set(contas)
    if (nova.has(imp)) nova.delete(imp)
    else nova.add(imp)
    semAjustesDe(imp)
    setContas(nova)
  }
  function destino(l: LinhaPrevia, d: Destino | '') {
    const imp = l.impressao
    if (imp && (d === 'salario') !== salario.has(imp)) {
      const nova = new Set(salario)
      if (d === 'salario') nova.add(imp)
      else nova.delete(imp)
      semAjustesDe(imp)
      setSalario(nova)
      if (d === 'salario') return
    }
    ajustar(l.id, { destino: d || null, meDevemId: d === 'recebi' ? (l.meDevemId ?? abertos[0]?.id ?? null) : l.meDevemId })
  }

  async function importar() {
    if (ocupado.current || !(t.gastos + t.entradas + t.emprestimos)) return
    ocupado.current = true
    setSalvando(true)
    try {
      const plano = planoDaPrevia(linhas, leitura.ok, { bolso, ignorados: leitura.ignorados, contasProprias: contas, fontesSalario: salario, chave, agoraIso: new Date().toISOString(), novoId: () => crypto.randomUUID() })
      const r = await importarExtrato(ctx.db, plano)
      await ctx.recarregar()
      fechar()
      ctx.avisarComAcao(mensagemDaImportacao(r.gastos, r.entradas, r.meDevem), 'Desfazer', () => void desfazerEAvisar(ctx, r.desfazer))
    } catch {
      setErro('Não consegui importar. Nada foi alterado.')
      ocupado.current = false
      setSalvando(false)
    }
  }

  const daAba = linhas.filter((l) => abaDe(l) === aba)
  const grupos = [...new Set(daAba.map((l) => l.dia.slice(0, 7)))].sort().reverse()
  const contagem = (a: Aba) => linhas.filter((l) => abaDe(l) === a).length

  return (
    <div className="previa">
      <div className="previa-corpo">
        <p className="num"><b>{plural(leitura.ok.length, 'arquivo', 'arquivos')}</b> · {dataCompleta(dias[0])} a {dataCompleta(dias[dias.length - 1])} · {plural(linhas.length, 'lançamento', 'lançamentos')}</p>
        <Recusados lista={leitura.recusados} />
        <DesfazerUltimaImportacao ctx={ctx} aoDesfazer={aoDesfazer} />
        {base.avisoFatura && <p className="banner" role="note"><Icone nome="alert" /><span>{AVISO_FATURA}</span></p>}
        {avisosMes.map((a) => <p key={a} className="help">{a}</p>)}
        {!bolso && <p className="help">Sem configuração importada, as entradas ficam de fora. Importe sua configuração em Ajustes para ver orçamento, metas e entradas extras.</p>}
        {novas === 0 ? <p className="mudou" role="status">Nada novo: {linhas.length === 1 ? 'o lançamento deste arquivo já está' : `os ${linhas.length} lançamentos destes arquivos já estão`} no app.</p> : (
          <>
            <div className="segctl previa-abas" role="group" aria-label="Abas da prévia">
              {ABAS_PREVIA.map((a) => (
                <button key={a.aba} type="button" aria-pressed={aba === a.aba} onClick={() => setAba(a.aba)}>{a.nome} <span className="num">{contagem(a.aba)}</span></button>
              ))}
            </div>
            {nota && <p className="help" role="status">{nota}</p>}
            {daAba.length === 0 && <p className="mut gvazio">Nada nesta aba.</p>}
            {grupos.map((mes, i) => {
              const doMes = daAba.filter((l) => l.dia.startsWith(mes))
              const soma = doMes.reduce((s, l) => s + (l.saida ? -l.cents : l.cents), 0)
              return (
                <details key={`${aba}:${mes}`} className="detalhes previa-mes" open={i === 0}>
                  <summary><h4>{nomeMes(`${mes}-01`)} de {mes.slice(0, 4)} · {plural(doMes.length, 'linha', 'linhas')} · <span className="num">{reais(Math.abs(soma))}</span></h4></summary>
                  {doMes.map((l) => <Linha key={l.id} l={l} abertos={abertos} temBolso={!!bolso} contaPropria={!!l.impressao && contas.has(l.impressao)}
                    ajustar={ajustar} trocar={trocar} contaMinha={contaMinha} destino={destino} />)}
                </details>
              )
            })}
          </>
        )}
      </div>
      <div className="previa-rodape">
        {erro && <p className="err" role="alert">{erro}</p>}
        {novas > 0 && resumo.map((m) => (
          <p key={m.mes} className="previa-resumo">
            {m.somaGastos > 0
              ? <>Isso soma <b className="num">{reais(m.somaGastos)}</b> aos gastos de {nomeDoMes(m.mes)}, que hoje são <b className="num">{reais(m.gastosHoje)}</b>
                {m.somaEntradas > 0 && <>, e <b className="num">{reais(m.somaEntradas)}</b> de entradas</>}.</>
              : <>Isso soma <b className="num">{reais(m.somaEntradas)}</b> de entradas a {nomeDoMes(m.mes)}.</>}
          </p>
        ))}
        {novas > 0 && resumo.filter((m) => m.passaDaRenda).map((m) => (
          <p key={`renda-${m.mes}`} className="banner previa-alerta" role="status"><Icone nome="alert" />
            <span>Com isso os gastos de {nomeDoMes(m.mes)} passam da sua renda ({reais(renda ?? 0)}). Confira as linhas marcadas.</span>
          </p>
        ))}
        {novas > 0 && <p className="mut num">saem {reais(t.saem)} · entram {reais(t.entram)}</p>}
        {t.semDestino > 0 && <p className="help">{plural(t.semDestino, 'entrada sem destino fica', 'entradas sem destino ficam')} de fora.</p>}
        <div className="acoes">
          {novas > 0 && <button type="button" className="cta" disabled={salvando || !(t.gastos + t.entradas + t.emprestimos)} onClick={() => void importar()}>
            {salvando ? <><span className="gira" />Importando...</> : <><Icone nome="check" />{textoDoBotao(t)}</>}
          </button>}
          <button type="button" className="btn2" onClick={fechar}>{novas > 0 ? 'Cancelar' : 'Fechar'}</button>
        </div>
      </div>
    </div>
  )
}

function Recusados({ lista }: { lista: Leitura['recusados'] }) {
  if (!lista.length) return null
  return <ul className="previa-recusados">{lista.map((r) => <li key={r.nome} className="err">{r.erro}</li>)}</ul>
}

/** Uma linha da prévia: caixa, data, descrição, valor com sinal, categoria ou destino, motivo e o menu do Pix. */
function Linha({ l, abertos, temBolso, contaPropria, ajustar, trocar, contaMinha, destino }: {
  l: LinhaPrevia; abertos: { id: string; quem: string }[]; temBolso: boolean; contaPropria: boolean
  ajustar: (id: string, a: AjusteLinha) => void; trocar: (l: LinhaPrevia, c: string) => void; contaMinha: (l: LinhaPrevia) => void; destino: (l: LinhaPrevia, d: Destino | '') => void
}) {
  const editavel = !l.ja && !l.nunca
  const valor = `${l.saida ? '−' : '+'} ${reais(l.cents)}`
  const id = `pv-${l.id.replace(/[^a-z0-9]/gi, '')}`
  return (
    <div className="pv-linha">
      <div className="pv-topo">
        {editavel && l.saida && (
          <input id={id} type="checkbox" className="pv-caixa" checked={l.marcada || l.emprestei} onChange={(e) => ajustar(l.id, { marcada: e.target.checked, emprestei: false })}
            aria-label={`Importar ${l.descricao}, ${diaCurto(l.dia)}, ${valor}`} />
        )}
        <span className="nm"><span className="num mut">{diaCurto(l.dia)}</span> {l.descricao}</span>
        <b className={`num${l.saida ? '' : ' ok'}`}>{valor}</b>
      </div>
      {editavel && l.saida && l.marcada && !l.emprestei && (
        <label className="pv-campo"><span className="lb">Categoria</span>
          <select className="fld" value={l.categoria} onChange={(e) => trocar(l, e.target.value)}>
            {CATEGORIAS_GASTO.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
      )}
      {editavel && !l.saida && (
        <div className="pv-duo">
          <label className="pv-campo"><span className="lb">Destino</span>
            <select className="fld" value={l.destino ?? ''} onChange={(e) => destino(l, e.target.value as Destino | '')}>
              <option value="">Escolher...</option>
              {(Object.keys(DESTINOS) as Destino[]).filter((d) => temBolso || d === 'salario' || d === 'ignorar').filter((d) => d !== 'recebi' || abertos.length)
                .map((d) => <option key={d} value={d}>{DESTINOS[d]}</option>)}
            </select>
          </label>
          {l.destino === 'extra' && (
            <label className="pv-campo"><span className="lb">Tipo</span>
              <select className="fld" value={l.tipoEntrada} onChange={(e) => ajustar(l.id, { tipoEntrada: e.target.value as TipoEntrada })}>
                {TIPOS_DA_TELA.map((tp) => <option key={tp} value={tp}>{TIPOS_ENTRADA[tp]}</option>)}
              </select>
            </label>
          )}
          {l.destino === 'recebi' && (
            <label className="pv-campo"><span className="lb">De quem</span>
              <select className="fld" value={l.meDevemId ?? ''} onChange={(e) => ajustar(l.id, { meDevemId: e.target.value || null })}>
                {abertos.map((m) => <option key={m.id} value={m.id}>{m.quem}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {editavel && !l.saida && temBolso && (l.destino === null || l.destino === 'extra' || l.destino === 'salario') && (
        <small className="mut pv-motivo">Entrada extra soma por cima da renda do mês; salário já está na renda.</small>
      )}
      {l.emprestei && (
        <label className="pv-campo"><span className="lb">Quem te deve</span>
          <input className="fld" value={l.quem} maxLength={40} onChange={(e) => ajustar(l.id, { quem: e.target.value })} />
        </label>
      )}
      {(l.motivo || l.ja) && <small className="mut pv-motivo">{l.ja ? 'já está no app' : l.motivo}</small>}
      {editavel && l.pix && (
        <div className="pv-menu">
          <button type="button" className="ghost" aria-pressed={contaPropria} onClick={() => contaMinha(l)}>{contaPropria ? 'Não é conta minha' : 'É conta minha'}</button>
          {l.saida && temBolso && !contaPropria && (
            <button type="button" className="ghost" aria-pressed={l.emprestei} onClick={() => ajustar(l.id, { emprestei: !l.emprestei, marcada: l.emprestei })}>
              {l.emprestei ? 'Não emprestei' : 'Emprestei'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
