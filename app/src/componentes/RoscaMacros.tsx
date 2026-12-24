import { fatiasRosca, MACROS, NOME_MACRO, numeroBr, percentuaisDeGramas, textoMacros, type Macro } from './rosca-contas'

// Cores das fatias e dos textos vêm do CSS (--mac-prot, --mac-carb, --mac-gord e as versões -t para texto).
const COR: Record<Macro, string> = { prot: 'var(--mac-prot)', carb: 'var(--mac-carb)', gord: 'var(--mac-gord)' }
const COR_TEXTO: Record<Macro, string> = { prot: 'var(--mac-prot-t)', carb: 'var(--mac-carb-t)', gord: 'var(--mac-gord-t)' }

/** Marcador com forma própria (círculo, quadrado, triângulo) para não depender só da cor. */
export function MarcaMacro({ macro, tamanho = 11 }: { macro: Macro; tamanho?: number }) {
  return (
    <svg className="mac-mk" width={tamanho} height={tamanho} viewBox="0 0 10 10" aria-hidden="true">
      {macro === 'prot' && <circle cx="5" cy="5" r="4.6" fill={COR.prot} />}
      {macro === 'carb' && <rect x=".6" y=".6" width="8.8" height="8.8" rx="1.4" fill={COR.carb} />}
      {macro === 'gord' && <path d="M5 .2L9.8 9.4H.2z" fill={COR.gord} />}
    </svg>
  )
}

function arco(c: number, r: number, a0: number, a1: number) {
  const ponto = (a: number) => [c + r * Math.cos((a * Math.PI) / 180), c + r * Math.sin((a * Math.PI) / 180)]
  const [x0, y0] = ponto(a0)
  const [x1, y1] = ponto(a1)
  return `M${x0.toFixed(2)},${y0.toFixed(2)}A${r},${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`
}

/**
 * Rosca de macros: valores em gramas, fatias pelas kcal (4, 4 e 9 kcal por grama) com 2 px entre elas.
 * Com `planoKcal`, o anel inteiro é o plano e o que ainda não foi comido fica no trilho cinza.
 */
export function RoscaMacros(p: {
  prot: number
  carb: number
  gord: number
  tamanho: number
  centro?: { valor: string; rotulo?: string }
  planoKcal?: number
  legenda?: 'lado' | 'abaixo' | 'nenhuma'
  extraLegenda?: (macro: 'prot' | 'carb' | 'gord') => string | undefined
  /** Gramas do plano: a legenda passa a mostrar "183 de 183 g". */
  planoGramas?: Record<Macro, number>
  rotuloLeitor?: string
}) {
  const g = { prot: p.prot, carb: p.carb, gord: p.gord }
  const tam = p.tamanho
  const esp = Math.max(8, Math.round(tam / 8))
  const r = (tam - esp) / 2
  const c = tam / 2
  const folga = ((2 / r) * 180) / Math.PI
  const fatias = fatiasRosca(g, folga, p.planoKcal)
  const pc = percentuaisDeGramas(g)
  const legenda = p.legenda ?? 'lado'
  const f1 = Math.round(tam * 0.19)
  const f2 = Math.max(10, Math.round(tam * 0.11))
  const alt = textoMacros(g, p.rotuloLeitor)

  const svg = (
    <svg className="rosca" width={tam} height={tam} viewBox={`0 0 ${tam} ${tam}`} role="img" aria-label={alt}
      style={{ width: `calc(${tam} * var(--pt))`, height: `calc(${tam} * var(--pt))` }}>
      {fatias.length === 0 && <circle cx={c} cy={c} r={r} fill="none" stroke="var(--mac-trilho)" strokeWidth={esp} />}
      {fatias.map((f, i) => (
        <path key={i} d={arco(c, r, f.inicio, f.fim)} fill="none" stroke={f.macro === 'trilho' ? 'var(--mac-trilho)' : COR[f.macro]} strokeWidth={esp} />
      ))}
      {p.centro && (
        <>
          <text x={c} y={c + (p.centro.rotulo ? -f2 * 0.15 : f1 * 0.35)} textAnchor="middle" fontSize={f1}>{p.centro.valor}</text>
          {p.centro.rotulo && <text className="c2" x={c} y={c + f2 * 1.25} textAnchor="middle" fontSize={f2}>{p.centro.rotulo}</text>}
        </>
      )}
    </svg>
  )
  if (legenda === 'nenhuma') return svg

  return (
    <div className={`macbox ${legenda === 'abaixo' ? 'abaixo' : ''}`}>
      {svg}
      <ul className={`mac-leg ${p.planoGramas ? 'empilhada' : ''}`} aria-hidden="true">
        {MACROS.map((m) => {
          const extra = p.extraLegenda?.(m)
          return (
            <li key={m}>
              <MarcaMacro macro={m} />
              <span className="mac-n" style={{ color: COR_TEXTO[m] }}>{NOME_MACRO[m]}</span>
              <span className="mac-v">
                {p.planoGramas
                  ? <><b>{numeroBr(g[m])}</b> de {numeroBr(p.planoGramas[m])} g</>
                  : <b>{numeroBr(g[m])} g</b>}{' '}
                <span className="mu">· {pc[m]}%{extra ? ` · ${extra}` : ''}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Barra fina empilhada com as mesmas cores, e a linha de gramas embaixo. */
export function BarraMacros(p: { prot: number; carb: number; gord: number; rotuloLeitor?: string }) {
  const g = { prot: p.prot, carb: p.carb, gord: p.gord }
  const k = { prot: Math.max(0, g.prot) * 4, carb: Math.max(0, g.carb) * 4, gord: Math.max(0, g.gord) * 9 }
  const soma = k.prot + k.carb + k.gord || 1
  return (
    <div className="bmac-caixa" role="img" aria-label={textoMacros(g, p.rotuloLeitor)}>
      <div className="bmac" aria-hidden="true">
        {MACROS.map((m) => (k[m] ? <i key={m} style={{ flex: k[m] / soma, background: COR[m] }} /> : null))}
      </div>
      <p className="bmac-t" aria-hidden="true">
        {MACROS.map((m) => (
          <span key={m}><MarcaMacro macro={m} tamanho={10} />{NOME_MACRO[m]} <b>{numeroBr(g[m])} g</b></span>
        ))}
      </p>
    </div>
  )
}
