import { useState } from 'react'
import { Icone } from '../componentes/Icone'
import { Dialogo } from '../componentes/Dialogo'
import type { Ctx } from '../dados/contexto'
import { diasAtivos, pesosPorDia, sequenciaDe } from '../dados/derivados'
import { diasEntre, diaCurto, nomeMes, somarDias } from '../dominio/datas'
import { reais } from '../dominio/dinheiro'
import { horasEMinutos, limitesDaSemana, resumoDaSemana, semanaInicial, type QualSemana } from '../dominio/semana'
import { formatarKg, mediaMovel7, type PontoPeso } from '../dominio/peso'
import { CONFIG } from '../dominio/config'
import { ehFolga } from '../dominio/sequencia'
import { nivelDoXp, xpPorArea } from '../dominio/xp'
import { infoArea } from '../dominio/areas'
import { CartaoFotos } from './Fotos'

const MAX_LINHAS_AREA = 8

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
  const linha = (l: PontoPeso[]) => l.map((p) => `${x(p.dia).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ')
  const kgs = vis.map((p) => p.kg)
  const area = (t: PontoPeso[]) => `${linha(t)} ${x(t[t.length - 1].dia).toFixed(1)},${H - 20} ${x(t[0].dia).toFixed(1)},${H - 20}`
  const ult = vis[vis.length - 1]
  const resumo = `Peso nos últimos ${JANELA} dias: ${vis.length} registros, último ${formatarKg(vis[vis.length - 1].kg)} quilos`
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={resumo}>
      <defs>
        <linearGradient id="peso-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--ac)" stopOpacity="0.22" /><stop offset="1" stopColor="var(--ac)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1, 2].map((k) => <line key={k} x1={pad + 24} x2={W - pad} y1={pad + (k * (H - 20 - pad)) / 2} y2={pad + (k * (H - 20 - pad)) / 2} stroke="var(--line)" />)}
      <text x={pad} y={pad + 4} fill="var(--mu2)" fontSize="11" fontFamily="var(--font-num)">{formatarKg(Math.max(...kgs))}</text>
      <text x={pad} y={H - 20} fill="var(--mu2)" fontSize="11" fontFamily="var(--font-num)">{formatarKg(Math.min(...kgs))}</text>
      {medias.length > 1 && <polygon points={area(medias)} fill="url(#peso-area)" />}
      {/* linha única da média; entre dias sem pesagem o trecho é tracejado, para não parecer dado medido */}
      {medias.slice(1).map((p, i) => (
        <line key={p.dia} x1={x(medias[i].dia)} y1={y(medias[i].kg)} x2={x(p.dia)} y2={y(p.kg)} stroke="var(--ac)" strokeWidth="2.5" strokeLinecap="round"
          strokeDasharray={diasEntre(medias[i].dia, p.dia) > 1 ? '1 6' : undefined} opacity={diasEntre(medias[i].dia, p.dia) > 1 ? 0.7 : 1} />
      ))}
      {vis.map((p) => p !== ult && <circle key={p.dia} cx={x(p.dia)} cy={y(p.kg)} r="3" fill="var(--mu)" />)}
      <circle cx={x(ult.dia)} cy={y(ult.kg)} r="5" fill="var(--tx)" stroke="var(--bg)" strokeWidth="2" />
      <text x={pad + 24} y={H - 3} fill="var(--mu)" fontSize="11">{diaCurto(ini)}</text>
      <text x={W - pad} y={H - 3} fill="var(--mu)" fontSize="11" textAnchor="end">hoje</text>
    </svg>
  )
}

const ROTULOS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D']
const NOMES = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']
const vezes = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

export function Semana({ ctx }: { ctx: Ctx }) {
  const { dados, hoje } = ctx
  const [qual, setQual] = useState<QualSemana>(() => semanaInicial(hoje))
  const { seg, dom } = limitesDaSemana(hoje, qual)
  const dias = Array.from({ length: 7 }, (_, i) => somarDias(seg, i))
  const ativos = diasAtivos(dados)
  const folgas = new Set(dados.rest_days.map((r) => r.day))
  const seq = sequenciaDe(dados, hoje)
  const total = xpPorArea(dados.xp_events)
  const daSemana = xpPorArea(dados.xp_events.filter((e) => e.day >= seg && e.day <= dom))
  const xpSemana = Object.values(daSemana).reduce((a, b) => a + b, 0)
  // RN348: só áreas com XP no total, pela semana e depois pelo total; até 8 linhas e "Ver todas", com "Geral" sempre no fim
  const [verTodas, setVerTodas] = useState(false)
  const [sobreEscudos, setSobreEscudos] = useState(false)
  const comXp = Object.keys(total).filter((k) => k !== 'geral' && total[k] > 0)
    .sort((a, b) => (daSemana[b] ?? 0) - (daSemana[a] ?? 0) || total[b] - total[a] || a.localeCompare(b))
  const linhasArea = verTodas ? comXp : comXp.slice(0, MAX_LINHAS_AREA)
  const pesos = pesosPorDia(dados)
  const medias = mediaMovel7(pesos)
  const ultimo = pesos[pesos.length - 1]
  const mediaAtual = medias[medias.length - 1]
  // variação da média de 7 dias desde a primeira pesagem dos últimos 14 dias (o selo mostra a data real)
  const base14 = medias[pesos.findIndex((p) => p.dia >= somarDias(hoje, -13))]
  const variacao = mediaAtual && base14 && base14.dia !== mediaAtual.dia ? mediaAtual.kg - base14.kg : null
  const r = resumoDaSemana(dados, pesos, seg, hoje)
  const mesIni = nomeMes(seg), mesFim = nomeMes(dom)
  const periodo = mesIni === mesFim ? `${+seg.slice(8)} a ${+dom.slice(8)} de ${mesIni}` : `${+seg.slice(8)} de ${mesIni} a ${+dom.slice(8)} de ${mesFim}`
  const vazio = <span className="vazio">sem registro</span>
  const pesoTexto = r.pesoVariacao === null || r.pesoVariacao === 0
    ? null
    : `${formatarKg(Math.abs(r.pesoVariacao))} kg a ${r.pesoVariacao < 0 ? 'menos' : 'mais'} que a semana anterior`

  return (
    <>
      <header className="top semtop">
        <div className="sp"><h1>Semana</h1><p className="sub">{periodo}</p></div>
        <div className="segctl" role="group" aria-label="Qual semana">
          <button type="button" aria-pressed={qual === 'esta'} onClick={() => setQual('esta')}>Esta semana</button>
          <button type="button" aria-pressed={qual === 'passada'} onClick={() => setQual('passada')}>Semana passada</button>
        </div>
      </header>

      <div className="grade tres">
      <div className="coluna">
      <h2 className="so-pc">{qual === 'esta' ? 'Esta semana' : 'Semana passada'}</h2>
      <section className="card dest" aria-label="Resumo da semana">
        <div className="row" style={{ marginBottom: 12 }}>
          <b className="sp">Resumo</b>
          <span className="xp num" style={{ ['--c' as string]: 'var(--ac)' }}><Icone nome="bolt" />{xpSemana} XP</span>
        </div>
        <div className="week" role="list" aria-label="Dias da semana">
          {dias.map((d, i) => {
            const on = ativos.has(d), hojeAqui = d === hoje, futuro = d > hoje, folga = ehFolga(d, folgas)
            const perdido = !on && !folga && d < hoje
            const estado = futuro ? 'ainda não chegou' : on ? 'check-in feito' : folga ? 'folga' : hojeAqui ? 'hoje, sem check-in ainda' : 'sem check-in'
            return (
              <div key={d} className={`wd ${on ? 'on' : ''} ${folga && !on ? 'folga' : ''} ${perdido ? 'perdido' : ''} ${futuro ? 'fut' : ''} ${hojeAqui ? 'today' : ''}`}
                role="listitem" aria-label={`${NOMES[i]}, ${estado}`}>
                {ROTULOS[i]}<i>{on ? <Icone nome="check" /> : ''}</i>
              </div>
            )
          })}
        </div>
        {/* legenda sempre visível: cada estado tem forma própria, não só cor */}
        <ul className="legsem" aria-hidden="true">
          <li><i className="on"><Icone nome="check" /></i>feito</li>
          <li><i className="perdido" />perdido</li>
          <li><i className="folga" />folga</li>
        </ul>
        {ativos.size === 0 ? (
          <p className="help">Faça o primeiro check-in para ver sua semana aqui.</p>
        ) : (
          <div className="linhas">
            <div className="ln"><span>Check-ins</span><b className="num">{r.checkins} de 7 dias</b></div>
            <div className="ln"><span>Treino</span><b className="num">{r.treino === null ? vazio : vezes(r.treino, 'vez', 'vezes')}</b></div>
            <div className="ln"><span>Dieta no plano</span><b className="num">{r.dietaNoPlano === null ? vazio : vezes(r.dietaNoPlano, 'dia', 'dias')}</b></div>
            <div className="ln"><span>Água {CONFIG.waterGoalMl / 1000} L</span><b className="num">{r.agua3L === null ? vazio : vezes(r.agua3L, 'dia', 'dias')}</b></div>
            <div className="ln"><span>Sono médio</span><b className="num">{r.sonoMedio === null ? vazio : horasEMinutos(r.sonoMedio)}</b></div>
            <div className="ln"><span>Peso</span><b className="num">{r.pesoMedio === null ? vazio : <>{formatarKg(r.pesoMedio)} kg de média{pesoTexto && <small>{pesoTexto}</small>}</>}</b></div>
            <div className="ln"><span>Gastos</span><b className="num">{r.gastos === null ? vazio : reais(r.gastos)}</b></div>
          </div>
        )}
      </section>
      <button type="button" className="row help seqbtn" aria-haspopup="dialog" onClick={() => setSobreEscudos(true)}>
        <span style={{ color: 'var(--fogo)', display: 'inline-flex' }}><Icone nome="flame" /></span>
        <span>Sequência <b className="num">{vezes(seq.atual, 'dia', 'dias')}</b> · recorde <span className="num">{seq.recorde}</span> · <span className="esc">escudos <span className="num">{seq.escudos} de {CONFIG.shieldMax}</span></span></span>
      </button>
      <Dialogo aberto={sobreEscudos} aoFechar={() => setSobreEscudos(false)} titulo="Escudos">
        {/* regra de calcularSequencia (RN11 a RN14), com os números de CONFIG */}
        <p className="row legesc"><Icone nome="shield" /><span>O escudo protege a sua sequência em um dia perdido.</span></p>
        <p className="help">A cada {CONFIG.shieldEvery} dias seguidos com check-in, você ganha um escudo. Dá para guardar até {CONFIG.shieldMax}.</p>
        <p className="help">Se passar um dia sem check-in, um escudo é gasto e a sequência continua. Sem escudo, ela volta a zero. Domingo e folgas não contam como dia perdido, e o dia de hoje só conta quando acabar.</p>
        <p className="help">O recorde e o XP nunca são perdidos.</p>
        <p className="help"><b className="num">Você tem {seq.escudos} de {CONFIG.shieldMax}.</b></p>
        <div className="acoes"><button type="button" className="btn2" onClick={() => setSobreEscudos(false)}>Entendi</button></div>
      </Dialogo>

      </div>
      <div className="coluna">
      <h2>Peso</h2>
      {ultimo ? (
        <section className="card">
          <div className="row">
            <span className="kpi num">{formatarKg(mediaAtual.kg)}<small className="mut" style={{ fontSize: 'calc(16 * var(--pt))', fontWeight: 500, fontFamily: 'var(--font)' }}> kg</small></span>
            <span className="sp" />
            {variacao !== null && base14 && <span className="pill num" style={{ fontSize: 'calc(13 * var(--pt))' }}>{Math.abs(variacao) < 0.05 ? 'Estável' : `${variacao < 0 ? '▼' : '▲'} ${formatarKg(Math.abs(variacao))} kg`} desde {diaCurto(base14.dia)}</span>}
          </div>
          <p className="help" style={{ marginTop: 2 }}>Média de 7 dias (linha). Último: {formatarKg(ultimo.kg)} kg em {diaCurto(ultimo.dia)} (pontos).</p>
          <GraficoPeso pontos={pesos} hoje={hoje} />
        </section>
      ) : <div className="empty"><Icone nome="week" /><b>Sem pesos ainda</b>Registre o peso no check-in da manhã e o gráfico aparece aqui.</div>}
      <h2>Fotos</h2>
      <CartaoFotos ctx={ctx} />

      </div>
      <div className="coluna">
      <h2>Níveis por área</h2>
      <section className="card" style={{ paddingTop: 2, paddingBottom: 2 }}>
        {[...linhasArea, 'geral'].map((k) => {
          const n = nivelDoXp(total[k])
          const info = k === 'geral' ? null : infoArea(dados.config, k)
          const nome = info ? info.nome : 'Geral'
          const daSem = daSemana[k] ?? 0
          return (
            <div key={k} className={`area ${daSem === 0 ? 'zero' : ''}`} style={{ ['--c' as string]: info ? info.cor : 'var(--ac)' }}>
              <div className="lv" aria-hidden="true"><div><small>NV</small>{n.nivel}</div></div>
              <div className="sp">
                <div className="row"><b className="sp">{nome}<span className="sr">, nível {n.nivel}</span></b><span className="xp num">+{daSem} XP</span></div>
                <div className="bar" style={{ margin: '8px 0 4px' }}><i style={{ width: `${(n.xpNoNivel / n.xpParaProximo) * 100}%` }} /></div>
                <small className="mut num">{n.xpNoNivel} de {n.xpParaProximo} XP para o nível {n.nivel + 1}</small>
              </div>
            </div>
          )
        })}
        {comXp.length > MAX_LINHAS_AREA && (
          <button type="button" className="ghost" aria-expanded={verTodas} onClick={() => setVerTodas(!verTodas)}>{verTodas ? 'Ver menos' : `Ver todas (${comXp.length})`}</button>
        )}
      </section>
      <p className="help">O XP nunca diminui por dia perdido. Geral reúne check-ins e peso.</p>
      </div>
      </div>
    </>
  )
}
