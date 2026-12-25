import { useEffect, useRef, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { lerChaveIa, marcarChaveIa } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { salvarAjustes, salvarAlimentoProprio } from '../dados/dieta'
import type { EstadoDieta } from '../dados/dieta-estado'
import { estimarAlimento, type RespostaEstimativa } from '../dados/ia'
import {
  chaveMedida, criarAlimentoEstimado, LIMITES_ESTIMATIVA, medidaDaPorcao, MENSAGEM_RECUSA_ESTIMATIVA, NUTRIENTES_ESTIMADOS,
  type Alimento, type Confianca, type NutrienteEstimado,
} from '../dominio/dieta'
import type { ErroIa } from '../dominio/falar'
import { fmt, lerNumero } from './dieta-dia-contas'

// Saídas da busca de alimento, iguais nas telas da Dieta: "Estimar com IA", "Registrar com calorias que eu sei" e
// "Cadastrar pelo rótulo". E a folha da estimativa: pede, mostra para conferir e salva como alimento próprio.

/** A IA está ligada: há chave e ela não foi recusada. */
export const iaLigada = (ctx: Ctx) => ctx.dados.falar.estado === 'ativa' || ctx.dados.falar.estado === 'nao_testada'

/** Selo discreto, só para o que veio de estimativa da IA. */
export const SeloIa = () => <span className="dt-selo-ia">estimado por IA</span>

/** Porção salva como medida caseira do alimento (ex.: "fatia média", 125 g). */
export interface PorcaoSalva { medida: string; gramas: number }

/** Grava o alimento próprio e, se houver, o peso da porção como medida caseira. Depois recarrega a tabela. */
export async function salvarAlimentoComPorcao(dieta: EstadoDieta, a: Alimento, porcao: PorcaoSalva | null): Promise<void> {
  if (!dieta.db) throw new Error('banco da dieta fechado')
  await salvarAlimentoProprio(dieta.db, a)
  if (porcao) await salvarAjustes(dieta.db, { ...dieta.ajustes, pesosMedida: { ...dieta.ajustes.pesosMedida, [chaveMedida(a.id, porcao.medida)]: porcao.gramas } })
  await dieta.recarregar()
}

/** Fim da lista de resultados: nunca fica sem saída. */
export function SaidasBusca({ termo, vazio, ia, aoEstimar, aoLivre, aoRotulo }: {
  termo: string; vazio: boolean; ia: boolean; aoEstimar: () => void; aoLivre?: () => void; aoRotulo: () => void
}) {
  return (
    <div className="dt-saidas">
      {vazio && <p className="dt-naoachei">Não achei "{termo}" na tabela.</p>}
      <div role="group" aria-label="Não achou o alimento?" className="dt-saidas-l">
        {ia
          ? <button type="button" className="dt-saida" aria-haspopup="dialog" onClick={aoEstimar}><Icone nome="bolt" />Estimar com IA</button>
          : <p className="dt-cap">Para estimar com IA, ligue a IA em Ajustes.</p>}
        {aoLivre && <button type="button" className="dt-saida" onClick={aoLivre}><Icone nome="lapis" />Registrar com calorias que eu sei</button>}
        <button type="button" className="dt-saida" aria-haspopup="dialog" onClick={aoRotulo}><Icone nome="doc" />Cadastrar pelo rótulo</button>
      </div>
    </div>
  )
}

const ERRO_ESTIMATIVA: Record<Exclude<ErroIa, 'cancelado'>, string> = {
  sem_rede: 'Sem internet agora. Registre com as calorias que você sabe ou cadastre pelo rótulo.',
  tempo: 'A IA não respondeu a tempo. Tente de novo ou use uma das outras saídas.',
  chave_recusada: 'A chave da IA foi recusada. Confira em Ajustes. As outras saídas continuam valendo.',
  limite: 'A IA recusou por limite de uso ou falta de crédito. Use uma das outras saídas.',
  indisponivel: 'A IA não respondeu agora. Tente de novo ou use uma das outras saídas.',
}
const CONFIANCA_TXT: Record<Confianca, string> = { alta: 'alta', media: 'média', baixa: 'baixa' }
const CAMPOS: { k: NutrienteEstimado; rot: string; un: string }[] = [
  { k: 'kcal', rot: 'Energia', un: 'kcal' }, { k: 'proteina', rot: 'Proteína', un: 'g' }, { k: 'carboidrato', rot: 'Carboidrato', un: 'g' },
  { k: 'gordura', rot: 'Gordura', un: 'g' }, { k: 'fibra', rot: 'Fibra', un: 'g' }, { k: 'sodio', rot: 'Sódio', un: 'mg' },
]
const txt = (n: number | null) => (n === null ? '' : String(n).replace('.', ','))

type Fase =
  | { f: 'pedir' }
  | { f: 'enviando' }
  | { f: 'erro'; texto: string }
  | { f: 'conferir'; confianca: Confianca }

/**
 * Folha "Estimar com IA". Antes de enviar, diz o que vai (só o texto). Depois mostra os valores por 100 g e pela porção,
 * editáveis, com o selo e o aviso fixo. Confirmar salva como alimento próprio (`aoConfirmar`).
 */
export function FolhaEstimarIa({ ctx, texto: textoInicial, aoFechar, aoConfirmar }: {
  ctx: Ctx; texto: string; aoFechar: () => void; aoConfirmar: (a: Alimento, porcao: PorcaoSalva | null) => Promise<void>
}) {
  const [texto, setTexto] = useState(textoInicial.trim().slice(0, LIMITES_ESTIMATIVA.texto))
  const [fase, setFase] = useState<Fase>({ f: 'pedir' })
  const [nome, setNome] = useState('')
  const [valores, setValores] = useState<Record<NutrienteEstimado, string>>({ kcal: '', proteina: '', carboidrato: '', gordura: '', fibra: '', sodio: '' })
  const [porcaoNome, setPorcaoNome] = useState('')
  const [porcaoG, setPorcaoG] = useState('')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const emCurso = useRef<AbortController | null>(null)
  useEffect(() => () => emCurso.current?.abort(), [])

  async function estimar() {
    if (!texto.trim()) { setErro('Escreva o que comeu.'); return }
    setErro('')
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { setFase({ f: 'erro', texto: ERRO_ESTIMATIVA.sem_rede }); return }
    const controle = new AbortController()
    emCurso.current = controle
    setFase({ f: 'enviando' })
    let r: RespostaEstimativa
    try {
      const chave = await lerChaveIa(ctx.db)
      r = chave ? await estimarAlimento(texto, chave, { sinal: controle.signal }) : { ok: false, erro: 'chave_recusada' }
    } catch {
      r = { ok: false, erro: 'indisponivel' }
    }
    if (emCurso.current !== controle) return
    emCurso.current = null
    if (!r.ok) {
      if ('recusa' in r) { setFase({ f: 'erro', texto: MENSAGEM_RECUSA_ESTIMATIVA[r.recusa] }); return }
      if (r.erro === 'cancelado') { setFase({ f: 'pedir' }); return }
      setFase({ f: 'erro', texto: ERRO_ESTIMATIVA[r.erro] })
      if (r.erro === 'chave_recusada') {
        await marcarChaveIa(ctx.db, 'recusada').catch(() => undefined)
        await ctx.recarregar().catch(() => undefined)
      }
      return
    }
    const e = r.estimativa
    setNome(e.nome)
    setValores(Object.fromEntries(NUTRIENTES_ESTIMADOS.map((k) => [k, txt(e.por100[k])])) as Record<NutrienteEstimado, string>)
    setPorcaoNome(e.porcao?.nome ?? '')
    setPorcaoG(e.porcao ? String(e.porcao.gramas) : '')
    setFase({ f: 'conferir', confianca: e.confianca })
  }

  const lidos = Object.fromEntries(CAMPOS.map(({ k }) => [k, valores[k].trim() === '' ? null : lerNumero(valores[k])])) as Record<NutrienteEstimado, number | null>
  const g = porcaoG.trim() === '' ? null : lerNumero(porcaoG)
  const naPorcao = (k: NutrienteEstimado) => (g && lidos[k] !== null ? (lidos[k]! * g) / 100 : null)

  async function confirmar(ev: React.FormEvent) {
    ev.preventDefault()
    if (!nome.trim()) return setErro('Escreva o nome do alimento.')
    if (lidos.kcal === null || lidos.kcal > LIMITES_ESTIMATIVA.kcalMax) return setErro('Informe a energia por 100 g, até 900 kcal.')
    if (CAMPOS.some(({ k }) => valores[k].trim() !== '' && lidos[k] === null)) return setErro('Use só números nos valores.')
    if (porcaoNome.trim() && (g === null || g <= 0 || g > LIMITES_ESTIMATIVA.gramasPorcaoMax)) return setErro('Informe os gramas da porção, ou apague o nome dela.')
    setErro('')
    setSalvando(true)
    const a = criarAlimentoEstimado({ id: 'proprio-' + crypto.randomUUID(), nome: nome.trim().slice(0, LIMITES_ESTIMATIVA.nome), por100: lidos, textoOriginal: texto, dia: ctx.hoje })
    try {
      await aoConfirmar(a, porcaoNome.trim() && g ? { medida: medidaDaPorcao(porcaoNome), gramas: Math.round(g) } : null)
    } catch {
      setErro('Não consegui salvar. Tente de novo.')
      setSalvando(false)
    }
  }

  return (
    <Dialogo aberto aoFechar={aoFechar} titulo={fase.f === 'conferir' ? 'Confira a estimativa' : 'Estimar com IA'} idTitulo="dlg-dt-ia">
      {fase.f !== 'conferir' ? (
        <>
          <label className="fcampo"><span className="lb">O que comeu</span>
            <input className="fld" value={texto} maxLength={LIMITES_ESTIMATIVA.texto} placeholder="Ex.: 2 fatias de pizza de frango" disabled={fase.f === 'enviando'}
              onChange={(e) => { setTexto(e.target.value); if (fase.f === 'erro') setFase({ f: 'pedir' }) }} data-foco />
          </label>
          <p className="dt-cap dt-privado"><Icone nome="shield" />Só este texto vai para a IA do Google (Gemini). Nada do seu plano, do seu peso ou de você.</p>
          {erro && <p className="dt-erro" role="alert">{erro}</p>}
          {fase.f === 'erro' && <p className="dt-erro" role="alert">{fase.texto}</p>}
          <p className="sr" role="status">{fase.f === 'enviando' ? 'Estimando...' : ''}</p>
          <div className="acoes">
            <button type="button" className="cta" disabled={fase.f === 'enviando'} aria-busy={fase.f === 'enviando'} onClick={() => void estimar()}>
              <Icone nome="bolt" />{fase.f === 'enviando' ? 'Estimando...' : fase.f === 'erro' ? 'Tentar de novo' : 'Estimar'}
            </button>
            <button type="button" className="btn2" onClick={aoFechar}>{fase.f === 'erro' ? 'Usar outra saída' : 'Cancelar'}</button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => void confirmar(e)} noValidate>
          <p className="dt-ia-topo"><SeloIa /><span className="dt-cap">Confiança da IA: {CONFIANCA_TXT[fase.confianca]}</span></p>
          <p className="dt-aviso-ia">Estimativa. Confira com o rótulo quando tiver.</p>
          <label className="fcampo"><span className="lb">Nome</span><input className="fld" value={nome} maxLength={LIMITES_ESTIMATIVA.nome} onChange={(e) => setNome(e.target.value)} /></label>
          <div className="dt-grade2 dt-ia-porcao">
            <label className="fcampo"><span className="lb">Porção</span><input className="fld" value={porcaoNome} maxLength={LIMITES_ESTIMATIVA.porcao} placeholder="Ex.: 1 fatia média" onChange={(e) => setPorcaoNome(e.target.value)} /></label>
            <label className="fcampo"><span className="lb">Gramas da porção</span><input className="fld num" inputMode="decimal" value={porcaoG} onChange={(e) => setPorcaoG(e.target.value)} /></label>
          </div>
          <table className="dt-tab dt-ia-tab">
            <thead><tr><th scope="col">Nutriente</th><th scope="col">100 g</th><th scope="col">{g ? `Porção, ${fmt(g)} g` : 'Porção'}</th></tr></thead>
            <tbody>
              {CAMPOS.map(({ k, rot, un }) => {
                const p = naPorcao(k)
                return (
                  <tr key={k}>
                    <th scope="row"><label htmlFor={`dt-ia-${k}`}>{rot} <span className="mut">{un}</span></label></th>
                    <td><input id={`dt-ia-${k}`} className="fld num dt-ia-fld" inputMode="decimal" value={valores[k]} placeholder="sem dado"
                      onChange={(e) => setValores({ ...valores, [k]: e.target.value })} /></td>
                    <td className="num">{p === null ? 'sem dado' : fmt(p, k !== 'kcal' && k !== 'sodio' && p < 10 ? 1 : 0)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {erro && <p className="dt-erro" role="alert">{erro}</p>}
          <div className="acoes">
            <button type="submit" className="cta" disabled={salvando}><Icone nome="check" />Salvar e usar</button>
            <button type="button" className="btn2" onClick={aoFechar}>Cancelar</button>
          </div>
        </form>
      )}
    </Dialogo>
  )
}
