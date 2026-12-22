import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import {
  ajustarFixo, apagarGasto, desfazerAporte, desfazerGasto, desfazerIgnorarDobro, ignorarDobro, lerDobrosIgnorados, registrarAporte, removerFixo,
} from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { gastosDoMes, xpDoDia } from '../dados/derivados'
import {
  CHAVES, CHAVES_ORCAMENTO, contaDaSobra, custoMensal, ehFixo, entradasDe, ERRO_LIMITE_METAS, estadoMeta, extratoDe, fixosDoMes, itemDoFixo, itemPagavel, jaSaiuEAinda,
  marcaDoPar, MAX_METAS, oQueMaisPesa, provaveisRepetidos, resumoDoMes, textoDaOrigem, TIPOS_ENTRADA, validarAporte, vinculoDoItem, type ItemBolso,
  type Bolso as BolsoCfg, type ChaveOrcamento, type ContaSobra, type DobroIgnorado, type FixoDoMes, type LinhaSobra, type MetaPoupanca, type ParRepetido, type TipoSobra,
} from '../dominio/bolso'
import { diaCurto, mudarMes, nomeMes, somarDias } from '../dominio/datas'
import { lerReais, reais } from '../dominio/dinheiro'
import { avisoDoMes } from '../dominio/extrato'
import type { Expense, SavingsDeposit } from '../dominio/tipos'
import { FormPagar, SecaoEntradas, SecaoMeDevem } from './BolsoExtras'
import { GastosDoMes } from './BolsoGastos'
import { AVISO_META_MUDOU, FormMeta, reabrirNoCartao } from './BolsoMeta'
import { BotaoOrcamento } from './BolsoOrcamento'

const CORES = ['#0284c7', '#db2777', '#9333ea', '#b45309', '#047857', '#e11d48', '#64748b', '#c2410c', '#4d7c0f']
const dataLonga = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const paraCampo = (cents: number) => (cents > 0 ? (cents / 100).toFixed(2).replace('.', ',') : '')

export function Bolso({ ctx }: { ctx: Ctx }) {
  const { dados, hoje, dispensarAcao } = ctx
  // sair da aba encerra o "Desfazer" de gasto e de meta (RN294, RN305)
  useEffect(() => dispensarAcao, [dispensarAcao])
  const atual = hoje.slice(0, 7)
  const [escolhido, setMes] = useState(atual)
  // RN379: do mês mais antigo com gasto ou entrada extra (até 24 meses antes) ao mês corrente
  const limite = mudarMes(hoje, -24).slice(0, 7)
  const datas = [...dados.expenses.map((e) => e.day), ...entradasDe(dados.config.bolso).map((e) => e.dia)].map((d) => d.slice(0, 7)).filter((m) => m >= limite && m <= atual)
  const primeiro = datas.reduce((a, b) => (b < a ? b : a), atual)
  const mes = escolhido > atual ? atual : escolhido < primeiro ? primeiro : escolhido
  const ir = (n: number) => setMes(mudarMes(`${mes}-01`, n).slice(0, 7))
  const nome = nomeMes(`${mes}-01`)
  const rotulo = `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${mes.slice(0, 4)}`
  return (
    <>
      <header className="top">
        <div className="sp"><h1>Bolso</h1>
          <div className="seletor-mes" role="group" aria-label="Mês">
            <button type="button" className="ghost agseta" aria-label="Mês anterior" disabled={mes <= primeiro} onClick={() => ir(-1)}><Icone nome="back" /></button>
            <p className="sub" aria-live="polite">{rotulo}</p>
            <button type="button" className="ghost agseta prox" aria-label="Próximo mês" disabled={mes >= atual} onClick={() => ir(1)}><Icone nome="back" /></button>
          </div>
        </div>
      </header>
      {mes !== atual ? <MesPassado key={mes} ctx={ctx} mes={mes} /> : dados.config.bolso ? <ComOrcamento ctx={ctx} bolso={dados.config.bolso} /> : <SemOrcamento ctx={ctx} />}
      <button type="button" className="btn2" style={{ marginTop: 16 }} onClick={() => ctx.irPara('noite')}><Icone nome="moon" />Abrir check-in da noite</button>
    </>
  )
}

/** RN59 e RN396: sem bolso na configuração, a visão de antes (total, média, mês anterior e rosca) e um único convite para importar. */
function SemOrcamento({ ctx }: { ctx: Ctx }) {
  const { dados, hoje } = ctx
  const mes = hoje.slice(0, 7)
  const anterior = somarDias(`${mes}-01`, -1).slice(0, 7)
  const atual = gastosDoMes(dados, mes)
  const antes = gastosDoMes(dados, anterior)
  const diaDoMes = +hoje.slice(8)
  const r = 52
  const c = 2 * Math.PI * r
  const comprimentos = atual.lista.map((s) => (s.cents / atual.total) * c)
  const fatias = atual.lista.map((s, i) => {
    const comp = comprimentos[i]
    const off = comprimentos.slice(0, i).reduce((a, b) => a + b, 0)
    return <circle key={s.categoria} cx="70" cy="70" r={r} fill="none" stroke={CORES[i % CORES.length]} strokeWidth="22" strokeDasharray={`${Math.max(0, comp - 2)} ${c - comp + 2}`} strokeDashoffset={-off} />
  })
  const dif = atual.total - antes.total
  return (
    <div className="grade">
      <div className="coluna">
      <h2 className="so-pc">Resumo do mês</h2>
      <section className="card" style={{ marginBottom: 16 }}>
        <b>Orçamento, metas e entradas extras</b>
        <p className="help">Crie seu orçamento aqui, uma pergunta por vez, ou importe um arquivo de configuração em Ajustes. Só a renda já libera entradas extras e quem te deve.</p>
        <div className="acoes-orc">
          <BotaoOrcamento ctx={ctx} classe="cta" />
          <button type="button" className="btn2" onClick={() => ctx.irPara('ajustes')}><Icone nome="gear" />Importar configuração</button>
        </div>
      </section>
      {atual.total > 0 && (
        <>
          <section className="card">
            <span className="mut" style={{ fontSize: 'calc(14 * var(--pt))' }}>Total do mês</span>
            <div className="kpi num">{reais(atual.total)}</div>
            <small className="mut num">Média de {reais(Math.round(atual.total / diaDoMes))} por dia</small>
            <p className="help">{antes.total > 0
              ? `Mês anterior: ${reais(antes.total)} (${dif <= 0 ? `${reais(-dif)} a menos` : `${reais(dif)} a mais`}).`
              : 'Sem gastos no mês anterior para comparar.'}</p>
          </section>
        </>
      )}
      <GastosDoMes ctx={ctx} mes={mes} />
      </div>
      <div className="coluna">
      {atual.total === 0 ? (
        <>
          <h2 className="so-pc">Por categoria</h2>
          <div className="empty">
            <b>Sem gastos neste mês</b>Lance os gastos no check-in da noite, por categoria.
          </div>
        </>
      ) : (
        <>
          <h2>Por categoria</h2>
          <section className="card">
            <div className="row" style={{ gap: 16 }}>
              <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label="Gráfico de rosca dos gastos por categoria" style={{ flex: 'none' }}>
                <g transform="rotate(-90 70 70)">{fatias}</g>
                <text x="70" y="68" textAnchor="middle" fill="var(--tx)" fontWeight="800" fontSize="15">{reais(atual.total)}</text>
                <text x="70" y="86" textAnchor="middle" fill="var(--mu)" fontSize="11">no mês</text>
              </svg>
              <div className="sp" style={{ display: 'grid', gap: 2 }}>
                {atual.lista.slice(0, 3).map((s, i) => (
                  <div key={s.categoria} className="row" style={{ gap: 8, fontSize: 'calc(13 * var(--pt))' }}>
                    <i className="dot" style={{ ['--c' as string]: CORES[i % CORES.length] }} /><span className="sp">{s.categoria}</span><b className="num">{Math.round((s.cents / atual.total) * 100)}%</b>
                  </div>
                ))}
              </div>
            </div>
            <div style={{ marginTop: 8 }}>
              {atual.lista.map((s, i) => (
                <div key={s.categoria}>
                  <div className="leg"><i className="dot" style={{ ['--c' as string]: CORES[i % CORES.length] }} /><span className="nm">{s.categoria}</span><span className="num mut">{Math.round((s.cents / atual.total) * 100)}%</span><b className="num" style={{ minWidth: 80, textAlign: 'right' }}>{reais(s.cents)}</b></div>
                  <div className="bar" style={{ marginBottom: 6, ['--c' as string]: CORES[i % CORES.length] }}><i style={{ width: `${(s.cents / atual.lista[0].cents) * 100}%` }} /></div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
      </div>
    </div>
  )
}

/** RN379: mês passado, só leitura do que aconteceu. Sem sobra, fixos, avisos de repetido nem metas. */
function MesPassado({ ctx, mes }: { ctx: Ctx; mes: string }) {
  const { dados, hoje } = ctx
  const bolso = dados.config.bolso
  const { total, lista } = gastosDoMes(dados, mes)
  const qtd = dados.expenses.filter((e) => e.day.startsWith(mes)).length
  const entradas = entradasDe(bolso).filter((e) => e.dia.startsWith(mes)).sort((a, b) => b.dia.localeCompare(a.dia))
  const somaEntradas = entradas.reduce((s, e) => s + e.valor_cents, 0)
  const aviso = avisoDoMes(extratoDe(bolso).periodos, mes, hoje)
  return (
    <div className="grade">
      <div className="coluna">
        <h2 className="so-pc">Resumo do mês</h2>
        <section className="card">
          {qtd === 0 ? <p className="mut">Nenhum gasto neste mês.</p> : (
            <p className="num" style={{ fontSize: 'calc(17 * var(--pt))' }}>Saiu <b>{reais(total)}</b> <span className="mut">· {qtd} {qtd === 1 ? 'gasto' : 'gastos'}</span></p>
          )}
          {entradas.length > 0 && <p className="num" style={{ marginTop: 6 }}>Entradas extras <b>{reais(somaEntradas)}</b> <span className="mut">· {entradas.length}</span></p>}
          {aviso && <p className="help">{aviso}</p>}
          <p className="help">Mês passado: sem sobra, porque a renda e o plano do orçamento valem para o mês atual.</p>
        </section>
        {entradas.length > 0 && (
          <>
            <h2>Entradas extras</h2>
            <section className="card gastos">
              {entradas.map((e) => (
                <div key={e.id} className="leg">
                  <span className="nm">{e.descricao}<br /><small className="mut">{diaCurto(e.dia)} · {TIPOS_ENTRADA[e.tipo]}</small></span>
                  <b className="num">+ {reais(e.valor_cents)}</b>
                </div>
              ))}
            </section>
          </>
        )}
        <GastosDoMes ctx={ctx} mes={mes} />
      </div>
      <div className="coluna">
        <h2>Por categoria</h2>
        <section className="card" style={{ paddingTop: 8, paddingBottom: 8 }}>
          {lista.length === 0 && <p className="mut">Nenhum gasto neste mês.</p>}
          {lista.map((s, i) => (
            <div key={s.categoria}>
              <div className="leg"><i className="dot" style={{ ['--c' as string]: CORES[i % CORES.length] }} /><span className="nm">{s.categoria}</span><b className="num">{reais(s.cents)}</b></div>
              <div className="bar" style={{ marginBottom: 6, ['--c' as string]: CORES[i % CORES.length] }}><i style={{ width: `${(s.cents / lista[0].cents) * 100}%` }} /></div>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}

type Dlg =
  | { tipo: 'fixo'; gasto: Expense; remover: boolean }
  | { tipo: 'guardar'; meta: MetaPoupanca }
  | { tipo: 'aportes'; metaId: string; nome: string; desfazer: SavingsDeposit | null }
  // folha de meta: `meta` nulo é "Nova meta"; `aviso` aparece quando ela recarrega com a versão de outro aparelho (RN307)
  | { tipo: 'meta'; meta: MetaPoupanca | null; aviso: string }
  // folha "De onde vem" (Adendo 2): `ver` abre o que está por trás de uma linha, sem sair da folha
  | { tipo: 'sobra'; aba: TipoSobra; ver: VerSobra }
type VerSobra = null | 'renda' | 'aportes' | 'metas' | ChaveOrcamento

/** Barra de planejado contra real: até 85% em destaque, até 100% em aviso, acima em erro com o tique do plano. */
function Barra({ pct, rotulo, cor, grossa = false }: { pct: number; rotulo: string; cor?: string; grossa?: boolean }) {
  return (
    <div className={`bar ${grossa ? 'grossa' : ''}`} role="img" aria-label={rotulo} style={{ margin: '6px 0 4px', ...(cor ? { ['--c' as string]: cor } : {}) }}>
      <i style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      {pct > 100 && Number.isFinite(pct) && <span className="plano" style={{ left: `${(100 / pct) * 100}%` }} />}
    </div>
  )
}
const corDoUso = (pct: number) => (pct > 100 ? 'var(--er)' : pct >= 85 ? 'var(--alerta)' : undefined)
const listaDe = (l: readonly string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`)

/** Valor com sinal de menos e o texto "faltou" quando negativo (RN36). */
function Sobra({ cents }: { cents: number }) {
  return cents < 0
    ? <><b className="num over">{reais(cents)}</b> <small className="over">faltou {reais(-cents)}</small></>
    : <b className="num">{reais(cents)}</b>
}

function ComOrcamento({ ctx, bolso }: { ctx: Ctx; bolso: BolsoCfg }) {
  const { dados, hoje } = ctx
  const mes = hoje.slice(0, 7)
  const nomeDoMes = nomeMes(hoje)
  const r = resumoDoMes(bolso, dados.expenses, dados.savings_deposits, mes, hoje, dados.fixed_removals)
  const { jaSaiu, aindaVaiSair } = jaSaiuEAinda(r)
  const [dlg, setDlg] = useState<Dlg | null>(null)
  const fechar = () => setDlg(null)
  const [filtro, setFiltro] = useState<ChaveOrcamento | null>(null)
  const [ignorados, setIgnorados] = useState<DobroIgnorado[]>([])
  const [maisAvisos, setMaisAvisos] = useState(false)
  const avisos = useRef<HTMLDivElement>(null)
  const ocupado = useRef(false) // toque duplo em "Apagar o repetido" apaga uma vez só
  const recarregarIgnorados = useCallback(() => lerDobrosIgnorados(ctx.db).then(setIgnorados, () => setIgnorados([])), [ctx.db])
  useEffect(() => { void recarregarIgnorados() }, [recarregarIgnorados])

  // fixos do mês: os já lançados (mesmo de item que mudou depois, RN45) e os que ainda vão entrar
  const lancados = dados.expenses.filter((e) => ehFixo(e) && e.day.startsWith(mes)).sort((a, b) => a.day.localeCompare(b.day))
  const removidos = new Set(dados.fixed_removals.filter((m) => m.mes === mes).map((m) => m.item_id))
  const pendentes = fixosDoMes(bolso, hoje).filter((f) => !lancados.some((e) => e.id === f.id) && !removidos.has(f.item.id))
  const marcasRemovidas = dados.fixed_removals.filter((m) => m.mes === mes)
  const pares = provaveisRepetidos(dados.expenses, bolso, mes, ignorados)
  const paresVisiveis = maisAvisos ? pares : pares.slice(0, 3)
  const somaDe = (l: { valor: number }[]) => l.reduce((s, x) => s + x.valor, 0)

  const idsConfig = new Set(bolso.metas.map((m) => m.id))
  const ativas = bolso.metas.filter((m) => m.ativa)
  const encerradas = bolso.metas.filter((m) => !m.ativa)
  // RN299: no máximo 20 metas, contando as encerradas
  const novaMeta = () => (bolso.metas.length >= MAX_METAS ? ctx.avisar(ERRO_LIMITE_METAS, 'erro') : setDlg({ tipo: 'meta', meta: null, aviso: '' }))
  const fora = [...new Set(dados.savings_deposits.map((a) => a.meta_id))].filter((id) => !idsConfig.has(id))
  const categorias = CHAVES.filter((k) => r.planejadoPorChave[k] > 0 || r.realPorChave[k] > 0)
  const mesEstourado = r.planejado > 0 && r.real > r.planejado
  // RN356: a folha e o topo usam a mesma conta; o número grande é o total da aba "Prevista"
  const contas = {
    prevista: contaDaSobra('prevista', r, bolso, dados.expenses, dados.savings_deposits, mes, hoje),
    real: contaDaSobra('real', r, bolso, dados.expenses, dados.savings_deposits, mes, hoje),
    planejada: contaDaSobra('planejada', r, bolso, dados.expenses, dados.savings_deposits, mes, hoje),
  }
  const prevista = contas.prevista.total
  const rendaZero = r.renda === 0 && (r.real > 0 || r.aportesNoMes > 0 || r.aportesPlanejados > 0)
  const abrirSobra = (aba: TipoSobra) => setDlg({ tipo: 'sobra', aba, ver: null })
  const filtrar = (k: ChaveOrcamento) => {
    fechar()
    setFiltro(k)
  }
  const irParaAvisos = () => {
    fechar()
    setMaisAvisos(true)
    // depois de a folha fechar, que devolve o foco a quem a abriu
    window.setTimeout(() => {
      avisos.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
      avisos.current?.focus({ preventScroll: true })
    }, 100)
  }

  /** RN361: apaga o gasto à mão do par pelo caminho do "Apagar" (lápide e conferência na transação), com "Desfazer". */
  async function apagarRepetido(p: ParRepetido) {
    if (ocupado.current) return
    ocupado.current = true
    try {
      const res = await apagarGasto(ctx.db, p.manual, hoje)
      await ctx.recarregar()
      if (res.estado === 'ok') {
        ctx.avisarComAcao('Gasto repetido apagado.', 'Desfazer', () => void desfazerApagar(res.antes))
      } else if (res.estado === 'mudou') ctx.avisar('Este gasto mudou em outro aparelho. Confira e salve de novo.', 'erro')
      else if (res.estado === 'sumiu') ctx.avisar('Este gasto não existe mais.', 'erro')
      else ctx.avisar('Este gasto saiu do período editável.', 'erro')
    } catch {
      ctx.avisar('Não consegui salvar. Tente de novo.', 'erro')
    } finally {
      ocupado.current = false
    }
  }
  async function desfazerApagar(antes: Expense | null) {
    try {
      const ok = await desfazerGasto(ctx.db, antes, null)
      await ctx.recarregar()
      if (ok) ctx.avisar('Gasto de volta.')
      else ctx.avisar('Não deu para desfazer: este gasto mudou em outro aparelho.', 'erro')
    } catch {
      ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')
    }
  }
  /** RN362: cala o aviso do par só neste aparelho, com "Desfazer". */
  async function naoRepetido(p: ParRepetido) {
    const marca = marcaDoPar(p, mes)
    try {
      await ignorarDobro(ctx.db, marca, hoje)
      await recarregarIgnorados()
      ctx.avisarComAcao('Aviso escondido.', 'Desfazer', () => void desfazerIgnorarDobro(ctx.db, marca).then(recarregarIgnorados, () => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')))
    } catch {
      ctx.avisar('Não consegui salvar. Tente de novo.', 'erro')
    }
  }
  const usoMes = r.planejado > 0 ? (r.real / r.planejado) * 100 : r.real > 0 ? Infinity : 0

  return (
    <>
      <div className="grade tres">
      <div className="coluna">
      <h2 className="so-pc">Resumo do mês</h2>
      <section className="card dest">
        <button type="button" className="destaque toca" onClick={() => abrirSobra('prevista')}
          aria-label={`Sobra prevista no fim do mês, ${reais(prevista)}${prevista < 0 ? `, faltam ${reais(-prevista)}` : ''}. Ver de onde vem`}>
          <small>Sobra prevista no fim do mês</small>
          <b className={`num ${prevista < 0 ? 'over' : ''}`}>{reais(prevista)}</b>
          {prevista < 0 && <span className="falta">faltam {reais(-prevista)}</span>}
          <span className="help" style={{ marginTop: 2, display: 'block' }}>se o resto do mês seguir o plano</span>
        </button>
        <p className="mut num jasaiu">Já saiu {reais(jaSaiu)} · Ainda vai sair {reais(aindaVaiSair)}</p>
        {r.extras.aindaVaiEntrar > 0 && <p className="mut num jasaiu">Ainda vai entrar {reais(r.extras.aindaVaiEntrar)}</p>}
        <button type="button" className="ghost deonde" onClick={() => abrirSobra('prevista')}>De onde vem este número?</button>
        <p className="row num" style={{ marginTop: 14, fontSize: 'calc(15 * var(--pt))' }}>
          <span className="sp">Gasto até hoje <b>{reais(r.real)}</b> <span className="mut">de {reais(r.planejado)} planejado</span></span>
        </p>
        <Barra pct={usoMes} cor={corDoUso(usoMes)}
          rotulo={`Gasto até hoje: ${reais(r.real)} de ${reais(r.planejado)} planejado${mesEstourado ? ', acima do planejado' : ''}`} />
        {mesEstourado && <p className="over row" style={{ gap: 6, fontSize: 'calc(14 * var(--pt))' }}><Icone nome="alert" />Mês {reais(r.real - r.planejado)} acima do planejado</p>}
        {r.real === 0 && <p className="help">Nenhum gasto lançado neste mês.</p>}
        <details className="detalhes">
          <summary>Ver detalhes</summary>
          <div className="kpis" style={{ marginTop: 0, marginBottom: 4 }}>
            <div><small>Renda</small><b className="num">{reais(r.renda)}</b></div>
            <button type="button" className="kpi-toca" onClick={() => abrirSobra('real')} aria-label={`Sobra real, ${reais(contas.real.total)}. Ver de onde vem`}>
              <small>Sobra real</small><Sobra cents={contas.real.total} />
            </button>
            <button type="button" className="kpi-toca" onClick={() => abrirSobra('planejada')} aria-label={`Sobra planejada, ${reais(contas.planejada.total)}. Ver de onde vem`}>
              <small>Sobra planejada</small><Sobra cents={contas.planejada.total} />
            </button>
          </div>
          <p className="help">Sobra real é a renda menos o que já saiu. Sobra planejada segue só o plano. Toque numa delas para ver de onde vem.</p>
        </details>
      </section>

      {r.metasPedemAMais > 0 && (
        <div className="banner" role="status" style={{ marginTop: 12, marginBottom: 0 }}>
          <Icone nome="alert" /><span>Suas metas pedem {reais(r.metasPedemAMais)} a mais do que sobra por mês.</span>
        </div>
      )}
      {rendaZero && (
        <div className="banner" role="status" style={{ marginTop: 12, marginBottom: 0 }}>
          <Icone nome="alert" /><span>Seu orçamento está com renda {reais(0)}. Confira o arquivo importado.</span>
        </div>
      )}
      <div ref={avisos} tabIndex={-1} className="avisos-rep">
        {paresVisiveis.map((p) => (
          <div key={`${p.fixo.id}:${p.manual.id}`} className="banner repetido" role="status">
            <Icone nome="alert" />
            <span className="sp">
              Provável lançamento repetido: {p.nome} entrou automático em {diaCurto(p.fixo.day)} ({reais(p.fixo.amount_cents)}) e você lançou "{p.manual.note ?? p.manual.category}" em {diaCurto(p.manual.day)} ({reais(p.manual.amount_cents)}).
              {p.valoresDiferentes && ' Os valores são diferentes: confira qual está certo.'}
            </span>
            <span className="acoes-rep">
              <button type="button" className="btn2 danger" onClick={() => void apagarRepetido(p)}>Apagar o repetido</button>
              <button type="button" className="ghost" onClick={() => void naoRepetido(p)}>Não é repetido</button>
            </span>
          </div>
        ))}
        {pares.length > paresVisiveis.length && <button type="button" className="ghost" onClick={() => setMaisAvisos(true)}>Ver mais {pares.length - paresVisiveis.length}</button>}
      </div>

      <GastosDoMes ctx={ctx} mes={mes} aoAbrirFixo={(e) => setDlg({ tipo: 'fixo', gasto: e, remover: false })} filtro={filtro} aoLimparFiltro={() => setFiltro(null)} />

      </div>
      <div className="coluna">
      <SecaoEntradas ctx={ctx} bolso={bolso} r={r} />
      <SecaoMeDevem ctx={ctx} bolso={bolso} />
      <div className="h2lin">
        <h2>Metas</h2>
        <button type="button" className="ghost nova" onClick={novaMeta}><Icone nome="plus" />Nova meta</button>
      </div>
      {ativas.length === 0 && <p className="mut" style={{ fontSize: 'calc(14 * var(--pt))' }}>Nenhuma meta ativa. Toque em Nova meta para criar a primeira.</p>}
      {ativas.map((m) => <CartaoMeta key={m.id} ctx={ctx} meta={m} podeGuardar abrir={setDlg} />)}
      {encerradas.length > 0 && <h2>Encerradas</h2>}
      {encerradas.map((m) => <CartaoMeta key={m.id} ctx={ctx} meta={m} podeGuardar={false} abrir={setDlg} />)}
      {fora.length > 0 && <h2>Fora da configuração</h2>}
      {fora.map((id) => {
        const lista = dados.savings_deposits.filter((a) => a.meta_id === id)
        return (
          <section key={id} className="card" style={{ marginBottom: 8 }}>
            <div className="row"><b className="sp">{id}</b><span className="num">{reais(lista.reduce((s, a) => s + a.amount_cents, 0))} guardados</span></div>
            <p className="help">Esta meta saiu da configuração. Os valores continuam guardados.</p>
            <button type="button" className="ghost" style={{ paddingLeft: 0 }} onClick={() => setDlg({ tipo: 'aportes', metaId: id, nome: id, desfazer: null })}>Ver o que já guardei</button>
          </section>
        )
      })}

      </div>
      <div className="coluna">
      <h2>Por categoria</h2>
      <section className="card" style={{ paddingTop: 8, paddingBottom: 8 }}>
        {categorias.length === 0 && <p className="mut">Nenhum item seu no plano e nenhum gasto neste mês.</p>}
        {categorias.map((k) => {
          const plan = r.planejadoPorChave[k]
          const real = r.realPorChave[k]
          const acima = plan > 0 && real > plan
          const pct = plan > 0 ? (real / plan) * 100 : Infinity
          const perto = !acima && plan > 0 && pct >= 85
          const { nome, gastos } = CHAVES_ORCAMENTO[k]
          const soma = gastos.length === 1 && gastos[0] === nome ? '' : listaDe(gastos)
          return (
            <div key={k} className="cat">
              <button type="button" className="row cat-toca" onClick={() => filtrar(k)} aria-label={`${nome}: ${reais(real)} de ${reais(plan)}. Ver gastos`}>
                <span className="sp">{nome}{soma && <small>{soma}</small>}</span><span className="num">{reais(real)} <span className="mut">de {reais(plan)}</span></span>
              </button>
              <Barra pct={pct} cor={plan === 0 ? 'var(--er)' : corDoUso(pct)}
                rotulo={`${nome}: ${reais(real)} de ${reais(plan)}${acima ? ', acima do planejado' : plan === 0 ? ', fora do plano' : perto ? ', perto do limite' : ''}`} />
              {acima && <p className="aviso over"><Icone nome="alert" />{reais(real - plan)} acima do planejado</p>}
              {perto && <p className="aviso alerta"><Icone nome="alert" />{real === plan ? 'no limite' : 'perto do limite'}</p>}
              {plan === 0 && <p className="aviso over"><Icone nome="alert" />fora do plano</p>}
            </div>
          )
        })}
      </section>

      {(lancados.length > 0 || pendentes.length > 0 || marcasRemovidas.length > 0) && (
        <>
          <h2>Fixos do mês</h2>
          <section className="card" style={{ padding: '4px 16px' }}>
            {lancados.length > 0 && <GrupoFixos titulo="Já lançados" qtd={lancados.length} total={lancados.reduce((s, e) => s + e.amount_cents, 0)} />}
            {lancados.map((e) => {
              const item = bolso.itens.find((it) => it.id === itemDoFixo(e.id))
              const plano = item ? custoMensal(item.calculo) : null
              const ajustado = plano !== null && plano !== e.amount_cents
              return (
                <button key={e.id} type="button" className="leg" style={{ width: '100%', textAlign: 'left' }} onClick={() => setDlg({ tipo: 'fixo', gasto: e, remover: false })}
                  aria-label={`${e.note ?? itemDoFixo(e.id)}, lançado em ${diaCurto(e.day)}, ${reais(e.amount_cents)}${ajustado ? `, ajustado, plano ${reais(plano)}` : ''}. Ajustar ou remover`}>
                  <span className="nm">{e.note ?? itemDoFixo(e.id)}<br /><small className="mut">{diaCurto(e.day)} <span className="selo auto">Automático</span></small>
                    {ajustado && <><br /><small className="mut num">ajustado: {reais(e.amount_cents)} (plano {reais(plano)})</small></>}</span>
                  <b className="num">{reais(e.amount_cents)}</b>
                </button>
              )
            })}
            {pendentes.length > 0 && <GrupoFixos titulo="Ainda vão entrar" qtd={pendentes.length} total={somaDe(pendentes)} />}
            {pendentes.map((f) => (
              <div key={f.id} className="leg">
                <span className="nm">{f.item.nome}<br /><small className="mut">entra dia {+f.dia.slice(8)}</small></span>
                <span className="num mut">{reais(f.valor)}</span>
              </div>
            ))}
            {marcasRemovidas.length > 0 && <GrupoFixos titulo="Removidos deste mês" qtd={marcasRemovidas.length} />}
            {marcasRemovidas.map((m) => (
              <div key={m.item_id} className="leg">
                <span className="nm mut">{bolso.itens.find((it) => it.id === m.item_id)?.nome ?? m.item_id}<br /><small>removido só deste mês</small></span>
              </div>
            ))}
          </section>
        </>
      )}

      <section className="card" style={{ marginTop: 24, borderStyle: 'dashed' }}>
        <b>Referência (não sai do seu bolso)</b>
        <div className="row" style={{ marginTop: 8 }}><span className="sp mut">Custo de vida total estimado</span><b className="num">{reais(r.totalEstimado)}</b></div>
        <div className="row" style={{ marginTop: 4 }}><span className="sp mut">Morando sozinho</span><b className="num">{reais(r.morandoSozinho)}</b></div>
        <p className="help">Soma os itens ativos de qualquer pagador; morando sozinho inclui também a moradia que hoje está inativa. Não entra no gasto real nem na sobra.</p>
      </section>

      </div>
      </div>

      <Dialogo aberto={dlg !== null} aoFechar={fechar} titulo={
        dlg?.tipo === 'fixo' ? (dlg.remover ? 'Remover este fixo?' : dlg.gasto.note ?? 'Fixo do mês')
          : dlg?.tipo === 'guardar' ? `Guardar em ${dlg.meta.nome}`
            : dlg?.tipo === 'aportes' ? (dlg.desfazer ? 'Desfazer este valor guardado?' : `O que já guardei em ${dlg.nome}`)
              : dlg?.tipo === 'meta' ? (dlg.meta ? 'Editar meta' : 'Nova meta')
                : dlg?.tipo === 'sobra' ? 'De onde vem' : ''
      }>
        {dlg?.tipo === 'fixo' && <FormFixo key={`${dlg.gasto.id}:${dlg.remover}`} ctx={ctx} gasto={dlg.gasto} remover={dlg.remover} nomeDoMes={nomeDoMes}
          aoRemover={() => setDlg({ ...dlg, remover: true })} fechar={fechar} />}
        {dlg?.tipo === 'guardar' && <FormAporte key={dlg.meta.id} ctx={ctx} meta={dlg.meta} fechar={fechar} />}
        {dlg?.tipo === 'aportes' && <ListaAportes ctx={ctx} dlg={dlg} mudar={setDlg} fechar={fechar} />}
        {dlg?.tipo === 'meta' && <FormMeta key={dlg.meta ? `${dlg.meta.id}:${dlg.aviso}:${JSON.stringify(dlg.meta)}` : 'nova'} ctx={ctx} meta={dlg.meta} aviso={dlg.aviso}
          trocar={(atual) => setDlg({ tipo: 'meta', meta: atual, aviso: AVISO_META_MUDOU })} fechar={fechar} />}
        {dlg?.tipo === 'sobra' && <DeOndeVem ctx={ctx} bolso={bolso} conta={contas[dlg.aba]} ver={dlg.ver} pendentes={pendentes} repetidos={pares.length}
          mudar={(aba, ver) => setDlg({ tipo: 'sobra', aba, ver })} filtrar={filtrar} irParaAvisos={irParaAvisos}
          verNaMeta={(metaId, nome) => setDlg({ tipo: 'aportes', metaId, nome, desfazer: null })} fechar={fechar} />}
      </Dialogo>
    </>
  )
}

/** Cabeçalho de grupo em "Fixos do mês" (RN359): nome, quantidade e total. */
function GrupoFixos({ titulo, qtd, total }: { titulo: string; qtd: number; total?: number }) {
  return (
    <p className="grupo-fixos"><span className="sp">{titulo} ({qtd})</span>{total !== undefined && <b className="num">{reais(total)}</b>}</p>
  )
}

const ABAS: { tipo: TipoSobra; nome: string }[] = [{ tipo: 'prevista', nome: 'Prevista' }, { tipo: 'real', nome: 'Real' }, { tipo: 'planejada', nome: 'Planejada' }]
const TOTAL_DA_ABA: Record<TipoSobra, string> = { prevista: 'Sobra prevista no fim do mês', real: 'Sobra real', planejada: 'Sobra planejada' }
const MENOS = '\u2212'

/**
 * Folha "De onde vem" (Adendo 2, RN352 a RN358, RN365): renda, menos cada parcela, igual à sobra da aba.
 * Cada linha é um botão: categoria abre a lista filtrada (ou os itens do plano), metas abrem os valores, renda explica a origem.
 */
function DeOndeVem({ ctx, bolso, conta, ver, pendentes, repetidos, mudar, filtrar, irParaAvisos, verNaMeta, fechar }: {
  ctx: Ctx; bolso: BolsoCfg; conta: ContaSobra; ver: VerSobra; pendentes: FixoDoMes[]; repetidos: number
  mudar: (aba: TipoSobra, ver: VerSobra) => void; filtrar: (k: ChaveOrcamento) => void; irParaAvisos: () => void
  verNaMeta: (metaId: string, nome: string) => void; fechar: () => void
}) {
  const { hoje } = ctx
  const aba = conta.tipo
  if (ver) return <PorTrasDaLinha ctx={ctx} bolso={bolso} ver={ver} voltar={() => mudar(aba, null)} verNaMeta={verNaMeta} fechar={fechar} />

  const origem = conta.renda === 0 ? `${reais(0)}, ${bolso.origem === null ? 'confira em Ajustes' : 'confira o arquivo'}` : textoDaOrigem(bolso.origem)
  const tocar = (l: LinhaSobra) => {
    if (l.id === 'metas') return mudar(aba, aba === 'planejada' ? 'metas' : 'aportes')
    // F23: na prevista, a linha também abre os itens do plano, com "Pagar com uma entrada"
    if (aba === 'planejada' || (aba === 'prevista' && temItens(l.id))) return mudar(aba, l.id)
    filtrar(l.id)
  }
  const temItens = (k: ChaveOrcamento) => bolso.itens.some((it) => it.categoria === k && it.ativo && it.pago_por === 'eu')
  const acao = (l: LinhaSobra) => (l.id === 'metas' ? (aba === 'planejada' ? 'ver metas' : 'ver valores guardados')
    : aba === 'planejada' || (aba === 'prevista' && temItens(l.id)) ? 'ver itens do plano' : 'ver gastos')
  const semGasto = aba === 'real' && !conta.linhas.some((l) => l.id !== 'metas')
  const negativa = conta.total < 0
  const pesa = negativa ? oQueMaisPesa(conta) : []
  const dias = [...new Set(pendentes.map((f) => +f.dia.slice(8)))]
  const totalPendentes = pendentes.reduce((s, f) => s + f.valor, 0)

  return (
    <>
      <div className="row cab-sobra">
        <div className="segctl" role="group" aria-label="Qual sobra">
          {ABAS.map((a) => <button key={a.tipo} type="button" aria-pressed={a.tipo === aba} onClick={() => mudar(a.tipo, null)}>{a.nome}</button>)}
        </div>
        <span className="mut">{nomeMes(hoje)} de {hoje.slice(0, 4)}</span>
      </div>
      <ol className="conta" aria-label={`Conta da ${TOTAL_DA_ABA[aba].toLowerCase()}`}>
        <li>
          <button type="button" className="conta-lin" onClick={() => mudar(aba, 'renda')} aria-label={`Renda, mais ${reais(conta.renda)}, ${origem}. Ver de onde vem a renda`}>
            <span className="nm">Renda<small>{origem}</small></span><b className="num">+ {reais(conta.renda)}</b>
          </button>
        </li>
        {conta.extras.linhas.length > 0 && (
          <li className="conta-lin conta-extras">
            <span className="nm">Entradas extras
              {conta.extras.linhas.map((l) => (
                <small key={l.entrada.id}>{l.detalhe}{l.falta > 0 && <span className="over"> · {l.entrada.descricao} não cobre tudo: faltam {reais(l.falta)}</span>}</small>
              ))}
            </span>
            <b className="num">+ {reais(conta.extras.total)}</b>
          </li>
        )}
        {semGasto && (
          <li className="conta-lin fora"><span className="nm mut">Nenhum gasto lançado neste mês</span><span className="num mut">{reais(0)}</span></li>
        )}
        {conta.linhas.map((l) => (
          <li key={l.id}>
            <button type="button" className="conta-lin" onClick={() => tocar(l)} aria-label={`${l.nome}, menos ${reais(l.valor)}, ${l.detalhe}, ${acao(l)}`}>
              <span className="nm">{l.nome}<small>{l.detalhe}</small></span><b className="num">{MENOS} {reais(l.valor)}</b>
            </button>
          </li>
        ))}
        <li className="conta-tot">
          <span className="nm"><span className="sr">igual a </span>{TOTAL_DA_ABA[aba]}</span>
          <span className={`num ${negativa ? 'over' : ''}`}>
            <span className="row" style={{ gap: 6 }}>{negativa && <Icone nome="alert" />}<b>= {reais(conta.total)}</b></span>
            {negativa && <small>faltou {reais(-conta.total)}</small>}
          </span>
        </li>
      </ol>
      {aba === 'prevista' && <p className="help num">Já saiu {reais(conta.jaSaiu)} · Ainda vai sair {reais(conta.aindaVaiSair)}</p>}
      {conta.outrosMeses && <p className="help">{conta.outrosMeses}</p>}

      {negativa && (
        <div className="pesa">
          <p><b>O que mais pesa:</b> {listaDe(pesa.map((l) => `${l.nome} ${reais(l.valor)}`))}.</p>
          {conta.acimaDoPlano.length > 0 && (
            <p>Acima do plano: {listaDe(conta.acimaDoPlano.map((a) => `${a.nome} (${reais(a.excesso)} a mais)`))}.</p>
          )}
          {aba !== 'planejada' && repetidos > 0 && (
            <p>{repetidos === 1 ? 'Há 1 provável lançamento repetido.' : `Há ${repetidos} prováveis lançamentos repetidos.`}{' '}
              <button type="button" className="ghost" onClick={irParaAvisos}>Ver o aviso</button></p>
          )}
        </div>
      )}
      {aba === 'real' && pendentes.length > 0 && (
        <p className="help">Ainda vão entrar este mês: {reais(totalPendentes)} em {pendentes.length === 1 ? '1 fixo' : `${pendentes.length} fixos`} ({dias.length === 1 ? 'dia' : 'dias'} {listaDe(dias.map(String))}). Não estão na conta acima.</p>
      )}
      {aba === 'real' && conta.semGasto.length > 0 && <p className="help">Sem gasto: {listaDe(conta.semGasto)}.</p>}
      <div className="acoes"><button type="button" className="btn2" onClick={fechar}>Fechar</button></div>
    </>
  )
}

/** O que está por trás de uma linha da folha (RN358, RN363): só leitura, com "Voltar" para a conta. */
function PorTrasDaLinha({ ctx, bolso, ver, voltar, verNaMeta, fechar }: {
  ctx: Ctx; bolso: BolsoCfg; ver: Exclude<VerSobra, null>; voltar: () => void; verNaMeta: (metaId: string, nome: string) => void; fechar: () => void
}) {
  const { dados, hoje } = ctx
  const mes = hoje.slice(0, 7)
  // RN385: "Pagar com uma entrada" abre na mesma folha
  const [pagar, setPagar] = useState<ItemBolso | null>(null)
  if (pagar) return <FormPagar ctx={ctx} bolso={bolso} item={pagar} entrada={null} fechar={fechar} />
  let titulo: string
  let corpo: ReactNode
  if (ver === 'renda') {
    titulo = `Renda: ${reais(bolso.renda_mensal_cents)}`
    corpo = <p>{bolso.origem === null
      ? 'A renda foi definida aqui no app. Para mudar, toque em "Editar orçamento" em Ajustes.'
      : 'A renda vem do arquivo de orçamento. Para mudar, toque em "Editar orçamento" em Ajustes ou importe o arquivo de novo.'}</p>
  } else if (ver === 'aportes') {
    titulo = 'Guardado nas metas neste mês'
    const lista = dados.savings_deposits.filter((a) => a.day.startsWith(mes)).sort((a, b) => b.day.localeCompare(a.day) || b.created_at.localeCompare(a.created_at))
    corpo = lista.map((a) => {
      const meta = bolso.metas.find((m) => m.id === a.meta_id)
      return (
        <div key={a.id} className="leg">
          <span className="nm">{meta?.nome ?? a.meta_id}{!meta && <small className="mut"> · fora da configuração</small>}<br /><small className="mut">{dataLonga(a.day)}</small></span>
          <b className="num">{reais(a.amount_cents)}</b>
          <button type="button" className="ghost" onClick={() => verNaMeta(a.meta_id, meta?.nome ?? a.meta_id)}>Ver na meta</button>
        </div>
      )
    })
  } else if (ver === 'metas') {
    titulo = 'Guardar nas metas'
    corpo = bolso.metas.filter((m) => m.ativa && !estadoMeta(m, dados.savings_deposits, mes).concluida).map((m) => (
      <div key={m.id} className="leg"><span className="nm">{m.nome}<br /><small className="mut">guardar por mês</small></span><b className="num">{reais(m.aporte_mensal_cents)}</b></div>
    ))
  } else {
    titulo = `Itens do plano: ${CHAVES_ORCAMENTO[ver].nome}`
    corpo = (
      <>
        {bolso.itens.filter((it) => it.categoria === ver && it.ativo && it.pago_por === 'eu').map((it) => {
          const pago = vinculoDoItem(bolso, it.id, mes)
          return (
            <div key={it.id} className="leg item-pagavel">
              <span className="nm">{it.nome}<br /><small className="mut">{it.lancamento === 'automatico' ? `automático, dia ${it.dia}` : 'manual'}{pago && ` · paga com ${pago.entrada.descricao}`}</small></span>
              <b className="num">{reais(custoMensal(it.calculo))}</b>
              {itemPagavel(it) && <button type="button" className="ghost" onClick={() => setPagar(it)} aria-label={`${pago ? 'Mudar o pago com de' : 'Pagar'} ${it.nome} com uma entrada`}>{pago ? 'Mudar o pago com' : 'Pagar com uma entrada'}</button>}
            </div>
          )
        })}
        <p className="help">Os itens vêm do arquivo de orçamento.</p>
      </>
    )
  }
  return (
    <>
      <p><b>{titulo}</b></p>
      {corpo}
      <div className="acoes"><button type="button" className="btn2" onClick={voltar}><Icone nome="back" />Voltar</button></div>
    </>
  )
}

function CartaoMeta({ ctx, meta, podeGuardar, abrir }: { ctx: Ctx; meta: MetaPoupanca; podeGuardar: boolean; abrir: (d: Dlg) => void }) {
  const e = estadoMeta(meta, ctx.dados.savings_deposits, ctx.hoje.slice(0, 7))
  const encerrada = !meta.ativa
  const [reabrindo, setReabrindo] = useState(false)
  async function reabrir() {
    if (reabrindo) return
    setReabrindo(true)
    await reabrirNoCartao(ctx, meta)
    setReabrindo(false)
  }
  return (
    <section className={`card meta ${e.concluida ? 'concluida' : ''} ${encerrada ? 'pausada' : ''}`}>
      <div className="row">
        <b className="sp nm" style={{ fontSize: 'calc(17 * var(--pt))' }}>{meta.nome}</b>
        {e.concluida && <span className="selo"><Icone nome="check" />Concluída</span>}
        {encerrada ? <span className="selo pausa">Encerrada</span> : !e.concluida && <span className="selo">{Math.floor(e.pct)}%</span>}
        <button type="button" className="ghost editar" aria-label={`Editar a meta ${meta.nome}`} onClick={() => abrir({ tipo: 'meta', meta, aviso: '' })}>Editar</button>
      </div>
      <div className="valor">{reais(e.guardado)} <small>de {reais(meta.alvo_cents)}</small></div>
      <Barra grossa pct={e.pct} cor={e.concluida ? 'var(--ok)' : undefined} rotulo={`${meta.nome}: ${reais(e.guardado)} de ${reais(meta.alvo_cents)}${e.concluida ? ', concluída' : ''}`} />
      {e.concluida ? (
        <p className="help" style={{ marginTop: 0 }}>
          {e.aporteQueConcluiu ? `Concluída em ${dataLonga(e.aporteQueConcluiu.day)}` : 'Concluída'}{e.alem > 0 && ` · ${reais(e.alem)} além do alvo`}
        </p>
      ) : (
        <p className="help" style={{ marginTop: 0 }}>Falta {reais(e.falta)} · {e.previsao ? `previsão ${e.previsao}` : 'sem previsão (sem valor mensal planejado)'}</p>
      )}
      {(podeGuardar && !e.concluida) || encerrada || e.aportes.length > 0 ? (
        <div className="row" style={{ marginTop: 10, gap: 8 }}>
          {encerrada && <button type="button" className="btn2" style={{ minHeight: 44, flex: 1 }} disabled={reabrindo} onClick={() => void reabrir()}>Reabrir</button>}
          {podeGuardar && !e.concluida && <button type="button" className="btn2" style={{ minHeight: 44, flex: 1 }} onClick={() => abrir({ tipo: 'guardar', meta })}><Icone nome="plus" />Guardar</button>}
          {e.aportes.length > 0 && <button type="button" className="ghost" onClick={() => abrir({ tipo: 'aportes', metaId: meta.id, nome: meta.nome, desfazer: null })}>Ver o que já guardei</button>}
        </div>
      ) : null}
    </section>
  )
}

function FormFixo({ ctx, gasto, remover, nomeDoMes, aoRemover, fechar }: {
  ctx: Ctx; gasto: Expense; remover: boolean; nomeDoMes: string; aoRemover: () => void; fechar: () => void
}) {
  const [valor, setValor] = useState(paraCampo(gasto.amount_cents))
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  async function executar(acao: () => Promise<void>, ok: string) {
    if (salvando) return
    setSalvando(true)
    try {
      await acao()
      await ctx.recarregar()
      fechar()
      ctx.avisar(ok)
    } catch {
      setSalvando(false)
      ctx.avisar('Não consegui salvar. Tente de novo.', 'erro')
    }
  }
  function salvarValor() {
    const r = lerReais(valor)
    if (!r.ok) return setErro(r.erro)
    void executar(() => ajustarFixo(ctx.db, gasto.id, r.cents), 'Valor deste mês ajustado.')
  }

  if (remover) {
    return (
      <>
        <p>Remover este fixo só de {nomeDoMes}? Ele volta no mês que vem.</p>
        <p className="mut">{gasto.note}: {reais(gasto.amount_cents)} em {diaCurto(gasto.day)}.</p>
        <div className="acoes">
          <button type="button" className="btn2 danger" disabled={salvando} onClick={() => executar(() => removerFixo(ctx.db, gasto.id), 'Fixo removido deste mês.')}>Remover deste mês</button>
          <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
        </div>
      </>
    )
  }
  return (
    <>
      <p className="mut">Lançado automaticamente em {diaCurto(gasto.day)}, em {gasto.category}.</p>
      <label className="field" style={{ marginTop: 12, display: 'block' }}>
        <span className="lb">Ajustar valor deste mês (R$)</span>
        <input className="fld" inputMode="decimal" value={valor} aria-invalid={erro ? true : undefined} onChange={(e) => { setValor(e.target.value); setErro('') }} />
      </label>
      {erro && <p className="err" role="alert">{erro}</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={salvando} onClick={salvarValor}>Salvar novo valor</button>
        <button type="button" className="btn2 danger" onClick={aoRemover}>Remover deste mês</button>
        <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
      </div>
    </>
  )
}

function FormAporte({ ctx, meta, fechar }: { ctx: Ctx; meta: MetaPoupanca; fechar: () => void }) {
  const { hoje } = ctx
  const [valor, setValor] = useState(paraCampo(meta.aporte_mensal_cents))
  const [data, setData] = useState(hoje)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const lido = lerReais(valor)

  async function salvar() {
    if (salvando) return
    const r = validarAporte(valor, data, hoje)
    if (!r.ok) return setErro(r.erro)
    setSalvando(true)
    const antes = xpDoDia(ctx.dados, hoje)
    const mes = hoje.slice(0, 7)
    const jaConcluida = estadoMeta(meta, ctx.dados.savings_deposits, mes).concluida
    try {
      await registrarAporte(ctx.db, { meta_id: meta.id, amount_cents: r.cents, day: r.day, registered_day: hoje })
      const novo = await ctx.recarregar()
      fechar()
      const concluiu = !jaConcluida && estadoMeta(meta, novo.savings_deposits, mes).concluida
      const ganho = xpDoDia(novo, hoje) - antes
      const doAporte = ganho - (concluiu ? 50 : 0)
      ctx.avisar(`Guardado em ${meta.nome}${doAporte > 0 ? `. +${doAporte} XP` : ''}${concluiu ? '. Meta concluída! +50 XP' : ''}`)
    } catch {
      setSalvando(false)
      ctx.avisar('Não consegui salvar. Tente de novo.', 'erro')
    }
  }

  return (
    <>
      <label className="field" style={{ marginTop: 12, display: 'block' }}>
        <span className="lb">Valor (R$)</span>
        <input className="fld num" inputMode="decimal" placeholder="Ex.: 25,90" value={valor} aria-invalid={erro ? true : undefined}
          onFocus={(e) => e.target.select()} onChange={(e) => { setValor(e.target.value); setErro('') }} />
      </label>
      <label className="field" style={{ display: 'block' }}>
        <span className="lb">Data</span>
        <input className="fld num" type="date" value={data} min={somarDias(hoje, -31)} max={hoje} onChange={(e) => { setData(e.target.value); setErro('') }} />
      </label>
      {erro && <p className="err" role="alert">{erro}</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={salvando} onClick={salvar}>
          {salvando ? <><span className="gira" />Salvando...</> : <><Icone nome="check" />{lido.ok ? `Guardar ${reais(lido.cents)}` : 'Guardar'}</>}
        </button>
        <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
      </div>
    </>
  )
}

function ListaAportes({ ctx, dlg, mudar, fechar }: { ctx: Ctx; dlg: Extract<Dlg, { tipo: 'aportes' }>; mudar: (d: Dlg) => void; fechar: () => void }) {
  const [salvando, setSalvando] = useState(false)
  const lista = ctx.dados.savings_deposits.filter((a) => a.meta_id === dlg.metaId)
    .sort((a, b) => b.day.localeCompare(a.day) || b.created_at.localeCompare(a.created_at))
  const alvo = dlg.desfazer

  async function desfazer(a: SavingsDeposit) {
    if (salvando) return
    setSalvando(true)
    try {
      await desfazerAporte(ctx.db, a.id)
      await ctx.recarregar()
      fechar()
      ctx.avisar('Valor desfeito. Progresso e XP recalculados.')
    } catch {
      setSalvando(false)
      ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')
    }
  }

  if (alvo) {
    return (
      <>
        <p>Desfazer os {reais(alvo.amount_cents)} guardados em {diaCurto(alvo.day)}? O XP ganho com eles sai.</p>
        <div className="acoes">
          <button type="button" className="btn2 danger" disabled={salvando} onClick={() => desfazer(alvo)}>Desfazer</button>
          <button type="button" className="btn2" onClick={() => mudar({ ...dlg, desfazer: null })}>Voltar</button>
        </div>
      </>
    )
  }
  return (
    <>
      {lista.length === 0 ? <p className="mut">Nada guardado nesta meta ainda.</p> : lista.map((a) => (
        <div key={a.id} className="leg">
          <span className="nm num">{reais(a.amount_cents)}<br /><small className="mut">{dataLonga(a.day)}</small></span>
          <button type="button" className="ghost" aria-label={`Desfazer os ${reais(a.amount_cents)} guardados em ${diaCurto(a.day)}`} onClick={() => mudar({ ...dlg, desfazer: a })}>Desfazer</button>
        </div>
      ))}
      <div className="acoes"><button type="button" className="btn2" onClick={fechar}>Fechar</button></div>
    </>
  )
}
