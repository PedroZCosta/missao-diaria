import { useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { ajustarFixo, desfazerAporte, registrarAporte, removerFixo } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { gastosDoMes, xpDoDia } from '../dados/derivados'
import {
  CHAVES, CHAVES_ORCAMENTO, ehFixo, estadoMeta, fixosDoMes, itemDoFixo, possiveisDobros, resumoDoMes, validarAporte,
  type Bolso as BolsoCfg, type MetaPoupanca,
} from '../dominio/bolso'
import { diaCurto, nomeMes, somarDias } from '../dominio/datas'
import { lerReais, reais } from '../dominio/dinheiro'
import type { Expense, SavingsDeposit } from '../dominio/tipos'

const CORES = ['#38bdf8', '#f472b6', '#c084fc', '#fbbf24', '#34d399', '#fb7185', '#94a3b8', '#fb923c', '#a3e635']
const dataLonga = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const paraCampo = (cents: number) => (cents > 0 ? (cents / 100).toFixed(2).replace('.', ',') : '')

export function Bolso({ ctx }: { ctx: Ctx }) {
  const { dados, hoje } = ctx
  return (
    <>
      <header className="top"><div className="sp"><h1>Bolso</h1><p className="sub" style={{ textTransform: 'capitalize' }}>{nomeMes(hoje)}</p></div></header>
      {dados.config.bolso ? <ComOrcamento ctx={ctx} bolso={dados.config.bolso} /> : <SemOrcamento ctx={ctx} />}
      <button type="button" className="cta" style={{ marginTop: 16 }} onClick={() => ctx.irPara('noite')}><Icone nome="plus" /> Lançar gasto no check-in</button>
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
    <>
      <section className="card" style={{ marginBottom: 16 }}>
        <b>Orçamento e metas</b>
        <p className="help">Importe sua configuração em Ajustes para ver orçamento e metas.</p>
        <button type="button" className="btn2" style={{ marginTop: 12 }} onClick={() => ctx.irPara('ajustes')}><Icone nome="gear" />Abrir Ajustes</button>
      </section>
      {atual.total === 0 ? (
        <div className="empty">
          <b>Sem gastos neste mês</b>Lance os gastos no check-in da noite, por categoria.
        </div>
      ) : (
        <>
          <section className="card">
            <span className="mut" style={{ fontSize: 14 }}>Total do mês</span>
            <div className="kpi num">{reais(atual.total)}</div>
            <small className="mut num">Média de {reais(Math.round(atual.total / diaDoMes))} por dia</small>
            <p className="help">{antes.total > 0
              ? `Mês anterior: ${reais(antes.total)} (${dif <= 0 ? `${reais(-dif)} a menos` : `${reais(dif)} a mais`}).`
              : 'Sem gastos no mês anterior para comparar.'}</p>
          </section>
          <h2>Por categoria</h2>
          <section className="card">
            <div className="row" style={{ gap: 16 }}>
              <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label="Gráfico de rosca dos gastos por categoria" style={{ flex: 'none' }}>
                <g transform="rotate(-90 70 70)">{fatias}</g>
                <text x="70" y="68" textAnchor="middle" fill="#f2f4f8" fontWeight="800" fontSize="15">{reais(atual.total)}</text>
                <text x="70" y="86" textAnchor="middle" fill="#a9b0be" fontSize="11">no mês</text>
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
    </>
  )
}

type Dlg =
  | { tipo: 'fixo'; gasto: Expense; remover: boolean }
  | { tipo: 'guardar'; meta: MetaPoupanca }
  | { tipo: 'aportes'; metaId: string; nome: string; desfazer: SavingsDeposit | null }

function Barra({ pct, rotulo, cor }: { pct: number; rotulo: string; cor?: string }) {
  return (
    <div className="bar" role="img" aria-label={rotulo} style={{ margin: '4px 0 6px', ...(cor ? { ['--c' as string]: cor } : {}) }}>
      <i style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  )
}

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
  const pausadas = bolso.metas.filter((m) => !m.ativa)
  const fora = [...new Set(dados.savings_deposits.map((a) => a.meta_id))].filter((id) => !idsConfig.has(id))
  const categorias = CHAVES.filter((k) => r.planejadoPorChave[k] > 0 || r.realPorChave[k] > 0)
  const mesEstourado = r.planejado > 0 && r.real > r.planejado

  return (
    <>
      <section className="card">
        <div className="kpis">
          <div><small>Renda</small><b className="num">{reais(r.renda)}</b></div>
          <div><small>Planejado</small><b className="num">{reais(r.planejado)}</b></div>
          <div><small>Gasto real</small><b className={`num ${mesEstourado ? 'over' : ''}`}>{reais(r.real)}</b></div>
          <div><small>Sobra real</small><Sobra cents={r.sobraReal} /></div>
        </div>
        <Barra pct={r.planejado > 0 ? (r.real / r.planejado) * 100 : r.real > 0 ? 100 : 0} cor={mesEstourado ? 'var(--er)' : undefined}
          rotulo={`Gasto real: ${reais(r.real)} de ${reais(r.planejado)} planejado${mesEstourado ? ', acima do planejado' : ''}`} />
        {mesEstourado && <p className="over row" style={{ gap: 6, fontSize: 14 }}><Icone nome="alert" />Mês {reais(r.real - r.planejado)} acima do planejado</p>}
        <p className="help">Sobra planejada <Sobra cents={r.sobraPlanejada} /></p>
        {r.real === 0 && <p className="help">Nenhum gasto lançado neste mês.</p>}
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

      <h2>Por categoria</h2>
      <section className="card">
        {categorias.length === 0 && <p className="mut">Nenhum item seu no plano e nenhum gasto neste mês.</p>}
        {categorias.map((k) => {
          const plan = r.planejadoPorChave[k]
          const real = r.realPorChave[k]
          const acima = plan > 0 && real > plan
          const nome = CHAVES_ORCAMENTO[k].nome
          return (
            <div key={k} style={{ padding: '6px 0' }}>
              <div className="row"><span className="sp">{nome}</span><span className="num">{reais(real)} <span className="mut">de {reais(plan)}</span></span></div>
              <Barra pct={plan > 0 ? (real / plan) * 100 : 100} cor={acima || plan === 0 ? 'var(--er)' : undefined}
                rotulo={`${nome}: ${reais(real)} de ${reais(plan)}${acima ? ', acima do planejado' : plan === 0 ? ', fora do plano' : ''}`} />
              {acima && <p className="over row" style={{ gap: 6, fontSize: 13 }}><Icone nome="alert" />{reais(real - plan)} acima do planejado</p>}
              {plan === 0 && <p className="over row" style={{ gap: 6, fontSize: 13 }}><Icone nome="alert" />fora do plano</p>}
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
                <span className="nm">{e.note ?? itemDoFixo(e.id)}<br /><small className="mut">{diaCurto(e.day)} <span className="selo">Automático</span></small></span>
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

      {bolso.metas.length + fora.length > 0 && <h2>Metas</h2>}
      {ativas.map((m) => <CartaoMeta key={m.id} ctx={ctx} meta={m} podeGuardar abrir={setDlg} />)}
      {pausadas.length > 0 && <h2>Pausadas</h2>}
      {pausadas.map((m) => <CartaoMeta key={m.id} ctx={ctx} meta={m} podeGuardar={false} abrir={setDlg} />)}
      {fora.length > 0 && <h2>Fora da configuração</h2>}
      {fora.map((id) => {
        const lista = dados.savings_deposits.filter((a) => a.meta_id === id)
        return (
          <section key={id} className="card" style={{ marginBottom: 8 }}>
            <div className="row"><b className="sp">{id}</b><span className="num">{reais(lista.reduce((s, a) => s + a.amount_cents, 0))} em aportes</span></div>
            <p className="help">Esta meta saiu da configuração. Os aportes continuam guardados.</p>
            <button type="button" className="ghost" style={{ paddingLeft: 0 }} onClick={() => setDlg({ tipo: 'aportes', metaId: id, nome: id, desfazer: null })}>Ver aportes</button>
          </section>
        )
      })}

      <section className="card" style={{ marginTop: 24, borderStyle: 'dashed' }}>
        <b>Referência (não sai do seu bolso)</b>
        <div className="row" style={{ marginTop: 8 }}><span className="sp mut">Custo de vida total estimado</span><b className="num">{reais(r.totalEstimado)}</b></div>
        <div className="row" style={{ marginTop: 4 }}><span className="sp mut">Morando sozinho</span><b className="num">{reais(r.morandoSozinho)}</b></div>
        <p className="help">Soma os itens ativos de qualquer pagador; morando sozinho inclui também a moradia que hoje está inativa. Não entra no gasto real nem na sobra.</p>
      </section>

      <Dialogo aberto={dlg !== null} aoFechar={fechar} titulo={
        dlg?.tipo === 'fixo' ? (dlg.remover ? 'Remover este fixo?' : dlg.gasto.note ?? 'Fixo do mês')
          : dlg?.tipo === 'guardar' ? `Guardar em ${dlg.meta.nome}`
            : dlg?.tipo === 'aportes' ? (dlg.desfazer ? 'Desfazer este aporte?' : `Aportes de ${dlg.nome}`) : ''
      }>
        {dlg?.tipo === 'fixo' && <FormFixo key={`${dlg.gasto.id}:${dlg.remover}`} ctx={ctx} gasto={dlg.gasto} remover={dlg.remover} nomeDoMes={nomeDoMes}
          aoRemover={() => setDlg({ ...dlg, remover: true })} fechar={fechar} />}
        {dlg?.tipo === 'guardar' && <FormAporte key={dlg.meta.id} ctx={ctx} meta={dlg.meta} fechar={fechar} />}
        {dlg?.tipo === 'aportes' && <ListaAportes ctx={ctx} dlg={dlg} mudar={setDlg} fechar={fechar} />}
      </Dialogo>
    </>
  )
}

function CartaoMeta({ ctx, meta, podeGuardar, abrir }: { ctx: Ctx; meta: MetaPoupanca; podeGuardar: boolean; abrir: (d: Dlg) => void }) {
  const e = estadoMeta(meta, ctx.dados.savings_deposits, ctx.hoje.slice(0, 7))
  return (
    <section className="card" style={{ marginBottom: 8 }}>
      <div className="row"><b className="sp">{meta.nome}</b><span className="num mut">{Math.floor(e.pct)}%</span></div>
      <Barra pct={e.pct} cor={e.concluida ? 'var(--ok)' : undefined} rotulo={`${meta.nome}: ${reais(e.guardado)} de ${reais(meta.alvo_cents)}${e.concluida ? ', concluída' : ''}`} />
      <p className="num">{reais(e.guardado)} <span className="mut">de {reais(meta.alvo_cents)}</span></p>
      {e.concluida ? (
        <div className="help">
          <p className="row" style={{ gap: 6, color: 'var(--ok)' }}><Icone nome="check" />{e.aporteQueConcluiu ? `Concluída em ${dataLonga(e.aporteQueConcluiu.day)}` : 'Concluída'}</p>
          {e.alem > 0 && <p>{reais(e.alem)} além do alvo</p>}
        </div>
      ) : (
        <p className="help">Falta {reais(e.falta)} · {e.previsao ? `previsão ${e.previsao}` : 'Sem previsão (sem aporte planejado)'}</p>
      )}
      <div className="row" style={{ marginTop: 8, gap: 8 }}>
        {podeGuardar && !e.concluida && <button type="button" className="btn2" style={{ minHeight: 44, flex: 1 }} onClick={() => abrir({ tipo: 'guardar', meta })}><Icone nome="plus" />Guardar</button>}
        {e.aportes.length > 0 && <button type="button" className="ghost" onClick={() => abrir({ tipo: 'aportes', metaId: meta.id, nome: meta.nome, desfazer: null })}>Ver aportes</button>}
      </div>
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
      ctx.avisar(`Aporte guardado${doAporte > 0 ? `. +${doAporte} XP` : ''}${concluiu ? '. Meta concluída! +50 XP' : ''}`)
    } catch {
      setSalvando(false)
      ctx.avisar('Não consegui salvar. Tente de novo.', 'erro')
    }
  }

  return (
    <>
      <label className="field" style={{ marginTop: 12, display: 'block' }}>
        <span className="lb">Valor (R$)</span>
        <input className="fld" inputMode="decimal" placeholder="Ex.: 25,90" value={valor} aria-invalid={erro ? true : undefined}
          onChange={(e) => { setValor(e.target.value); setErro('') }} />
      </label>
      <label className="field" style={{ display: 'block' }}>
        <span className="lb">Data do aporte</span>
        <input className="fld" type="date" value={data} min={somarDias(hoje, -31)} max={hoje} onChange={(e) => { setData(e.target.value); setErro('') }} />
      </label>
      {erro && <p className="err" role="alert">{erro}</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={salvando} onClick={salvar}><Icone nome="check" />Salvar aporte</button>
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
      ctx.avisar('Aporte desfeito. Progresso e XP recalculados.')
    } catch {
      setSalvando(false)
      ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')
    }
  }

  if (alvo) {
    return (
      <>
        <p>Desfazer o aporte de {reais(alvo.amount_cents)} de {diaCurto(alvo.day)}? O XP ganho com ele sai.</p>
        <div className="acoes">
          <button type="button" className="btn2 danger" disabled={salvando} onClick={() => desfazer(alvo)}>Desfazer aporte</button>
          <button type="button" className="btn2" onClick={() => mudar({ ...dlg, desfazer: null })}>Voltar</button>
        </div>
      </>
    )
  }
  return (
    <>
      {lista.length === 0 ? <p className="mut">Nenhum aporte nesta meta.</p> : lista.map((a) => (
        <div key={a.id} className="leg">
          <span className="nm num">{reais(a.amount_cents)}<br /><small className="mut">{dataLonga(a.day)}</small></span>
          <button type="button" className="ghost" aria-label={`Desfazer o aporte de ${reais(a.amount_cents)} de ${diaCurto(a.day)}`} onClick={() => mudar({ ...dlg, desfazer: a })}>Desfazer</button>
        </div>
      ))}
      <div className="acoes"><button type="button" className="btn2" onClick={fechar}>Fechar</button></div>
    </>
  )
}
