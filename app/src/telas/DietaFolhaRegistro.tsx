import { useMemo, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import {
  buscarAlimentosParaRegistrar, calcularItens, comidoDaRefeicao, escolhasPadrao, medidasDoAlimento, MOTIVOS_DESVIO, nutrientesDoExtra, totalRefeicao,
  type ContextoDieta, type EscolhasRefeicao, type ItemExtra, type MotivoDesvio, type RefeicaoPlano, type RegistroRefeicao,
  nomeDeExibicao,
} from '../dominio/dieta'
import { fmt, lerNumero, modoSaida, nomeCurto, NOMES_MOTIVO, quantidadeCurta, sufixosRepetidos, textoDiferenca } from './dieta-dia-contas'
import { DietaFolhaOpcoes } from './DietaFolhaOpcoes'

export interface RascunhoRegistro {
  escolhas: EscolhasRefeicao
  desmarcados: number[]
  extras: ItemExtra[]
  motivo: MotivoDesvio | null
}

const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Folha "Troquei" (a refeição já preenchida: desmarcar, trocar a opção, adicionar alimento ou texto livre) e
 * "Saí do plano" (comi no lugar dela ou além dela, o que comeu e o motivo opcional). Registra do jeito que der.
 */
export function DietaFolhaRegistro(p: {
  estado: 'troquei' | 'sai'
  refeicao: RefeicaoPlano
  registro: RegistroRefeicao | undefined
  cd: ContextoDieta
  aoFechar: () => void
  aoSalvar: (r: RascunhoRegistro) => void
  aoApagar: (() => void) | null
}) {
  const { refeicao, cd, estado } = p
  const mesmo = p.registro && p.registro.estado === estado ? p.registro : null
  const escolhasIniciais = p.registro?.escolhas ?? escolhasPadrao()
  const [escolhas, setEscolhas] = useState<EscolhasRefeicao>(escolhasIniciais)
  const itens = calcularItens(refeicao, escolhas, cd)
  const [desmarcados, setDesmarcados] = useState<number[]>(mesmo?.desmarcados ?? [])
  const [modo, setModo] = useState<'lugar' | 'mais'>(mesmo ? modoSaida(mesmo.desmarcados, itens.length) : 'lugar')
  const [extras, setExtras] = useState<ItemExtra[]>(mesmo?.extras ?? [])
  const [motivo, setMotivo] = useState<MotivoDesvio | null>(mesmo?.motivo ?? null)
  const [busca, setBusca] = useState('')
  const [livreNome, setLivreNome] = useState('')
  const [livreKcal, setLivreKcal] = useState('')
  const [livreErro, setLivreErro] = useState('')
  const [livreAberto, setLivreAberto] = useState(false)
  const [erro, setErro] = useState('')
  const [opcoesDe, setOpcoesDe] = useState<number | null>(null)
  const [aberto, setAberto] = useState(true)
  const [qtdTexto, setQtdTexto] = useState<Record<number, string>>({})

  const desm = estado === 'sai' ? (modo === 'lugar' ? itens.map((i) => i.indice) : []) : desmarcados
  const rascunho: RascunhoRegistro = { escolhas, desmarcados: desm, extras, motivo }
  const plano = totalRefeicao(refeicao, escolhas, cd)
  const comido = comidoDaRefeicao(refeicao, { ...rascunho, estado, id: '', dia: '', refeicaoId: refeicao.id, planoId: '', atualizadoEm: '' }, cd)
  const kPlano = plano.valores.kcal
  const kComido = comido?.valores.kcal ?? 0
  const resultados = useMemo(() => (busca.trim().length >= 2 ? buscarAlimentosParaRegistrar(busca, cd.tabela, 6) : []), [busca, cd.tabela])
  const nomes = itens.map((i) => nomeDeExibicao(i.opcao.opcao.nome))
  const sufixos = sufixosRepetidos(nomes)

  const fechar = () => setAberto(false)
  const adicionar = (alimentoId: string) => {
    const a = cd.tabela.get(alimentoId)
    const med = medidasDoAlimento(alimentoId, cd.ajustes)[0]
    setExtras([...extras, med ? { tipo: 'alimento', alimentoId, quantidade: 1, medida: med.medida } : { tipo: 'alimento', alimentoId, quantidade: 100, medida: a?.unidade ?? 'g' }])
    setBusca('')
    setErro('')
  }
  const mudarExtra = (i: number, e: ItemExtra) => setExtras(extras.map((x, j) => (j === i ? e : x)))
  const tirarExtra = (i: number) => { setExtras(extras.filter((_, j) => j !== i)); setQtdTexto({}) }
  const adicionarLivre = () => {
    const k = lerNumero(livreKcal)
    if (!livreNome.trim() || k === null || k <= 0) { setLivreErro('Escreva o que foi e as calorias estimadas.'); return }
    setExtras([...extras, { tipo: 'livre', descricao: livreNome.trim(), kcal: k }])
    setLivreNome(''); setLivreKcal(''); setLivreErro(''); setErro(''); setLivreAberto(false)
  }
  const salvar = () => {
    if (estado === 'troquei' && !desmarcados.length && !extras.length && igual(escolhas, escolhasIniciais)) {
      setErro('Desmarque o que não comeu, troque uma opção ou adicione o que comeu.')
      return
    }
    if (estado === 'sai' && !extras.length) { setErro('Adicione o que comeu, pela busca ou pelo texto livre.'); return }
    p.aoSalvar(rascunho)
    fechar()
  }

  const titulo = `${estado === 'troquei' ? 'Troquei' : 'Saí do plano'} no ${nomeCurto(refeicao.nome)}`
  return (
    <>
      <Dialogo aberto={aberto} aoFechar={p.aoFechar} titulo={titulo} idTitulo="dt-reg-titulo">
        <p className="help" style={{ marginTop: 0 }}>Registre do jeito que der. Isso serve para ver o padrão da semana, não para dar nota.</p>
        {estado === 'troquei' ? (
          <>
            <p className="dt-sec">A refeição como no plano. Desmarque o que não comeu.</p>
            {itens.map((x, i) => {
              const id = `dt-comi-${x.indice}`
              const kcal = x.nutrientes.kcal
              return (
                <div key={x.indice} className="dt-chk">
                  <input id={id} type="checkbox" checked={!desmarcados.includes(x.indice)}
                    onChange={(e) => setDesmarcados(e.target.checked ? desmarcados.filter((d) => d !== x.indice) : [...desmarcados, x.indice])} />
                  <label htmlFor={id}>
                    {nomes[i]}{sufixos[i] && <span className="mut"> ({sufixos[i]})</span>}
                    <small>{quantidadeCurta(x.opcao.opcao, x.gramas, x.opcao.alimento?.unidade)}, {kcal === null ? 'sem dado' : `${fmt(kcal)} kcal`}</small>
                  </label>
                  {(x.item.opcoes.length > 1 || x.item.carboidrato) && (
                    <button type="button" className="ghost" aria-label={`Trocar ${nomes[i]}`} onClick={() => setOpcoesDe(x.indice)}>Trocar</button>
                  )}
                </div>
              )
            })}
          </>
        ) : (
          <div className="segctl dt-seg" role="group" aria-label="Como foi">
            <button type="button" aria-pressed={modo === 'lugar'} onClick={() => setModo('lugar')}>Comi no lugar dela</button>
            <button type="button" aria-pressed={modo === 'mais'} onClick={() => setModo('mais')}>Comi além dela</button>
          </div>
        )}

        <p className="dt-sec">{estado === 'troquei' ? 'Comeu outra coisa no lugar?' : modo === 'mais' ? 'O que comeu a mais?' : 'O que comeu?'}</p>
        {extras.length === 0 && <p className="help" style={{ marginTop: 4 }}>Nada adicionado ainda.</p>}
        {extras.map((e, i) => {
          if (e.tipo === 'livre') {
            return (
              <div key={i} className="dt-extra">
                <div className="dt-extra-l1">
                  <b>{e.descricao}<small>{fmt(e.kcal)} kcal estimadas, sem macros</small></b>
                  <button type="button" className="dt-icobtn" aria-label={`Tirar ${e.descricao}`} onClick={() => tirarExtra(i)}><Icone nome="x" /></button>
                </div>
              </div>
            )
          }
          const a = cd.tabela.get(e.alimentoId)
          const un = a?.unidade ?? 'g'
          const meds = medidasDoAlimento(e.alimentoId, cd.ajustes)
          const k = nutrientesDoExtra(e, cd).kcal
          const gramasDe = (m: string) => (m === un ? 1 : meds.find((x) => x.medida === m)?.gramas ?? 1)
          const trocarMedida = (m: string) => {
            if (m === e.medida) return
            const g = e.quantidade * gramasDe(e.medida)
            const q = Math.max(m === un ? 1 : 0.5, Math.round((g / gramasDe(m)) * 10) / 10)
            mudarExtra(i, { ...e, medida: m, quantidade: q })
            setQtdTexto({ ...qtdTexto, [i]: fmt(q, q % 1 ? 1 : 0) })
          }
          const idq = `dt-exq-${i}`
          return (
            <div key={i} className="dt-extra">
              <div className="dt-extra-l1">
                <b>{a ? nomeDeExibicao(a.nome) : 'Alimento'}</b>
                <span className="num">{k === null ? 'sem dado' : `${fmt(k)} kcal`}</span>
                <button type="button" className="dt-icobtn" aria-label={`Tirar ${a ? nomeDeExibicao(a.nome) : 'alimento'}`} onClick={() => tirarExtra(i)}><Icone nome="x" /></button>
              </div>
              <div className="dt-campo">
                <label htmlFor={idq}>Quantidade</label>
                <div className="dt-medidas">
                  <input id={idq} className="fld num" inputMode="decimal" value={qtdTexto[i] ?? fmt(e.quantidade, e.quantidade % 1 ? 1 : 0)}
                    onChange={(ev) => {
                      setQtdTexto({ ...qtdTexto, [i]: ev.target.value })
                      const n = lerNumero(ev.target.value)
                      if (n !== null && n > 0) mudarExtra(i, { ...e, quantidade: n })
                    }} />
                  <span role="group" aria-label="Medida" className="dt-medidas" style={{ marginTop: 0 }}>
                    <button type="button" className="dt-med" aria-pressed={e.medida === un} onClick={() => trocarMedida(un)}>{un === 'g' ? 'gramas' : 'ml'}</button>
                    {meds.map((m) => (
                      <button key={m.medida} type="button" className="dt-med" aria-pressed={e.medida === m.medida} onClick={() => trocarMedida(m.medida)}>{m.medida}, {fmt(m.gramas)} {un}</button>
                    ))}
                  </span>
                </div>
              </div>
            </div>
          )
        })}

        <div className="dt-campo">
          <label htmlFor="dt-busca">Buscar alimento</label>
          <input id="dt-busca" className="fld" type="search" autoComplete="off" placeholder="Ex.: pizza, pão de queijo" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <div className="dt-res" aria-live="polite">
          {busca.trim().length < 2 ? <p className="dt-cap">Digite ao menos 2 letras.</p>
            : resultados.length === 0 ? <p className="dt-cap">Nada com esse nome. Use o texto livre abaixo.</p>
            : resultados.map((r) => {
              const a = cd.tabela.get(r.alimentoId)
              return (
                <button key={r.alimentoId} type="button" onClick={() => adicionar(r.alimentoId)}>
                  <Icone nome="plus" />
                  <span className="sp"><b>{nomeDeExibicao(r.nome)}</b><small className="num">{a?.por100.kcal == null ? 'sem dado' : `${fmt(a.por100.kcal)} kcal por 100 ${a.unidade}`}</small></span>
                </button>
              )
            })}
        </div>

        <details className="dt-det dt-acima" open={livreAberto} onToggle={(e) => setLivreAberto(e.currentTarget.open)}>
          <summary>Não achou? Escreva e estime as kcal</summary>
          <div className="dt-campo">
            <label htmlFor="dt-livre-n">O que foi</label>
            <input id="dt-livre-n" className="fld" type="text" placeholder="Ex.: prato feito no restaurante" value={livreNome} onChange={(e) => setLivreNome(e.target.value)} />
          </div>
          <div className="dt-campo">
            <label htmlFor="dt-livre-k">Calorias estimadas (kcal)</label>
            <input id="dt-livre-k" className="fld num" inputMode="numeric" value={livreKcal} onChange={(e) => setLivreKcal(e.target.value)} />
          </div>
          {livreErro && <p className="dt-erro" role="alert">{livreErro}</p>}
          <button type="button" className="btn2 dt-acima" onClick={adicionarLivre}><Icone nome="plus" />Adicionar</button>
        </details>

        <p className="dt-sec">Motivo (opcional)</p>
        <div className="chips dt-acima" role="group" aria-label="Motivo">
          {MOTIVOS_DESVIO.map((m) => (
            <button key={m} type="button" className="chip" aria-pressed={motivo === m} onClick={() => setMotivo(motivo === m ? null : m)}>{NOMES_MOTIVO[m]}</button>
          ))}
        </div>

        <div className="dt-registro dt-acima" aria-live="polite">
          <span><b>Plano {fmt(kPlano)} kcal, registrado {fmt(kComido)} kcal.</b> A refeição {textoDiferenca(kComido - kPlano)}.</span>
        </div>
        {erro && <p className="dt-erro" role="alert">{erro}</p>}
        <div className="acoes">
          <button type="button" className="cta" onClick={salvar}>Salvar registro</button>
          {p.aoApagar && <button type="button" className="btn2" onClick={() => { p.aoApagar?.(); fechar() }}>Apagar registro</button>}
        </div>
      </Dialogo>
      {estado === 'troquei' && (
        <DietaFolhaOpcoes aberto={opcoesDe !== null} aoFechar={() => setOpcoesDe(null)} refeicao={refeicao} escolhas={escolhas} indice={opcoesDe} cd={cd}
          aoMudar={setEscolhas} idTitulo="dt-alt-titulo-reg" />
      )}
    </>
  )
}
