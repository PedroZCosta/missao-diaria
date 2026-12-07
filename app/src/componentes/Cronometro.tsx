import { useEffect, useState } from 'react'
import { segundosDecorridos } from './cronometro-estado'
import { Icone } from './Icone'

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** Cronômetro do check-in (meta de produto: menos de 1:00). */
export function Cronometro() {
  const [seg, setSeg] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setSeg(segundosDecorridos()), 500)
    return () => clearInterval(t)
  }, [])
  return (
    <div className={`timer ${seg < 60 ? 'fast' : 'slow'}`} role="timer" aria-label="Tempo do check-in">
      <Icone nome="clock" /><span>{mmss(seg)}</span>
    </div>
  )
}
