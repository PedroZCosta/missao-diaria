import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { aceitarPerguntar, lerChaveIa, marcarChaveIa } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { pesosPorDia } from '../dados/derivados'
import { perguntar, type RespostaConversa } from '../dados/ia'
import {
  ASSUNTOS, LIMITES_CONVERSA, MENSAGEM_ERRO_CONVERSA, NOME_ASSUNTO, SUGESTOES_CONVERSA, textoDoContexto, trocasDoAssunto, type Assunto, type EntradaConversa, type Troca,
} from '../dominio/conversar'
import { diaLogico } from '../dominio/datas'
import { Dialogo } from './Dialogo'
import { assinarRede } from './Falar'
import { Icone } from './Icone'

const ehLargo = () => window.matchMedia('(min-width:1024px)').matches

/**
 * O que os montadores do contexto recebem: só as tabelas de registros, os nomes das áreas e o orçamento, lidos na hora do envio (RN277).
 * A chave, o nome do usuário e a conta de sincronização não passam por aqui.
 */
function entradaDe({ dados }: Ctx): EntradaConversa {
  const agora = new Date()
  return {
    checkins: dados.checkins, goals: dados.goals, water_logs: dados.water_logs, rest_days: dados.rest_days, expenses: dados.expenses,
    savings_deposits: dados.savings_deposits, events: dados.events, pesos: pesosPorDia(dados), areas: dados.config.areas, bolso: dados.config.bolso,
    hoje: diaLogico(agora), agora,
  }
}

/** Texto do aviso "O que vai para a IA" (RN271), o mesmo antes da primeira pergunta e em "O que sai do aparelho" de Ajustes (RN287). */
export function AvisoPerguntar() {
  return (
    <>
      <p>Para responder, o app envia para a IA do Google (Gemini), pela internet, a sua pergunta, as últimas trocas da conversa e um resumo dos seus dados do assunto escolhido:</p>
      <ul style={{ margin: '8px 0', paddingLeft: 18 }}>
        <li>Hoje: os check-ins de hoje e de ontem, as médias de 7 dias (sono, energia, água e peso), as metas do dia, a sequência e a agenda de hoje (título, horário e área);</li>
        <li>Semana: os check-ins dos últimos 14 dias (sono, energia, treino, dieta, água, peso e metas do dia);</li>
        <li>Agenda: seus eventos dos próximos 30 dias (título, dia, horário e área);</li>
        <li>Bolso: o mês atual (renda, orçamento por categoria, gastos por data e categoria, e metas de poupança).</li>
      </ul>
      <p>Não envia: seu nome, as notas dos eventos e dos gastos, os nomes dos itens do orçamento, o XP, os outros meses do Bolso, o backup, a conta de sincronização nem a chave. O que você escrever na pergunta vai como está. Os títulos dos eventos e das metas e os nomes das áreas e das metas de poupança vão como foram escritos.</p>
      <p style={{ marginTop: 8 }}><b>No nível gratuito, o Google pode usar a pergunta, o resumo e a resposta para melhorar os produtos dele,</b> e revisores humanos podem ler esse conteúdo. Se isso incomoda, ative o faturamento no projeto da chave ou não use o Perguntar.</p>
      <p style={{ marginTop: 8 }}>A IA só responde: ela não muda nada no app. A conversa não é guardada e some ao fechar. O uso conta no limite ou na cobrança da sua conta da IA.</p>
    </>
  )
}

interface Item { tipo: 'voce' | 'ia' | 'assunto'; texto: string; cortada?: boolean }

/** Conteúdo da folha. Só existe com a folha aberta: fechar desmonta, e a conversa some com o estado (RN285). */
function Folha({ ctx, inicial, aoFechar }: { ctx: Ctx; inicial: Assunto; aoFechar: () => void }) {
  const id = useId()
  const { estado, perguntarAceito } = ctx.dados.falar
  const semChave = estado === 'sem_chave' || estado === 'recusada'
  const aceito = perguntarAceito !== null
  const online = useSyncExternalStore(assinarRede, () => navigator.onLine)
  const [assunto, setAssunto] = useState<Assunto>(inicial)
  const [itens, setItens] = useState<Item[]>([])
  const [trocas, setTrocas] = useState<Troca[]>([])
  const [texto, setTexto] = useState('')
  const [pendente, setPendente] = useState<string | null>(null)
  const [demorando, setDemorando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [vendo, setVendo] = useState<string | null>(null)
  const [aceitando, setAceitando] = useState(false)
  const campo = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const emCurso = useRef<AbortController | null>(null)

  // fechar a folha abandona a chamada: a resposta atrasada é descartada (RN282)
  useEffect(() => () => {
    emCurso.current?.abort()
    emCurso.current = null
  }, [])
  // o campo cresce com o texto, até 4 linhas
  useEffect(() => {
    const el = campo.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [texto, vendo, aceito])
  // a conversa desce para a mensagem nova
  useEffect(() => {
    log.current?.scrollTo(0, log.current.scrollHeight)
  }, [itens, pendente, demorando, vendo])
  // no computador o cursor vai para o campo, ao abrir e depois de cada resposta; no celular não, para o teclado não esconder as sugestões (RN288)
  useEffect(() => {
    if (aceito && ehLargo()) campo.current?.focus()
  }, [aceito, vendo, itens])

  const tamanho = texto.trim().length
  const longa = tamanho > LIMITES_CONVERSA.pergunta
  const cheia = trocas.length >= LIMITES_CONVERSA.perguntas
  const pensando = pendente !== null
  const livre = online && !pensando && !cheia
  const ultimo = itens[itens.length - 1]
  const mostraSugestoes = !pensando && !cheia && (!ultimo || ultimo.tipo === 'assunto')

  async function enviar(bruto: string) {
    const pergunta = bruto.trim()
    if (!livre || emCurso.current || !pergunta || pergunta.length > LIMITES_CONVERSA.pergunta) return // uma chamada por vez (RN282)
    const controle = new AbortController()
    emCurso.current = controle
    setPendente(pergunta)
    setTexto('')
    setErro(null)
    setDemorando(false)
    const relogio = window.setTimeout(() => setDemorando(true), LIMITES_CONVERSA.demoraMs)
    let r: RespostaConversa
    try {
      const chave = await lerChaveIa(ctx.db)
      // só as trocas do assunto marcado acompanham a pergunta: depois de trocar de assunto, as anteriores ficam na tela e não são reenviadas
      r = chave ? await perguntar(textoDoContexto(assunto, entradaDe(ctx)), pergunta, trocasDoAssunto(trocas, assunto), chave, { sinal: controle.signal }) : { ok: false, erro: 'chave_recusada' }
    } catch {
      r = { ok: false, erro: 'indisponivel' }
    }
    clearTimeout(relogio)
    if (emCurso.current !== controle) return // cancelada ou folha fechada: a resposta é descartada
    emCurso.current = null
    setDemorando(false)
    setPendente(null)
    if (!r.ok) {
      // a pergunta volta para o campo e nada entra na conversa (RN280)
      setTexto(pergunta)
      setErro(MENSAGEM_ERRO_CONVERSA[r.erro])
      if (r.erro === 'chave_recusada') {
        await marcarChaveIa(ctx.db, 'recusada').catch(() => undefined)
        await ctx.recarregar().catch(() => undefined)
      }
      return
    }
    setItens((l) => [...l, { tipo: 'voce', texto: pergunta }, { tipo: 'ia', texto: r.texto, cortada: r.cortada }])
    setTrocas((l) => [...l, { pergunta, resposta: r.texto, assunto }])
  }

  function cancelar() {
    emCurso.current?.abort()
    emCurso.current = null
    setDemorando(false)
    if (pendente) setTexto(pendente)
    setPendente(null)
  }

  function trocar(a: Assunto) {
    if (a === assunto || pensando) return
    setAssunto(a)
    setErro(null)
    // o histórico reenviado zera aqui: `trocasDoAssunto` só deixa ir o que foi perguntado no assunto marcado, e `trocas` segue contando o teto
    // com a conversa em andamento, a troca deixa uma linha; duas trocas seguidas ficam com a última
    if (itens.length) setItens([...(ultimo.tipo === 'assunto' ? itens.slice(0, -1) : itens), { tipo: 'assunto', texto: `Assunto: ${NOME_ASSUNTO[a]}` }])
    if (vendo !== null) setVendo(textoDoContexto(a, entradaDe(ctx)))
  }

  function recomecar() {
    setItens([])
    setTrocas([])
    setTexto('')
    setErro(null)
  }

  async function aceitar() {
    if (aceitando) return
    setAceitando(true)
    try {
      await aceitarPerguntar(ctx.db)
      await ctx.recarregar()
    } catch {
      ctx.avisar('Não consegui guardar o aceite. Tente de novo.', 'erro')
    } finally {
      setAceitando(false)
    }
  }

  const conversa = itens.map((m, i) => (m.tipo === 'assunto'
    ? <p key={i} className="pergdiv">{m.texto}</p>
    : (
      <div key={i} className={`pergmsg ${m.tipo}`}>
        <b>{m.tipo === 'voce' ? 'Você' : 'IA'}</b>
        {/* texto puro: nada da resposta é interpretado como HTML, marcação ou link (RN283) */}
        <p>{m.texto}</p>
        {m.cortada && <small>A resposta foi cortada.</small>}
      </div>
    )))

  return (
    <div className="perg">
      <button type="button" className="ghost pergx" onClick={aoFechar}>Fechar</button>
      <div className="segctl pergass" role="group" aria-label="Assunto">
        {ASSUNTOS.map((a) => (
          <button key={a} type="button" aria-pressed={a === assunto} disabled={pensando || semChave || !aceito} onClick={() => trocar(a)}>{NOME_ASSUNTO[a]}</button>
        ))}
      </div>

      {semChave ? (
        <>
          <div className="perglog" ref={log} role="log" aria-label="Conversa">{conversa}</div>
          <div className="pergoff">
            <p role="status"><Icone nome="alert" />{estado === 'sem_chave' ? 'Perguntar está desligado. Cole a chave em Ajustes.' : MENSAGEM_ERRO_CONVERSA.chave_recusada}</p>
            <button type="button" className="cta" onClick={() => { aoFechar(); ctx.irPara('ajustes') }}>Abrir Ajustes</button>
          </div>
        </>
      ) : !aceito ? (
        <>
          <div className="pergaviso">
            <h4>O que vai para a IA</h4>
            <AvisoPerguntar />
          </div>
          <div className="acoes">
            <button type="button" className="cta" disabled={aceitando} onClick={() => void aceitar()}>Entendi, pode perguntar</button>
            <button type="button" className="btn2" onClick={aoFechar}>Agora não</button>
          </div>
        </>
      ) : vendo !== null ? (
        <div className="pergver">
          <h4>O que vai agora: {NOME_ASSUNTO[assunto]}</h4>
          <p className="fnota">Este é o resumo exato que acompanha a pergunta. Vão também as últimas {LIMITES_CONVERSA.trocas} trocas feitas neste assunto e a instrução fixa do app. Mostrar isto não faz nenhuma chamada.</p>
          <pre tabIndex={0} aria-label={`Resumo enviado no assunto ${NOME_ASSUNTO[assunto]}`}>{vendo}</pre>
          <button type="button" className="btn2" onClick={() => setVendo(null)}>Voltar para a conversa</button>
        </div>
      ) : (
        <>
          <div className="perglog" ref={log} role="log" aria-live="polite" aria-label="Conversa">
            {itens.length === 0 && !pensando && (
              <div className="pergvazio"><span><Icone nome="chat" /></span><b>Pergunte sobre {NOME_ASSUNTO[assunto]}.</b>A IA lê um resumo dos seus registros e responde. Ela não altera nada.</div>
            )}
            {conversa}
            {pendente !== null && <div className="pergmsg voce"><b>Você</b><p>{pendente}</p></div>}
            {mostraSugestoes && (
              <div className="pergsug" role="group" aria-label={`Sugestões de pergunta sobre ${NOME_ASSUNTO[assunto]}`}>
                {SUGESTOES_CONVERSA[assunto].map((s) => (
                  <button key={s} type="button" disabled={!livre} onClick={() => void enviar(s)}><Icone nome="chat" />{s}</button>
                ))}
              </div>
            )}
          </div>
          <div role="status" aria-live="polite">
            {pensando && (
              <p className="fnota pergpensa"><span className="gira" />{demorando ? 'Está demorando.' : 'Pensando...'}
                {demorando && <button type="button" className="ghost" onClick={cancelar}>Cancelar</button>}
              </p>
            )}
          </div>
          {erro && online && (
            <div className="ferr pergerro" role="alert">
              <p className="err">{erro}</p>
              <button type="button" className="ghost" disabled={!livre || !tamanho || longa} onClick={() => void enviar(texto)}>Tente de novo</button>
            </div>
          )}
          {cheia ? (
            <div className="perglim" role="status">
              <p>Esta conversa ficou longa. Feche e abra de novo para continuar.</p>
              <button type="button" className="btn2" onClick={recomecar}>Começar outra conversa</button>
            </div>
          ) : (
            <>
              <div className="pergcampo">
                <label htmlFor={id} className="sr">Sua pergunta</label>
                <textarea id={id} ref={campo} rows={1} value={texto} placeholder="Sua pergunta" disabled={!online} readOnly={pensando}
                  enterKeyHint="send" aria-describedby={`${id}-nota`} aria-invalid={longa ? true : undefined} data-foco={ehLargo() ? '' : undefined}
                  onChange={(e) => { setTexto(e.target.value); setErro(null) }}
                  onKeyDown={(e) => {
                    // Enter envia; Shift e Enter quebram a linha (RN281)
                    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
                    e.preventDefault()
                    void enviar(texto)
                  }} />
                <button type="button" className="fbtn" disabled={!livre || !tamanho || longa} onClick={() => void enviar(texto)}>Enviar</button>
              </div>
              <div id={`${id}-nota`}>
                {!online ? <p className="fnota alerta" role="status"><Icone nome="alert" />Sem internet. Perguntar precisa de conexão.</p>
                  : longa ? <p className="fnota over" role="alert">{tamanho} de {LIMITES_CONVERSA.pergunta}. Encurte a pergunta.</p> : null}
              </div>
            </>
          )}
          <div className="pergpe">
            <p className="fnota">
              <span className="sp">Um resumo dos seus dados deste assunto vai para a IA do Google.</span>
              <button type="button" className="ghost" onClick={() => setVendo(textoDoContexto(assunto, entradaDe(ctx)))}>Ver o que vai</button>
            </p>
            <p className="fnota">Os totais vêm do app. Outras contas são da IA: confira. A conversa some ao fechar.</p>
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Folha "Perguntar" (RN266 a RN288): conversa com a IA sobre os próprios registros. Só leitura: daqui nada grava nas tabelas, e a única
 * gravação é a data do aceite do aviso. `assunto` nulo é a folha fechada.
 */
export function Conversar({ ctx, assunto, aoFechar }: { ctx: Ctx; assunto: Assunto | null; aoFechar: () => void }) {
  return (
    <Dialogo aberto={assunto !== null} aoFechar={aoFechar} titulo="Perguntar">
      {assunto && <Folha ctx={ctx} inicial={assunto} aoFechar={aoFechar} />}
    </Dialogo>
  )
}
