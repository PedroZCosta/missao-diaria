import { Icone } from '../componentes/Icone'
import type { Ctx } from '../dados/contexto'
import { gastosDoMes } from '../dados/derivados'
import { nomeMes, somarDias } from '../dominio/datas'
import { reais } from '../dominio/dinheiro'

const CORES = ['#38bdf8', '#f472b6', '#c084fc', '#fbbf24', '#34d399', '#fb7185', '#94a3b8', '#fb923c', '#a3e635']

export function Gastos({ ctx }: { ctx: Ctx }) {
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
      <header className="top"><div className="sp"><h1>Gastos</h1><p className="sub" style={{ textTransform: 'capitalize' }}>{nomeMes(hoje)}</p></div></header>
      {atual.total === 0 ? (
        <div className="empty">
          <b>Sem gastos neste mês</b>Lance os gastos no check-in da noite, por categoria.<br />
          <button type="button" className="ghost" onClick={() => ctx.irPara('noite')}>Abrir check-in da noite</button>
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
          <button type="button" className="cta" style={{ marginTop: 16 }} onClick={() => ctx.irPara('noite')}><Icone nome="plus" /> Lançar gasto no check-in</button>
        </>
      )}
    </>
  )
}
