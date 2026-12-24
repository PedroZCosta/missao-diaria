import { useState } from 'react'
import { diasEntre, nomeMes, somarDias } from '../dominio/datas'
import type { AnalisePeso } from '../dominio/dieta'
import { diaMes, diaMesAno, fmt, retaDoRitmo } from './dieta-dia-contas'

/**
 * Peso em SVG: pesagens em pontos claros, a média de 7 dias em linha forte, a reta do ritmo fina, a meta tracejada e a
 * projeção pontilhada até ela. Pesagem suspeita em losango âmbar. Cada ponto recebe foco e mostra o valor embaixo.
 */
export function DietaGraficoPeso({ analise }: { analise: AnalisePeso }) {
  const [dica, setDica] = useState('')
  const P = analise.pontos
  if (P.length < 2) return null
  const W = 340, H = 230, pl = 30, pr = 12, pt = 12, pb = 24
  const ini = P[0].dia
  const fim = P[P.length - 1].dia
  const proj = analise.projecao
  const meta = analise.metaKg
  const ultimoDia = proj ? (diasEntre(fim, proj.dia) > 200 ? somarDias(fim, 200) : somarDias(proj.dia, 4)) : somarDias(fim, 3)
  const span = Math.max(1, diasEntre(ini, ultimoDia))
  const kgs = [...P.map((p) => p.kg), ...analise.tendencia.map((p) => p.kg), ...(meta !== null ? [meta] : [])]
  const yMin = Math.floor(Math.min(...kgs) - 0.4)
  const yMax = Math.ceil(Math.max(...kgs) + 0.2)
  const passo = yMax - yMin > 8 ? 2 : 1
  const X = (d: string) => pl + ((W - pl - pr) * diasEntre(ini, d)) / span
  const Y = (v: number) => pt + (H - pt - pb) * (1 - (v - yMin) / Math.max(1, yMax - yMin))
  const grade: number[] = []
  for (let v = yMin; v <= yMax; v += passo) grade.push(v)
  const marcas: { dia: string; texto: string }[] = [{ dia: ini, texto: diaMes(ini) }]
  for (let d = somarDias(ini, 1); d <= ultimoDia; d = somarDias(d, 1)) {
    if (d.slice(8) === '01' && diasEntre(ini, d) > span * 0.08) marcas.push({ dia: d, texto: nomeMes(d).slice(0, 3) })
  }
  const media = analise.tendencia.map((p, i) => `${i ? 'L' : 'M'}${X(p.dia).toFixed(1)},${Y(p.kg).toFixed(1)}`).join('')
  const reta = analise.ritmoKgSemana !== null ? retaDoRitmo(analise.usados) : null
  const kgFimTend = analise.kgTendencia
  const ultUsado = analise.usados.at(-1)?.dia ?? fim
  const resumo = `Gráfico do peso: ${P.length} pesagens de ${diaMes(ini)} a ${diaMes(fim)}${kgFimTend !== null ? `, peso de tendência ${fmt(kgFimTend, 1)} kg` : ''}${meta !== null ? `, meta ${fmt(meta, 1)} kg` : ''}${proj ? `, projeção para ${diaMes(proj.dia)}` : ''}`

  return (
    <>
      <svg className="dt-graf" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={resumo}>
        {grade.map((v) => (
          <g key={v} aria-hidden="true"><path d={`M${pl},${Y(v)} H${W - pr}`} stroke="var(--line)" /><text x={pl - 6} y={Y(v) + 3} textAnchor="end">{v}</text></g>
        ))}
        {marcas.map((m, i) => <text key={m.dia} x={X(m.dia)} y={H - 6} textAnchor={i ? 'middle' : 'start'} aria-hidden="true">{m.texto}</text>)}
        {meta !== null && (
          <g aria-hidden="true">
            <path d={`M${pl},${Y(meta)} H${W - pr}`} stroke="var(--alerta)" strokeWidth="1" strokeDasharray="6 4" />
            <text className="dt-gt-forte" x={pl + 4} y={Y(meta) + 13}>meta {fmt(meta, 1)} kg</text>
          </g>
        )}
        {reta && <path d={`M${X(analise.usados[0].dia)},${Y(reta(analise.usados[0].dia))} L${X(ultUsado)},${Y(reta(ultUsado))}`} stroke="var(--mu)" strokeWidth="1.2" strokeDasharray="5 3" fill="none" aria-hidden="true" />}
        {P.map((p) => {
          const x = X(p.dia), y = Y(p.kg)
          const texto = `${diaMesAno(p.dia)}: ${fmt(p.kg, 1)} kg${p.suspeito ? ' (suspeita)' : ''}`
          return (
            <g key={p.dia} tabIndex={0} role="img" aria-label={texto} onFocus={() => setDica(texto)} onBlur={() => setDica('')}
              onPointerEnter={() => setDica(texto)} onPointerLeave={() => setDica('')}>
              {p.suspeito ? (
                <>
                  <path d={`M${x},${y - 6} L${x + 6},${y} L${x},${y + 6} L${x - 6},${y} Z`} fill="var(--s1)" stroke="var(--alerta)" strokeWidth="2" />
                  <text className="dt-gt-forte" x={x + 9} y={y + 3}>suspeita</text>
                </>
              ) : <circle cx={x} cy={y} r="3.2" fill="var(--mu2)" opacity=".55" />}
              <circle className="dt-alvo" cx={x} cy={y} r="11" fill="transparent" />
            </g>
          )
        })}
        {analise.tendencia.length > 1 && <path d={media} stroke="var(--ac)" strokeWidth="3" fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" />}
        {proj && meta !== null && kgFimTend !== null && (
          <g aria-hidden="true">
            <path d={`M${X(ultUsado)},${Y(kgFimTend)} L${X(proj.dia)},${Y(meta)}`} stroke="var(--alerta)" strokeWidth="2" strokeDasharray="1.5 4" strokeLinecap="round" fill="none" />
            <circle cx={X(proj.dia)} cy={Y(meta)} r="4" fill="var(--s1)" stroke="var(--alerta)" strokeWidth="2" />
            <text className="dt-gt-forte" x={X(proj.dia)} y={Y(meta) - 9} textAnchor="end">{diaMes(proj.dia)}</text>
          </g>
        )}
      </svg>
      <p className="dt-dica" aria-live="polite">{dica || <span className="mut">Toque num ponto para ver a pesagem.</span>}</p>
      <div className="dt-legenda" aria-hidden="true">
        <span><svg width="10" height="10"><circle cx="5" cy="5" r="3.2" fill="var(--mu2)" opacity=".55" /></svg>pesagem</span>
        <span><svg width="20" height="6"><path d="M1,3H19" stroke="var(--ac)" strokeWidth="3" strokeLinecap="round" /></svg>peso de tendência</span>
        {reta && <span><svg width="20" height="4"><path d="M1,2H19" stroke="var(--mu)" strokeWidth="1.2" strokeDasharray="5 3" /></svg>ritmo</span>}
        {proj && <span><svg width="20" height="4"><path d="M1,2H19" stroke="var(--alerta)" strokeWidth="2" strokeDasharray="1.5 4" strokeLinecap="round" /></svg>projeção até a meta</span>}
      </div>
    </>
  )
}
