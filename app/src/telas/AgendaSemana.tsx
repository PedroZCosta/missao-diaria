import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Icone } from '../componentes/Icone'
import { fimDe, horaDe, MIN_DIA, nomeAcessivel, segmentosDoDia, type Ocorrencia } from '../dominio/agenda'
import { dataLonga, nomeDiaCurto, somarDias } from '../dominio/datas'
import type { AreaSlug } from '../dominio/tipos'
import { corDaArea, nomeDaArea } from './AgendaFolha'

/** Altura de uma hora na grade, em px (RN202): 24 horas dão 1152 px. */
const PX_HORA = 48
const ALTURA = 24 * PX_HORA
const HORAS = Array.from({ length: 24 }, (_, h) => h)

/**
 * Grade semanal por hora, de segunda a domingo (RN202 a RN206). Só desenha: quem calcula as ocorrências da semana e abre as folhas é a aba.
 * `minutosAgora` são os minutos do dia civil de agora, para a linha do agora na coluna de hoje.
 */
export function AgendaSemana({ segunda, lista, hojeCivil, minutosAgora, areas, aoCriar, aoAbrir }: {
  segunda: string
  lista: Ocorrencia[]
  hojeCivil: string
  minutosAgora: number
  areas: Record<AreaSlug, string>
  aoCriar: (dia: string, inicio: string) => void
  aoAbrir: (oc: Ocorrencia) => void
}) {
  const rolagem = useRef<HTMLDivElement>(null)
  const dias = useMemo(() => Array.from({ length: 7 }, (_, i) => somarDias(segunda, i)), [segunda])
  const colunas = useMemo(() => dias.map((d) => segmentosDoDia(lista, d)), [dias, lista])
  const temHoje = dias.includes(hojeCivil)
  // ao abrir a semana: uma hora antes de agora quando ela contém hoje, senão 06:00. Depois disso a rolagem é de quem usa.
  const horaDeAgora = useRef(Math.floor(minutosAgora / 60))
  useEffect(() => {
    horaDeAgora.current = Math.floor(minutosAgora / 60)
  })
  // só na troca de semana: a hora de agora anda sozinha e não deve puxar a rolagem de volta
  useLayoutEffect(() => {
    if (rolagem.current) rolagem.current.scrollTop = (temHoje ? Math.max(horaDeAgora.current - 1, 0) : 6) * PX_HORA
  }, [segunda, temHoje])

  function cliqueNaColuna(e: React.MouseEvent<HTMLDivElement>, dia: string) {
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top
    const min = Math.floor(((y / PX_HORA) * 60) / 30) * 30
    aoCriar(dia, horaDe(Math.min(Math.max(min, 0), MIN_DIA - 30)))
  }

  return (
    <div className="wk">
      <div className="wkrol" ref={rolagem}>
        <div className="wkhd">
          <span />
          {dias.map((d) => (
            <div key={d} className={`hd ${d === hojeCivil ? 'hoje' : ''}`} aria-current={d === hojeCivil ? 'date' : undefined}>
              <small aria-hidden="true">{nomeDiaCurto(d)}</small><b className="num" aria-hidden="true">{+d.slice(8, 10)}</b>
              <span className="sr">{dataLonga(d)}{d === hojeCivil ? ', hoje' : ''}</span>
            </div>
          ))}
        </div>
        <div className="wkgr" style={{ height: ALTURA }}>
          <div className="wkhrs" aria-hidden="true">
            {HORAS.map((h) => <i key={h} className="num" style={{ top: h * PX_HORA }}>{horaDe(h * 60)}</i>)}
          </div>
          {dias.map((d, i) => (
            <div key={d} className={`wkcol ${d === hojeCivil ? 'hoje' : ''}`} onClick={(e) => cliqueNaColuna(e, d)}>
              {colunas[i].map((s) => {
                // altura proporcional à duração, com o mínimo de 20 px; o bloco nunca passa do fim do dia
                const alt = Math.max(((s.fim - s.ini) / 60) * PX_HORA, 20)
                const topo = Math.min((s.ini / 60) * PX_HORA, ALTURA - alt)
                const o = s.oc
                return (
                  <button key={`${o.evento_id}|${o.chave}|${s.ini}`} type="button" className={`ev ${alt < 40 ? 'curto' : ''}`}
                    style={{ top: topo, height: alt, left: `${(s.faixa / s.faixas) * 100}%`, width: `${100 / s.faixas}%`, ['--c' as string]: corDaArea(o.area_slug) }}
                    aria-label={nomeAcessivel(o, nomeDaArea(o.area_slug, areas))} title={o.title}
                    onClick={(e) => { e.stopPropagation(); aoAbrir(o) }}>
                    <span>{o.principal && <Icone nome="star" className="estrela" />}{o.title}</span>
                    {alt >= 40 && <small className="num">{o.start} a {fimDe(o.start, o.duration_min).hora}</small>}
                  </button>
                )
              })}
              {d === hojeCivil && <div className="wkagora" style={{ top: (minutosAgora / 60) * PX_HORA }} aria-hidden="true" />}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
