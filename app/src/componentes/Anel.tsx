export function Anel({ valor, max }: { valor: number; max: number }) {
  const r = 42
  const c = 2 * Math.PI * r
  const p = Math.min(1, valor / max)
  return (
    <div className="anel" role="img" aria-label={`${valor} de ${max} XP hoje`}>
      <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true">
        <circle cx="48" cy="48" r={r} fill="none" stroke="var(--s3)" strokeWidth="9" />
        <circle cx="48" cy="48" r={r} fill="none" stroke="var(--ac)" strokeWidth="9" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - p)} style={{ transition: 'stroke-dashoffset .6s' }} />
      </svg>
      <div className="c"><b className="num">{valor}</b><span>de {max} XP</span></div>
    </div>
  )
}
