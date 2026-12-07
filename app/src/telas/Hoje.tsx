import { Agua } from '../componentes/Agua'
import { Anel } from '../componentes/Anel'
import { Icone } from '../componentes/Icone'
import { alternarFolga, alternarMeta, salvarAgua } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { aguaDe, metasDoDia, primeiroDiaComDados, sequenciaDe, xpDoDia } from '../dados/derivados'
import { backupAtrasado } from '../dominio/backup'
import { CONFIG } from '../dominio/config'
import { dataLonga, ehFimDeSemana, horaLocal, minutosDoDiaLogico } from '../dominio/datas'
import { metaAguaBatida, type EstadoAgua } from '../dominio/agua'
import { ehFolga } from '../dominio/sequencia'
import { agendaDoDia, agendaEstaVazia } from '../dominio/personalizacao'
import { AREAS } from '../dominio/tipos'

const dataCurta = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const minutos = (h: string) => +h.slice(0, 2) * 60 + +h.slice(3, 5)
const cor = (a: string) => (a === 'comunidade' ? 'var(--comunidade)' : AREAS[a as keyof typeof AREAS].cor)

export function Hoje({ ctx }: { ctx: Ctx }) {
  const { dados, hoje, agora, db } = ctx
  const metas = metasDoDia(dados, hoje)
  const feitas = metas.filter((g) => g.done).length
  const xp = xpDoDia(dados, hoje)
  const seq = sequenciaDe(dados, hoje)
  const hora = horaLocal(agora)
  const saudacao = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite'
  const manha = dados.checkins.find((c) => c.id === `${hoje}:morning`)
  const noite = dados.checkins.find((c) => c.id === `${hoje}:night`)
  const horaDe = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: CONFIG.timezone }) : '')
  const folgaDeclarada = dados.rest_days.some((r) => r.day === hoje)
  const folga = ehFolga(hoje, new Set(dados.rest_days.map((r) => r.day)))
  const nomeArea = dados.config.areas
  const agenda = agendaDoDia(dados.config.agenda, hoje)
  const periodo = dados.config.agenda.periodo
  const agoraMin = minutosDoDiaLogico(agora) + CONFIG.rolloverHour * 60
  const atrasado = backupAtrasado(dados.ultimoExport, primeiroDiaComDados(dados), hoje)

  async function mudarAgua(novo: EstadoAgua) {
    const jaTinha = dados.water_logs.find((w) => w.day === hoje)?.xp_granted ?? false
    await salvarAgua(db, hoje, novo)
    await ctx.recarregar()
    if (metaAguaBatida(novo) && !jaTinha) ctx.avisar(`Meta de água batida. +${CONFIG.xp.water} XP`)
  }
  async function marcar(id: string) {
    await alternarMeta(db, id)
    await ctx.recarregar()
  }
  async function folgar() {
    await alternarFolga(db, hoje)
    await ctx.recarregar()
    if (!folgaDeclarada) ctx.avisar('Sem problema, dia de folga conta.')
  }

  return (
    <>
      <header className="top">
        <div className="sp">
          <h1>{dados.config.nome ? `${saudacao}, ${dados.config.nome}` : saudacao}</h1>
          <p className="sub">{dataLonga(hoje)} · {ehFimDeSemana(hoje) ? 'fim de semana' : 'dia útil'}</p>
        </div>
        <span className="pill fire" aria-label={`Sequência de ${seq.atual} dias`}><Icone nome="flame" /><span className="num">{seq.atual}</span> {seq.atual === 1 ? 'dia' : 'dias'}</span>
      </header>

      {atrasado && (
        <div className="banner" role="status">
          <Icone nome="alert" />
          <span className="sp">Faz mais de {CONFIG.backupWarnDays} dias sem backup. Seus dados ficam só neste aparelho.</span>
          <button type="button" className="ghost" onClick={() => ctx.irPara('ajustes')}>Exportar</button>
        </div>
      )}

      <section className="card hero" aria-label="XP do dia">
        <Anel valor={xp} max={CONFIG.dayRingTarget} />
        <div className="sp">
          <b style={{ fontSize: 18 }}>{xp >= CONFIG.dayRingTarget ? 'Dia completo' : xp === 0 ? 'Bora começar o dia' : `Faltam ${CONFIG.dayRingTarget - xp} XP`}</b>
          <p className="sub">{metas.length ? `${feitas} de ${metas.length} metas cumpridas` : 'Nenhuma meta definida'}</p>
          <div className="bar" style={{ marginTop: 12 }}><i style={{ width: `${metas.length ? (feitas / metas.length) * 100 : 0}%` }} /></div>
        </div>
      </section>

      <h2>Hidratação</h2>
      <Agua estado={aguaDe(dados, hoje)} aoMudar={mudarAgua} />

      <h2>Metas de hoje</h2>
      {metas.length ? metas.map((g) => (
        <button key={g.id} type="button" className="goal" role="checkbox" aria-checked={g.done} onClick={() => marcar(g.id)} style={{ ['--c' as string]: AREAS[g.area_slug].cor }}>
          <span className="box"><Icone nome="check" /></span>
          <span className="gt">{g.title}<br /><small className="mut" style={{ fontSize: 12 }}>{nomeArea[g.area_slug]}</small></span>
          <span className="xp">+{CONFIG.xp.goalDone} XP</span>
        </button>
      )) : (
        <div className="empty">
          <b>Sem metas para hoje</b>Faça o check-in da manhã e escolha 3 metas em menos de 1 minuto.<br />
          <button type="button" className="ghost" onClick={() => ctx.irPara('manha')}>Escolher metas</button>
        </div>
      )}

      <h2>Agenda de hoje</h2>
      {agenda ? agenda.map((a) => {
        const ini = minutos(a.inicio)
        const fim = a.fim ? minutos(a.fim) : ini + 30
        const passou = fim <= agoraMin
        const agoraAqui = !passou && ini <= agoraMin
        return (
          <div key={a.inicio + a.titulo} className={`ag ${passou ? 'past' : agoraAqui ? 'now' : ''}`} style={{ ['--c' as string]: cor(a.area) }}>
            <b>{a.inicio}</b>
            <span className="sp">{a.titulo}{a.fim && <small className="num">até {a.fim}</small>}</span>
            {passou ? <span className="st"><Icone nome="check" />Passou</span> : agoraAqui ? <span className="st">Agora</span> : null}
          </div>
        )
      }) : agendaEstaVazia(dados.config.agenda) ? (
        <div className="empty">
          <b>Importe sua agenda em Ajustes</b>Carregue um arquivo de configuração para ver seus blocos do dia aqui.<br />
          <button type="button" className="ghost" onClick={() => ctx.irPara('ajustes')}>Abrir Ajustes</button>
        </div>
      ) : (
        <div className="empty"><b>Sem agenda hoje</b>{periodo ? `Sua agenda vai de ${dataCurta(periodo.inicio)} a ${dataCurta(periodo.fim)}.` : 'Não há blocos para este dia.'}</div>
      )}

      <h2>Check-ins</h2>
      <div className="short">
        <button type="button" className={`sc ${manha ? 'done' : hora < 12 ? 'main' : ''}`} onClick={() => ctx.irPara('manha')}>
          <Icone nome="sun" /><b>Manhã</b><small>Peso, sono, energia e metas</small>
          <span className="tag">{manha ? `Feito às ${horaDe(manha.updated_at)}` : 'Fazer agora · ~40 s'}</span>
        </button>
        <button type="button" className={`sc ${noite ? 'done' : hora >= 18 ? 'main' : ''}`} onClick={() => ctx.irPara('noite')}>
          <Icone nome="moon" /><b>Noite</b><small>Metas, treino, dieta e gastos</small>
          <span className="tag">{noite ? `Feito às ${horaDe(noite.updated_at)}` : 'Fazer · ~50 s'}</span>
        </button>
      </div>
      <button type="button" className="chip" style={{ marginTop: 12 }} aria-pressed={folga} disabled={folga && !folgaDeclarada} onClick={folgar}>
        {folga ? <Icone nome="check" /> : null}
        {folgaDeclarada ? 'Hoje é folga (toque para desfazer)' : folga ? 'Domingo é folga padrão' : 'Declarar folga hoje'}
      </button>
      <p className="help">Folga não quebra nem soma sequência.</p>
    </>
  )
}
