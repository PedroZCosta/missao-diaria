import { CONFIG } from '../dominio/config'
import {
  addMeioCopo, alternarGarrafa, desfazerMeioCopo, metaAguaBatida, podeAddMeioCopo, podeDesfazer, textoAgua, totalAgua,
  type EstadoAgua,
} from '../dominio/agua'
import { Icone } from './Icone'

// Mesmo componente no Hoje e no check-in da noite (RN29). `compacto` é a versão de uma linha do check-in da noite (M6).
export function Agua({ estado, aoMudar, compacto = false }: { estado: EstadoAgua; aoMudar: (e: EstadoAgua) => void; compacto?: boolean }) {
  const total = totalAgua(estado)
  const ok = metaAguaBatida(estado)
  const pct = Math.min(100, (total / CONFIG.waterGoalMl) * 100)
  const garrafa = (n: 1 | 2) => {
    const marcada = n === 1 ? estado.bottle1 : estado.bottle2
    return (
      <button type="button" className="bot" role="checkbox" aria-checked={marcada} onClick={() => aoMudar(alternarGarrafa(estado, n))}
        aria-label={`Garrafa ${n}, 1,5 litro`}>
        {!compacto && <Icone nome="bottle" />}
        <span className="ck"><Icone nome="check" /></span>
        Garrafa {n}
        {!compacto && <small>{marcada ? '1,5 L bebida' : '1,5 L · toque ao fim'}</small>}
      </button>
    )
  }
  const meioCopo = (
    <button type="button" className="chip" disabled={!podeAddMeioCopo(estado)} onClick={() => aoMudar(addMeioCopo(estado))}>
      <Icone nome="plus" /> Meio copo{compacto ? '' : ` · ${CONFIG.halfCupMl} ml`}
    </button>
  )
  const selo = ok
    ? <span className="xp selo2" style={{ ['--c' as string]: 'var(--agua)' }}><Icone nome="check" />Meta batida</span>
    : <span className="xp" style={{ ['--c' as string]: 'var(--agua)' }}>+{CONFIG.xp.water} XP na meta</span>

  if (compacto) {
    return (
      <section className={`card water compacto ${ok ? 'ok' : ''}`} aria-label="Água do dia">
        <div className="wh">
          <b>Água</b><span className="sp num mut">{textoAgua(total)}</span>{selo}
        </div>
        <div className="seg c2">{garrafa(1)}{garrafa(2)}</div>
        <div className="row" style={{ marginTop: 'var(--sp2)', gap: 'var(--sp2)' }}>
          {meioCopo}
          {podeDesfazer(estado) && <button type="button" className="ghost" aria-label="Desfazer meio copo" onClick={() => aoMudar(desfazerMeioCopo(estado))}>Desfazer</button>}
        </div>
      </section>
    )
  }
  return (
    <section className={`card water ${ok ? 'ok' : ''}`} aria-label="Água do dia">
      <div className="wh">
        <span className="wi"><Icone nome="drop" /></span>
        <div className="sp"><b>Água</b><div className="sub num" style={{ margin: 0 }}>{textoAgua(total)}</div></div>
        {selo}
      </div>
      <div className="bar" role="progressbar" aria-label="Progresso da água" aria-valuemin={0} aria-valuemax={CONFIG.waterGoalMl}
        aria-valuenow={Math.min(total, CONFIG.waterGoalMl)} aria-valuetext={textoAgua(total)}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="seg c2">{garrafa(1)}{garrafa(2)}</div>
      <div className="row" style={{ marginTop: 'var(--sp3)', flexWrap: 'wrap', gap: 'var(--sp2)' }}>
        {meioCopo}
        <button type="button" className="ghost" aria-label="Desfazer meio copo" disabled={!podeDesfazer(estado)} onClick={() => aoMudar(desfazerMeioCopo(estado))}
          style={podeDesfazer(estado) ? undefined : { color: 'var(--mu2)' }}>
          Desfazer
        </button>
        <span className="sp" />
        <small className="mu2 num" style={{ fontSize: 'calc(12 * var(--pt))' }}>{estado.half_cups ? `${estado.half_cups} × meio copo` : 'Sem copos extras'}</small>
      </div>
    </section>
  )
}
