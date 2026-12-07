import { CONFIG } from '../dominio/config'
import {
  addMeioCopo, alternarGarrafa, desfazerMeioCopo, metaAguaBatida, podeAddMeioCopo, podeDesfazer, textoAgua, totalAgua,
  type EstadoAgua,
} from '../dominio/agua'
import { Icone } from './Icone'

// Mesmo componente no painel e no check-in da noite (RN29): total, barra, garrafas e meio copo.
export function Agua({ estado, aoMudar }: { estado: EstadoAgua; aoMudar: (e: EstadoAgua) => void }) {
  const total = totalAgua(estado)
  const ok = metaAguaBatida(estado)
  const pct = Math.min(100, (total / CONFIG.waterGoalMl) * 100)
  const garrafa = (n: 1 | 2) => {
    const marcada = n === 1 ? estado.bottle1 : estado.bottle2
    return (
      <button type="button" className="bot" role="checkbox" aria-checked={marcada} onClick={() => aoMudar(alternarGarrafa(estado, n))}
        aria-label={`Garrafa ${n}, 1,5 litro, ${marcada ? 'marcada' : 'não marcada'}`}>
        <Icone nome="bottle" />
        <span className="ck"><Icone nome="check" /></span>
        Garrafa {n}
        <small>{marcada ? '1,5 L bebida' : '1,5 L · toque ao fim'}</small>
      </button>
    )
  }
  return (
    <section className={`card water ${ok ? 'ok' : ''}`} aria-label="Água do dia">
      <div className="wh">
        <span className="wi"><Icone nome="drop" /></span>
        <div className="sp"><b>Água</b><div className="sub num" style={{ margin: 0 }}>{textoAgua(total)}</div></div>
        <span className="xp" style={{ ['--c' as string]: 'var(--agua)' }}>{ok ? 'Meta batida ✓' : `+${CONFIG.xp.water} XP na meta`}</span>
      </div>
      <div className="bar" role="progressbar" aria-label="Progresso da água" aria-valuemin={0} aria-valuemax={CONFIG.waterGoalMl}
        aria-valuenow={Math.min(total, CONFIG.waterGoalMl)} aria-valuetext={textoAgua(total)} style={{ ['--c' as string]: 'var(--agua)' }}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="seg c2">{garrafa(1)}{garrafa(2)}</div>
      <div className="row" style={{ marginTop: 'var(--sp3)', flexWrap: 'wrap', gap: 'var(--sp2)' }}>
        <button type="button" className="chip" disabled={!podeAddMeioCopo(estado)} onClick={() => aoMudar(addMeioCopo(estado))}>
          <Icone nome="plus" /> Meio copo · {CONFIG.halfCupMl} ml
        </button>
        <button type="button" className="chip" aria-label="Desfazer meio copo" disabled={!podeDesfazer(estado)} onClick={() => aoMudar(desfazerMeioCopo(estado))}>
          Desfazer
        </button>
        <span className="sp" />
        <small className="mut num">{estado.half_cups ? `${estado.half_cups} × meio copo` : 'Sem copos extras'}</small>
      </div>
    </section>
  )
}
