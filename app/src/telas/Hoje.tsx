import { useState } from 'react'
import { Agua } from '../componentes/Agua'
import { MicHoje } from '../componentes/Falar'
import { Icone } from '../componentes/Icone'
import { alternarFolga, alternarMeta, salvarAgua } from '../dados/banco'
import { definirMeta } from '../dados/banco-sync'
import { META_SYNC } from '../dados/sync-estado'
import type { Ctx } from '../dados/contexto'
import { aguaDe, metasDoDia, primeiroDiaComDados, sequenciaDe, xpDoDia } from '../dados/derivados'
import { exportarBackup } from '../dados/exportar'
import { backupAtrasado } from '../dominio/backup'
import { blocosDeHoje, fimDe, principaisDeHoje } from '../dominio/agenda'
import { CONFIG } from '../dominio/config'
import { dataLonga, horaLocal, minutosDoDiaLogico } from '../dominio/datas'
import { metaAguaBatida, type EstadoAgua } from '../dominio/agua'
import { ehFolga } from '../dominio/sequencia'
import { checkinPendente } from '../dominio/sugestoes'
import { agendaDoDia, agendaEstaVazia } from '../dominio/personalizacao'
import { AREAS } from '../dominio/tipos'
import { corDaArea, nomeDaArea } from './AgendaFolha'
import { ERRO_LONGO_MS, ICONE_ESTADO, indicadorDe, NOME_ESTADO } from './sync-textos'

const dataCurta = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const minutos = (h: string) => +h.slice(0, 2) * 60 + +h.slice(3, 5)
const cor = (a: string) => (a === 'comunidade' ? 'var(--comunidade)' : AREAS[a as keyof typeof AREAS].cor)

export function Hoje({ ctx }: { ctx: Ctx }) {
  const { dados, hoje, agora, db } = ctx
  const [diaTodo, setDiaTodo] = useState(false)
  const metas = metasDoDia(dados, hoje)
  const xp = xpDoDia(dados, hoje)
  const seq = sequenciaDe(dados, hoje)
  const hora = horaLocal(agora)
  const saudacao = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite'
  const manha = dados.checkins.find((c) => c.id === `${hoje}:morning`)
  const noite = dados.checkins.find((c) => c.id === `${hoje}:night`)
  // no computador o check-in pendente fica no cabeçalho; no celular é a barra fixa do App (M1)
  const pendente = checkinPendente(Boolean(manha), Boolean(noite), hora)
  // hora em que o check-in foi feito (`created_at`): `updated_at` muda ao restaurar um backup ou sincronizar
  const horaDe = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: CONFIG.timezone }) : '')
  const folgaDeclarada = dados.rest_days.some((r) => r.day === hoje)
  const folga = ehFolga(hoje, new Set(dados.rest_days.map((r) => r.day)))
  const nomeArea = dados.config.areas
  const agenda = agendaDoDia(dados.config.agenda, hoje)
  const periodo = dados.config.agenda.periodo
  const agoraMin = minutosDoDiaLogico(agora) + CONFIG.rolloverHour * 60
  const atrasado = backupAtrasado(dados.ultimoExport, primeiroDiaComDados(dados), hoje)
  const [exportando, setExportando] = useState(false)
  // sincronização: só existe para quem ligou (RN153). Sem conta, nada disto aparece.
  const conta = ctx.sync.deps ? dados.sync.conta : null
  const estadoSync = indicadorDe(dados, ctx.sync.online, ctx.sync.ocupado)
  const erroSync = dados.sync.ultima.erro
  const diasDeErro = erroSync && erroSync.tipo !== 'rede' && ctx.sync.online ? Math.floor((agora.getTime() - Date.parse(erroSync.desde)) / 86_400_000) : 0
  const erroLongo = Boolean(erroSync && erroSync.tipo !== 'rede' && ctx.sync.online && agora.getTime() - Date.parse(erroSync.desde) > ERRO_LONGO_MS)
  const faixaSync = conta && dados.sync.faixaOculta !== hoje ? (dados.sync.expirada ? 'sessao' : erroLongo ? 'erro' : null) : null
  async function esconderFaixa() {
    await definirMeta(db, META_SYNC.faixa, hoje)
    await ctx.recarregar()
  }

  // Havendo eventos na aba Agenda, a seção lê só deles; sem nenhum, continua lendo a agenda do arquivo. Nunca mistura as duas (RN207).
  const temEventos = dados.events.length > 0
  // M10: só o bloco atual e os 2 seguintes, salvo se pedir o dia todo
  const ocorrenciasDeHoje = temEventos ? blocosDeHoje(dados.events, hoje, agoraMin, CONFIG.rolloverHour) : []
  // destaque do topo: só os principais da janela do dia lógico, até 3 linhas; sem principal, não existe (RN253)
  const destaque = principaisDeHoje(ocorrenciasDeHoje)
  const blocos = temEventos
    ? ocorrenciasDeHoje.map((o) => ({
      chave: `${o.evento_id}|${o.chave}`, inicio: o.start, titulo: o.title, area: o.area_slug as string,
      fim: o.duration_min > 0 ? fimDe(o.start, o.duration_min).hora : undefined, passou: o.passou, agora: o.agora, principal: o.principal,
    }))
    : (agenda ?? []).map((a) => {
      const ini = minutos(a.inicio)
      const fim = a.fim ? minutos(a.fim) : ini + 30
      const passou = fim <= agoraMin
      return { ...a, area: a.area as string, chave: a.inicio + a.titulo, passou, agora: !passou && ini <= agoraMin, principal: false }
    })
  const primeiro = blocos.findIndex((b) => !b.passou)
  const concluida = blocos.length > 0 && primeiro < 0
  const visiveis = diaTodo ? blocos : concluida ? [] : blocos.slice(primeiro, primeiro + 3)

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
  async function exportar() {
    if (exportando) return
    setExportando(true)
    try {
      await exportarBackup(ctx)
    } catch {
      ctx.avisar('Não consegui exportar. Tente de novo.', 'erro')
    } finally {
      setExportando(false)
    }
  }

  return (
    <>
      <header className="top">
        <div className="sp">
          <h1>{dados.config.nome ? `${saudacao}, ${dados.config.nome}` : saudacao}</h1>
          <p className="sub">{dataLonga(hoje)}</p>
          <div className="xpdia">
            <span><b className="num">{xp}</b> de <span className="num">{CONFIG.dayRingTarget}</span> XP hoje</span>
            <div className="bar fina" aria-hidden="true"><i style={{ width: `${Math.min(100, (xp / CONFIG.dayRingTarget) * 100)}%` }} /></div>
          </div>
        </div>
        {conta && (
          <button type="button" className={`syncico ${estadoSync}`} aria-label={`Sincronização: ${NOME_ESTADO[estadoSync]}`} onClick={() => ctx.irPara('ajustes')}>
            <Icone nome={ICONE_ESTADO[estadoSync]} />
          </button>
        )}
        <span className="pill fire"><Icone nome="flame" /><span className="sr">Sequência:</span><span className="num">{seq.atual}</span> {seq.atual === 1 ? 'dia' : 'dias'}</span>
        {pendente && (
          <button type="button" className="cta so-pc" onClick={() => ctx.irPara(pendente)}>
            <Icone nome={pendente === 'manha' ? 'sun' : 'moon'} />{pendente === 'manha' ? 'Fazer check-in da manhã' : 'Fazer check-in da noite'}
          </button>
        )}
        <MicHoje ctx={ctx} pendente={pendente} className="so-pc" />
      </header>

      {faixaSync && (
        <div className="banner duas" role="status">
          <Icone nome={faixaSync === 'sessao' ? 'nuvem_cadeado' : 'nuvem_alerta'} />
          <span className="sp">{faixaSync === 'sessao'
            ? 'Sessão expirada. Seus registros continuam salvos aqui.'
            : `Faz ${diasDeErro} ${diasDeErro === 1 ? 'dia' : 'dias'} que a sincronização falha.`}</span>
          <button type="button" className="ghost" onClick={() => ctx.irPara('ajustes')}>{faixaSync === 'sessao' ? 'Entrar de novo' : 'Ver'}</button>
          <button type="button" className="ghost" onClick={esconderFaixa}>Agora não</button>
        </div>
      )}

      {atrasado && (
        <div className="banner" role="status">
          <Icone nome="alert" />
          <span className="sp">Faz mais de {CONFIG.backupWarnDays} dias sem backup. {conta ? 'A sincronização não substitui o backup.' : 'Seus dados ficam só neste aparelho.'}</span>
          <button type="button" className="ghost" disabled={exportando} onClick={exportar}>Exportar</button>
        </div>
      )}

      {destaque.linhas.length > 0 && (
        <section className="prin" aria-labelledby="prin-titulo">
          <h2 id="prin-titulo">{destaque.linhas.length + destaque.mais > 1 ? 'Principais de hoje' : 'Principal de hoje'}</h2>
          {destaque.linhas.map((o) => {
            const fim = fimDe(o.start, o.duration_min)
            return (
              <div key={`${o.evento_id}|${o.chave}`} className={`prinl ${o.passou ? 'past' : o.agora ? 'now' : ''}`} style={{ ['--c' as string]: corDaArea(o.area_slug) }}>
                <Icone nome="star" className="estrela" />
                <span className="sp">
                  <b>{o.title}</b>
                  <small>
                    <span className="num">{o.ini < 0 ? 'desde ontem, ' : ''}{o.duration_min === 0 ? o.start : `${o.ini < 0 ? 'até' : `${o.start} a`} ${fim.hora}${fim.diaSeguinte && o.ini >= 0 ? ' de amanhã' : ''}`}</span>
                    <span className="parea"><i className="dot" aria-hidden="true" /><span className="sr">Área: </span>{nomeDaArea(o.area_slug, nomeArea)}</span>
                  </small>
                </span>
                {o.passou ? <span className="st"><Icone nome="check" />Passou</span> : o.agora ? <span className="st">Agora</span> : null}
              </div>
            )
          })}
          {destaque.mais > 0 && <button type="button" className="ghost" onClick={() => ctx.irPara('agenda')}>mais {destaque.mais} na agenda</button>}
        </section>
      )}

      <div className="grade">
      <div className="coluna">
      <h2>Água</h2>
      <Agua estado={aguaDe(dados, hoje)} aoMudar={mudarAgua} />

      <h2>Metas de hoje</h2>
      {metas.length ? metas.map((g) => (
        <button key={g.id} type="button" className="goal" role="checkbox" aria-checked={g.done} onClick={() => marcar(g.id)} style={{ ['--c' as string]: AREAS[g.area_slug].cor }}>
          <span className="box"><Icone nome="check" /></span>
          <span className="gt"><span>{g.title}</span><small>{nomeArea[g.area_slug]}</small></span>
          <span className="xp">+{CONFIG.xp.goalDone} XP</span>
        </button>
      )) : (
        <div className="empty">
          <Icone nome="sun" />
          <b>Sem metas para hoje</b>Faça o check-in da manhã e escolha 3 metas em menos de 1 minuto.<br />
          <button type="button" className="ghost" onClick={() => ctx.irPara('manha')}>Escolher metas</button>
        </div>
      )}

      </div>
      <div className="coluna">
      <div className="h2lin">
        <h2>Agenda de hoje</h2>
        {temEventos && <button type="button" className="ghost" onClick={() => ctx.irPara('agenda')}>Abrir agenda</button>}
      </div>
      {temEventos && blocos.length === 0 ? (
        <div className="empty">
          <Icone nome="calendar" />
          <b>Nada marcado para hoje.</b>
          <button type="button" className="ghost" onClick={() => ctx.irPara('agenda')}>Abrir agenda</button>
        </div>
      ) : temEventos || agenda ? (
        <>
          {concluida && !diaTodo && <p className="mut" style={{ padding: '4px 0' }}>Agenda de hoje concluída.</p>}
          {visiveis.map((a) => (
            <div key={a.chave} className={`ag ${a.passou ? 'past' : a.agora ? 'now' : ''}`} style={{ ['--c' as string]: cor(a.area) }}>
              <b>{a.inicio}</b>
              <span className="sp">{a.principal && <><Icone nome="star" className="estrela" /><span className="sr">Principal: </span></>}{a.titulo}{a.fim && <small className="num">até {a.fim}</small>}</span>
              {a.passou ? <span className="st"><Icone nome="check" />Passou</span> : a.agora ? <span className="st">Agora</span> : null}
            </div>
          ))}
          {visiveis.length < blocos.length || diaTodo ? (
            <button type="button" className="ghost" aria-expanded={diaTodo} onClick={() => setDiaTodo(!diaTodo)}>{diaTodo ? 'Mostrar só os próximos' : 'Ver o dia todo'}</button>
          ) : null}
        </>
      ) : agendaEstaVazia(dados.config.agenda) ? (
        <div className="empty">
          <Icone nome="calendar" />
          <b>Monte sua agenda</b>Crie eventos ou importe um arquivo .ics na aba Agenda.<br />
          <button type="button" className="ghost" onClick={() => ctx.irPara('agenda')}>Abrir agenda</button>
        </div>
      ) : (
        <div className="empty"><Icone nome="week" /><b>Sem agenda hoje</b>{periodo ? `Sua agenda vai de ${dataCurta(periodo.inicio)} a ${dataCurta(periodo.fim)}.` : 'Não há blocos para este dia.'}</div>
      )}

      <h2>Check-ins</h2>
      <div className="short">
        <button type="button" className={`sc ${manha ? 'done' : ''}`} onClick={() => ctx.irPara('manha')}>
          <Icone nome="sun" /><b>Manhã</b><small>Peso, sono, energia e metas</small>
          <span className="tag">{manha ? <><Icone nome="check" />Feito às {horaDe(manha.created_at)}</> : 'Fazer agora'}</span>
        </button>
        <button type="button" className={`sc ${noite ? 'done' : ''}`} onClick={() => ctx.irPara('noite')}>
          <Icone nome="moon" /><b>Noite</b><small>Metas, treino, dieta e gastos</small>
          <span className="tag">{noite ? <><Icone nome="check" />Feito às {horaDe(noite.created_at)}</> : 'Fazer agora'}</span>
        </button>
      </div>
      <button type="button" className="chip" style={{ marginTop: 12 }} aria-pressed={folga} disabled={folga && !folgaDeclarada} onClick={folgar}>
        {folgaDeclarada ? 'Hoje é folga' : folga ? 'Domingo é folga padrão' : 'Declarar folga hoje'}
      </button>
      <p className="help">Folga não quebra nem soma sequência.</p>
      </div>
      </div>
    </>
  )
}
