export function Anel({ valor, max }: { valor: number; max: number }) {
  const r = 47
  const c = 2 * Math.PI * r
  const p = Math.min(1, valor / max)
  return (
    <div className={`anel ${p === 1 ? 'cheio' : ''}`} role="img" aria-label={`${valor} de ${max} XP hoje`}>
      <svg width="112" height="112" viewBox="0 0 112 112" aria-hidden="true">
        <circle cx="56" cy="56" r={r} fill="none" stroke="var(--s3)" strokeWidth="10" />
        <circle cx="56" cy="56" r={r} fill="none" stroke="var(--ac)" strokeWidth="10" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - p)} style={{ transition: 'stroke-dashoffset .6s var(--ease-saida)' }} />
      </svg>
      <div className="c"><b className="num">{valor}</b><span>de {max} XP</span></div>
    </div>
  )
}
