import { useEffect, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { FalarBolso } from '../componentes/FalarBolso'
import { Icone } from '../componentes/Icone'
import { ajustarFixo, desfazerAporte, registrarAporte, removerFixo } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { gastosDoMes, xpDoDia } from '../dados/derivados'
import {
  CHAVES, CHAVES_ORCAMENTO, ehFixo, ERRO_LIMITE_METAS, estadoMeta, fixosDoMes, itemDoFixo, MAX_METAS, possiveisDobros, resumoDoMes, sobraPrevista, validarAporte,
  type Bolso as BolsoCfg, type MetaPoupanca,
} from '../dominio/bolso'
import { diaCurto, nomeMes, somarDias } from '../dominio/datas'
import { lerReais, reais } from '../dominio/dinheiro'
import type { Expense, SavingsDeposit } from '../dominio/tipos'
import { GastosDoMes } from './BolsoGastos'
import { AVISO_META_MUDOU, FormMeta, reabrirNoCartao } from './BolsoMeta'

const CORES = ['#38bdf8', '#f472b6', '#c084fc', '#fbbf24', '#34d399', '#fb7185', '#94a3b8', '#fb923c', '#a3e635']
const dataLonga = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const paraCampo = (cents: number) => (cents > 0 ? (cents / 100).toFixed(2).replace('.', ',') : '')

export function Bolso({ ctx }: { ctx: Ctx }) {
  const { dados, hoje, dispensarAcao } = ctx
  // sair da aba encerra o "Desfazer" de gasto e de meta (RN294, RN305)
  useEffect(() => dispensarAcao, [dispensarAcao])
  return (
    <>
      <header className="top"><div className="sp"><h1>Bolso</h1><p className="sub" style={{ textTransform: 'capitalize' }}>{nomeMes(hoje)}</p></div></header>
      <FalarBolso ctx={ctx} />
      {dados.config.bolso ? <ComOrcamento ctx={ctx} bolso={dados.config.bolso} /> : <SemOrcamento ctx={ctx} />}
      <button type="button" className="btn2" style={{ marginTop: 16 }} onClick={() => ctx.irPara('noite')}><Icone nome="moon" />Abrir check-in da noite</button>
    </>
  )
}

/** RN59: sem bolso na configuração, a visão de antes (total, média, mês anterior e rosca) e o convite para importar. */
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
        <b>Orçamento e metas</b>
        <p className="help">Importe sua configuração em Ajustes para ver orçamento e metas.</p>
        <button type="button" className="btn2" style={{ marginTop: 12 }} onClick={() => ctx.irPara('ajustes')}><Icone nome="gear" />Abrir Ajustes</button>
      </section>
      {atual.total > 0 && (
        <>
          <section className="card">
            <span className="mut" style={{ fontSize: 14 }}>Total do mês</span>
            <div className="kpi num">{reais(atual.total)}</div>
            <small className="mut num">Média de {reais(Math.round(atual.total / diaDoMes))} por dia</small>
            <p className="help">{antes.total > 0
              ? `Mês anterior: ${reais(antes.total)} (${dif <= 0 ? `${reais(-dif)} a menos` : `${reais(dif)} a mais`}).`
              : 'Sem gastos no mês anterior para comparar.'}</p>
          </section>
        </>
      )}
      <GastosDoMes ctx={ctx} />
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
                  <div key={s.categoria} className="row" style={{ gap: 8, fontSize: 13 }}>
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

type Dlg =
  | { tipo: 'fixo'; gasto: Expense; remover: boolean }
  | { tipo: 'guardar'; meta: MetaPoupanca }
  | { tipo: 'aportes'; metaId: string; nome: string; desfazer: SavingsDeposit | null }
  // folha de meta: `meta` nulo é "Nova meta"; `aviso` aparece quando ela recarrega com a versão de outro aparelho (RN307)
  | { tipo: 'meta'; meta: MetaPoupanca | null; aviso: string }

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
  const r = resumoDoMes(bolso, dados.expenses, dados.savings_deposits, mes)
  const [dlg, setDlg] = useState<Dlg | null>(null)
  const fechar = () => setDlg(null)

  // fixos do mês: os já lançados (mesmo de item que mudou depois, RN45) e os que ainda vão entrar
  const lancados = dados.expenses.filter((e) => ehFixo(e) && e.day.startsWith(mes)).sort((a, b) => a.day.localeCompare(b.day))
  const removidos = new Set(dados.fixed_removals.filter((m) => m.mes === mes).map((m) => m.item_id))
  const pendentes = fixosDoMes(bolso, hoje).filter((f) => !lancados.some((e) => e.id === f.id) && !removidos.has(f.item.id))
  const dobros = possiveisDobros(dados.expenses, mes)

  const idsConfig = new Set(bolso.metas.map((m) => m.id))
  const ativas = bolso.metas.filter((m) => m.ativa)
  const encerradas = bolso.metas.filter((m) => !m.ativa)
  // RN299: no máximo 20 metas, contando as encerradas
  const novaMeta = () => (bolso.metas.length >= MAX_METAS ? ctx.avisar(ERRO_LIMITE_METAS, 'erro') : setDlg({ tipo: 'meta', meta: null, aviso: '' }))
  const fora = [...new Set(dados.savings_deposits.map((a) => a.meta_id))].filter((id) => !idsConfig.has(id))
  const categorias = CHAVES.filter((k) => r.planejadoPorChave[k] > 0 || r.realPorChave[k] > 0)
  const mesEstourado = r.planejado > 0 && r.real > r.planejado
  const prevista = sobraPrevista(r)
  const usoMes = r.planejado > 0 ? (r.real / r.planejado) * 100 : r.real > 0 ? Infinity : 0

  return (
    <>
      <div className="grade tres">
      <div className="coluna">
      <h2 className="so-pc">Resumo do mês</h2>
      <section className="card dest">
        <div className="destaque">
          <small>Sobra prevista no fim do mês</small>
          <b className={`num ${prevista < 0 ? 'over' : ''}`}>{reais(prevista)}</b>
          {prevista < 0 && <span className="falta">faltam {reais(-prevista)}</span>}
          <p className="help" style={{ marginTop: 2 }}>se o resto do mês seguir o plano</p>
        </div>
        <p className="row num" style={{ marginTop: 14, fontSize: 15 }}>
          <span className="sp">Gasto até hoje <b>{reais(r.real)}</b> <span className="mut">de {reais(r.planejado)} planejado</span></span>
        </p>
        <Barra pct={usoMes} cor={corDoUso(usoMes)}
          rotulo={`Gasto até hoje: ${reais(r.real)} de ${reais(r.planejado)} planejado${mesEstourado ? ', acima do planejado' : ''}`} />
        {mesEstourado && <p className="over row" style={{ gap: 6, fontSize: 14 }}><Icone nome="alert" />Mês {reais(r.real - r.planejado)} acima do planejado</p>}
        {r.real === 0 && <p className="help">Nenhum gasto lançado neste mês.</p>}
        <details className="detalhes">
          <summary>Ver detalhes</summary>
          <div className="kpis" style={{ marginTop: 0, marginBottom: 4 }}>
            <div><small>Renda</small><b className="num">{reais(r.renda)}</b></div>
            <div><small>Sobra real</small><Sobra cents={r.sobraReal} /></div>
            <div><small>Sobra planejada</small><Sobra cents={r.sobraPlanejada} /></div>
          </div>
          <p className="help">Sobra real é a renda menos o que já saiu. Sobra planejada segue só o plano.</p>
        </details>
      </section>

      {r.metasPedemAMais > 0 && (
        <div className="banner" role="status" style={{ marginTop: 12, marginBottom: 0 }}>
          <Icone nome="alert" /><span>Suas metas pedem {reais(r.metasPedemAMais)} a mais do que sobra por mês.</span>
        </div>
      )}
      {dobros.map((e) => (
        <div key={e.id} className="banner" role="status" style={{ marginTop: 12, marginBottom: 0, flexWrap: 'wrap' }}>
          <Icone nome="alert" /><span className="sp">Possível lançamento em dobro em {e.category} ({reais(e.amount_cents)}).</span>
          <button type="button" className="ghost" onClick={() => setDlg({ tipo: 'fixo', gasto: e, remover: true })}>Remover o automático</button>
        </div>
      ))}

      <GastosDoMes ctx={ctx} aoAbrirFixo={(e) => setDlg({ tipo: 'fixo', gasto: e, remover: false })} />

      </div>
      <div className="coluna">
      <div className="h2lin">
        <h2>Metas</h2>
        <button type="button" className="ghost nova" onClick={novaMeta}><Icone nome="plus" />Nova meta</button>
      </div>
      {ativas.length === 0 && <p className="mut" style={{ fontSize: 14 }}>Nenhuma meta ativa. Toque em Nova meta para criar a primeira.</p>}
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
              <div className="row"><span className="sp">{nome}{soma && <small>{soma}</small>}</span><span className="num">{reais(real)} <span className="mut">de {reais(plan)}</span></span></div>
              <Barra pct={pct} cor={plan === 0 ? 'var(--er)' : corDoUso(pct)}
                rotulo={`${nome}: ${reais(real)} de ${reais(plan)}${acima ? ', acima do planejado' : plan === 0 ? ', fora do plano' : perto ? ', perto do limite' : ''}`} />
              {acima && <p className="aviso over"><Icone nome="alert" />{reais(real - plan)} acima do planejado</p>}
              {perto && <p className="aviso alerta"><Icone nome="alert" />{real === plan ? 'no limite' : 'perto do limite'}</p>}
              {plan === 0 && <p className="aviso over"><Icone nome="alert" />fora do plano</p>}
            </div>
          )
        })}
      </section>

      {(lancados.length > 0 || pendentes.length > 0) && (
        <>
          <h2>Fixos do mês</h2>
          <section className="card" style={{ padding: '4px 16px' }}>
            {lancados.map((e) => (
              <button key={e.id} type="button" className="leg" style={{ width: '100%', textAlign: 'left' }} onClick={() => setDlg({ tipo: 'fixo', gasto: e, remover: false })}
                aria-label={`${e.note ?? itemDoFixo(e.id)}, lançado em ${diaCurto(e.day)}, ${reais(e.amount_cents)}. Ajustar ou remover`}>
                <span className="nm">{e.note ?? itemDoFixo(e.id)}<br /><small className="mut">{diaCurto(e.day)} <span className="selo auto">Automático</span></small></span>
                <b className="num">{reais(e.amount_cents)}</b>
              </button>
            ))}
            {pendentes.map((f) => (
              <div key={f.id} className="leg">
                <span className="nm">{f.item.nome}<br /><small className="mut">entra dia {+f.dia.slice(8)}</small></span>
                <span className="num mut">{reais(f.valor)}</span>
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
              : dlg?.tipo === 'meta' ? (dlg.meta ? 'Editar meta' : 'Nova meta') : ''
      }>
        {dlg?.tipo === 'fixo' && <FormFixo key={`${dlg.gasto.id}:${dlg.remover}`} ctx={ctx} gasto={dlg.gasto} remover={dlg.remover} nomeDoMes={nomeDoMes}
          aoRemover={() => setDlg({ ...dlg, remover: true })} fechar={fechar} />}
        {dlg?.tipo === 'guardar' && <FormAporte key={dlg.meta.id} ctx={ctx} meta={dlg.meta} fechar={fechar} />}
        {dlg?.tipo === 'aportes' && <ListaAportes ctx={ctx} dlg={dlg} mudar={setDlg} fechar={fechar} />}
        {dlg?.tipo === 'meta' && <FormMeta key={dlg.meta ? `${dlg.meta.id}:${dlg.aviso}:${JSON.stringify(dlg.meta)}` : 'nova'} ctx={ctx} meta={dlg.meta} aviso={dlg.aviso}
          trocar={(atual) => setDlg({ tipo: 'meta', meta: atual, aviso: AVISO_META_MUDOU })} fechar={fechar} />}
      </Dialogo>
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
        <b className="sp nm" style={{ fontSize: 17 }}>{meta.nome}</b>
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
