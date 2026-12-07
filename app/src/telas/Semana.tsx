import { Icone } from '../componentes/Icone'
import type { Ctx } from '../dados/contexto'
import { diasAtivos, pesosPorDia, sequenciaDe } from '../dados/derivados'
import { diasEntre, diaCurto, nomeMes, segundaDaSemana, somarDias } from '../dominio/datas'
import { formatarKg, mediaMovel7, type PontoPeso } from '../dominio/peso'
import { ehFolga } from '../dominio/sequencia'
import { nivelDoXp, xpPorArea } from '../dominio/xp'
import { AREAS, AREA_SLUGS } from '../dominio/tipos'

const JANELA = 30

function GraficoPeso({ pontos, hoje }: { pontos: PontoPeso[]; hoje: string }) {
  const ini = somarDias(hoje, -(JANELA - 1))
  const vis = pontos.filter((p) => p.dia >= ini && p.dia <= hoje)
  if (!vis.length) return null
  const medias = mediaMovel7(pontos).filter((p) => p.dia >= ini && p.dia <= hoje)
  const W = 330, H = 150, pad = 16
  const vals = [...vis, ...medias].map((p) => p.kg)
  const mn = Math.min(...vals) - 0.3, mx = Math.max(...vals) + 0.3
  const x = (d: string) => pad + (diasEntre(ini, d) * (W - 2 * pad)) / (JANELA - 1)
  const y = (v: number) => H - 20 - ((v - mn) / (mx - mn)) * (H - 20 - pad)
  // trechos contínuos: dia sem peso vira lacuna, sem interpolar (RN18)
  const trechos = (l: PontoPeso[]) => {
    const r: PontoPeso[][] = []
    for (const p of l) {
      const ult = r[r.length - 1]
      if (ult && diasEntre(ult[ult.length - 1].dia, p.dia) === 1) ult.push(p)
      else r.push([p])
    }
    return r
  }
  const linha = (l: PontoPeso[]) => l.map((p) => `${x(p.dia).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ')
  const resumo = `Peso nos últimos ${JANELA} dias: ${vis.length} registros, último ${formatarKg(vis[vis.length - 1].kg)} quilos`
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={resumo}>
      {[0, 1, 2].map((k) => <line key={k} x1={pad} x2={W - pad} y1={pad + (k * (H - 20 - pad)) / 2} y2={pad + (k * (H - 20 - pad)) / 2} stroke="#2f3441" strokeDasharray="3 4" />)}
      {trechos(medias).map((t, i) => t.length > 1 && <polyline key={i} points={linha(t)} fill="none" stroke="#5eead4" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />)}
      {vis.map((p) => <circle key={p.dia} cx={x(p.dia)} cy={y(p.kg)} r="3.5" fill="#f2f4f8" stroke="#0f1115" strokeWidth="1.5" />)}
      <text x={pad} y={H - 3} fill="#a9b0be" fontSize="11">{diaCurto(ini)}</text>
      <text x={W - pad} y={H - 3} fill="#a9b0be" fontSize="11" textAnchor="end">hoje</text>
    </svg>
  )
}

export function Semana({ ctx }: { ctx: Ctx }) {
  const { dados, hoje } = ctx
  const seg = segundaDaSemana(hoje)
  const dom = somarDias(seg, 6)
  const dias = Array.from({ length: 7 }, (_, i) => somarDias(seg, i))
  const ativos = diasAtivos(dados)
  const folgas = new Set(dados.rest_days.map((r) => r.day))
  const seq = sequenciaDe(dados, hoje)
  const total = xpPorArea(dados.xp_events)
  const daSemana = xpPorArea(dados.xp_events.filter((e) => e.day >= seg && e.day <= dom))
  const xpSemana = Object.values(daSemana).reduce((a, b) => a + b, 0)
  const pesos = pesosPorDia(dados)
  const medias = mediaMovel7(pesos)
  const ultimo = pesos[pesos.length - 1]
  const mediaAtual = medias[medias.length - 1]
  const sem14 = pesos.find((p) => p.dia >= somarDias(hoje, -13))
  const variacao = ultimo && sem14 && sem14.dia !== ultimo.dia ? ultimo.kg - sem14.kg : null
  const rotulos = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D']
  const nomes = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']
  const mesIni = nomeMes(seg), mesFim = nomeMes(dom)
  const periodo = mesIni === mesFim ? `${+seg.slice(8)} a ${+dom.slice(8)} de ${mesIni}` : `${+seg.slice(8)} de ${mesIni} a ${+dom.slice(8)} de ${mesFim}`

  return (
    <>
      <header className="top">
        <div className="sp"><h1>Semana</h1><p className="sub">{periodo}</p></div>
        <span className="pill" style={{ color: 'var(--ac)' }}><Icone nome="bolt" /><span className="num">{xpSemana}</span> XP</span>
      </header>

      <section className="card">
        <div className="row">
          <span style={{ color: '#fdba74' }}><Icone nome="flame" /></span>
          <div className="sp"><b style={{ fontSize: 20 }} className="num">{seq.atual} {seq.atual === 1 ? 'dia seguido' : 'dias seguidos'}</b><div className="sub">Recorde: {seq.recorde} {seq.recorde === 1 ? 'dia' : 'dias'}</div></div>
          <span className="pill" aria-label={`${seq.escudos} escudos guardados`}><Icone nome="shield" /><span className="num">{seq.escudos}/2</span></span>
        </div>
        <div className="week" role="list" aria-label="Dias da semana">
          {dias.map((d, i) => {
            const on = ativos.has(d), hojeAqui = d === hoje, futuro = d > hoje, folga = ehFolga(d, folgas)
            const estado = hojeAqui ? 'hoje' : futuro ? 'ainda não chegou' : on ? 'check-in feito' : folga ? 'folga' : 'sem check-in'
            return (
              <div key={d} className={`wd ${on ? 'on' : ''} ${folga && !on ? 'folga' : ''} ${hojeAqui ? 'today' : ''}`} role="listitem" aria-label={`${nomes[i]}, ${estado}`}>
                {rotulos[i]}<i>{on ? <Icone nome="check" /> : hojeAqui ? '·' : ''}</i>
              </div>
            )
          })}
        </div>
        <p className="help">Círculo tracejado é folga. Folga não quebra a sequência.</p>
      </section>

      <h2>Níveis por área</h2>
      <section className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
        {[...AREA_SLUGS, 'geral' as const].map((k) => {
          const n = nivelDoXp(total[k])
          const nome = k === 'geral' ? 'Geral' : dados.config.areas[k]
          return (
            <div key={k} className="area" style={{ ['--c' as string]: k === 'geral' ? 'var(--ac)' : AREAS[k].cor }}>
              <div className="lv" aria-label={`Nível ${n.nivel}`}><div><small>NV</small>{n.nivel}</div></div>
              <div className="sp">
                <div className="row"><b className="sp">{nome}</b><span className="xp num">+{daSemana[k]} XP</span></div>
                <div className="bar" style={{ margin: '8px 0 4px' }}><i style={{ width: `${(n.xpNoNivel / n.xpParaProximo) * 100}%` }} /></div>
                <small className="mut num">{n.xpNoNivel} de {n.xpParaProximo} XP para o nível {n.nivel + 1}</small>
              </div>
            </div>
          )
        })}
      </section>
      <p className="help">O XP nunca diminui por dia perdido. Geral reúne check-ins e peso.</p>

      <h2>Peso</h2>
      {ultimo ? (
        <section className="card">
          <div className="row">
            <span className="kpi num">{formatarKg(mediaAtual.kg)}<small className="mut" style={{ fontSize: 16, fontWeight: 500 }}> kg</small></span>
            <span className="sp" />
            {variacao !== null && <span className="pill good">{variacao <= 0 ? '▼' : '▲'} {formatarKg(Math.abs(variacao))} kg em 14 dias</span>}
          </div>
          <p className="help" style={{ marginTop: 0 }}>Média de 7 dias (linha). Último: {formatarKg(ultimo.kg)} kg em {diaCurto(ultimo.dia)} (pontos).</p>
          <GraficoPeso pontos={pesos} hoje={hoje} />
        </section>
      ) : <div className="empty"><b>Sem pesos ainda</b>Registre o peso no check-in da manhã e o gráfico aparece aqui.</div>}
    </>
  )
}
