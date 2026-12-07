import { useCallback, useEffect, useRef, useState } from 'react'
import { cronometro } from './componentes/cronometro-estado'
import { Icone, type NomeIcone } from './componentes/Icone'
import { abrirBanco, carregarTudo, gerarFixos, type Banco, type Dados } from './dados/banco'
import type { Ctx, Tela } from './dados/contexto'
import { diaLogico } from './dominio/datas'
import { Ajustes } from './telas/Ajustes'
import { Bolso } from './telas/Bolso'
import { CheckinManha } from './telas/CheckinManha'
import { CheckinNoite } from './telas/CheckinNoite'
import { Hoje } from './telas/Hoje'
import { Semana } from './telas/Semana'

const ABAS: { tela: Tela; nome: string; icone: NomeIcone }[] = [
  { tela: 'hoje', nome: 'Hoje', icone: 'home' },
  { tela: 'semana', nome: 'Semana', icone: 'week' },
  { tela: 'gastos', nome: 'Bolso', icone: 'wallet' },
  { tela: 'ajustes', nome: 'Ajustes', icone: 'gear' },
]

const ERRO_FIXOS = 'Não consegui lançar os fixos do mês. Tento de novo na próxima abertura.'

export default function App() {
  const [db, setDb] = useState<Banco | null>(null)
  const [dados, setDados] = useState<Dados | null>(null)
  const [erroBanco, setErroBanco] = useState(false)
  const [tela, setTela] = useState<Tela>('hoje')
  const [agora, setAgora] = useState(() => new Date())
  const [persistente, setPersistente] = useState<boolean | null>(null)
  const [aviso, setAviso] = useState<{ texto: string; tipo: 'ok' | 'erro' } | null>(null)
  const timer = useRef<number>(0)
  const telaRef = useRef<HTMLDivElement>(null)
  const diaDosFixos = useRef('') // último dia lógico em que os fixos do mês foram conferidos
  const hoje = diaLogico(agora)
  const avisar = useCallback((texto: string, tipo: 'ok' | 'erro' = 'ok') => {
    setAviso({ texto, tipo })
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setAviso(null), 4200)
  }, [])

  useEffect(() => {
    abrirBanco().then(async (b) => {
      // fixos do mês antes da primeira leitura, para a tela já abrir com eles (RN42); falha não impede abrir
      const dia = diaLogico(new Date())
      diaDosFixos.current = dia
      const falhou = await gerarFixos(b, dia).then(() => false, () => true)
      setDb(b)
      setDados(await carregarTudo(b))
      if (falhou) avisar(ERRO_FIXOS, 'erro')
    }).catch(() => setErroBanco(true))
    // pede proteção contra limpeza do armazenamento (navigator.storage.persist)
    const s = navigator.storage
    const pedido = s?.persist ? s.persist() : Promise.resolve(false)
    pedido.then(setPersistente, () => setPersistente(false))
    const t = setInterval(() => setAgora(new Date()), 30_000)
    return () => clearInterval(t)
  }, [avisar])

  const recarregar = useCallback(async () => {
    const d = await carregarTudo(db!)
    setDados(d)
    if (navigator.storage?.persisted) navigator.storage.persisted().then(setPersistente)
    return d
  }, [db])
  // a cada troca de dia lógico (app aberto na virada das 4h), confere de novo os fixos
  useEffect(() => {
    if (!db || !diaDosFixos.current || diaDosFixos.current === hoje) return
    diaDosFixos.current = hoje
    gerarFixos(db, hoje).then((n) => (n > 0 ? recarregar() : undefined)).catch(() => avisar(ERRO_FIXOS, 'erro'))
  }, [db, hoje, recarregar, avisar])

  const irPara = useCallback((t: Tela) => {
    if (t === 'manha' || t === 'noite') cronometro.inicio = Date.now()
    setTela(t)
    telaRef.current?.scrollTo(0, 0)
  }, [])

  if (erroBanco) {
    return <div className="phone"><div className="screen"><div className="empty"><b>Não consegui abrir o armazenamento</b>Este navegador bloqueou o IndexedDB. Saia da aba privativa ou libere o armazenamento do site e recarregue.</div></div></div>
  }
  if (!db || !dados) return <div className="phone"><div className="screen" aria-busy="true"><p className="sub" role="status">Carregando seus dados...</p></div></div>

  const ctx: Ctx = { db, dados, hoje, agora, persistente, recarregar, avisar, irPara }
  const checkin = tela === 'manha' || tela === 'noite'
  const corpo = {
    hoje: <Hoje ctx={ctx} />, semana: <Semana ctx={ctx} />, gastos: <Bolso ctx={ctx} />, ajustes: <Ajustes ctx={ctx} />,
    manha: <CheckinManha ctx={ctx} />, noite: <CheckinNoite ctx={ctx} />,
  }[tela]

  return (
    <div className="phone">
      <div className={`toast ${aviso ? 'on' : ''} ${aviso?.tipo === 'erro' ? 'erro' : ''}`} role="status" aria-live="polite">
        {aviso && <><Icone nome={aviso.tipo === 'erro' ? 'alert' : 'check'} /><div>{aviso.texto}</div></>}
      </div>
      <main className="screen" ref={telaRef} key={tela}>{corpo}</main>
      {!checkin && (
        <nav className="nav" aria-label="Navegação principal">
          {ABAS.map((a) => (
            <button key={a.tela} type="button" aria-current={tela === a.tela ? 'page' : undefined} onClick={() => irPara(a.tela)}>
              <Icone nome={a.icone} />{a.nome}
            </button>
          ))}
        </nav>
      )}
    </div>
  )
}
