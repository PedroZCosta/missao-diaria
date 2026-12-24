import { useEffect, useMemo, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import type { Ctx } from '../dados/contexto'
import { apagarAlimentoProprio, salvarAjustes, salvarAlimentoProprio } from '../dados/dieta'
import type { EstadoDieta } from '../dados/dieta-estado'
import {
  buscarAlimentos, chaveMedida, CHAVES_NUTRIENTES, criarAlimentoProprio, ehMedidaDireta, gramasPorMedida, medidaPadrao, medidasDoAlimento, NOMES_NUTRIENTES,
  nutrientesDe, opcaoEfetiva, UNIDADES, type Alimento, type ChaveNutriente, type ContextoDieta, type OpcaoEfetiva, type PlanoAlimentar,
  nomeDeExibicao,
} from '../dominio/dieta'
import { FONTE_EM_PALAVRAS, gramasTxt, num, quantidadeCurta } from './dieta-textos'

// Tabela de alimentos: busca, valores por 100 g e por porção do plano, fonte no detalhe, pesos das medidas caseiras
// editáveis e cadastro de um alimento próprio pelo rótulo.

const valorTxt = (v: number | null, k: ChaveNutriente) => (v === null ? 'sem dado' : num(v, k !== 'kcal' && v < 10 ? 1 : 0))

/** Primeira vez que cada alimento aparece no plano (para "No plano: ..."). */
function usoNoPlano(plano: PlanoAlimentar | null, c: ContextoDieta): Map<string, OpcaoEfetiva> {
  const m = new Map<string, OpcaoEfetiva>()
  if (!plano) return m
  for (const r of plano.refeicoes) for (const v of r.variantes) for (const it of v.itens) for (const op of it.opcoes) {
    const e = opcaoEfetiva(op, c)
    if (e.alimentoId && !m.has(e.alimentoId)) m.set(e.alimentoId, e)
  }
  return m
}

export function DietaAlimentos({ ctx, dieta }: { ctx: Ctx; dieta: EstadoDieta }) {
  const [busca, setBusca] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)
  const [novo, setNovo] = useState(false)
  const { garantirTabela } = dieta
  useEffect(() => { garantirTabela().catch(() => {}) }, [garantirTabela])
  const c = dieta.ctx
  const uso = useMemo(() => (c ? usoNoPlano(dieta.plano?.plano ?? null, c) : new Map<string, OpcaoEfetiva>()), [c, dieta.plano])

  if (!c) {
    return dieta.erro
      ? <div className="empty"><Icone nome="alert" /><b>{dieta.erro}</b>Recarregue a página e tente de novo.</div>
      : <div aria-busy="true"><p className="sr" role="status">Carregando a tabela de alimentos...</p><div className="esq" style={{ height: 52 }} /><div className="esq" style={{ height: 260 }} /></div>
  }

  const q = busca.trim()
  const ids = q.length >= 2
    ? buscarAlimentos(q, c.tabela, 30).map((x) => x.alimentoId)
    : [...new Set([...dieta.alimentosProprios.map((a) => a.id), ...uso.keys()])]
  const lista = ids.map((id) => c.tabela.get(id)).filter((a): a is Alimento => !!a)
  if (q.length < 2) lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt'))

  return (
    <div className="dt-largura">
      <h2 className="dt-h dt-h-sec">Tabela de alimentos</h2>
      <p className="mut dt-peq">{num(c.tabela.size)} alimentos, valores por 100 g (ou 100 ml). Toque num alimento para ver tudo e de onde vêm os valores.</p>
      <label className="fcampo"><span className="lb">Buscar alimento</span>
        <input className="fld" type="search" value={busca} placeholder="Ex.: banana, frango, iogurte" autoComplete="off" onChange={(e) => setBusca(e.target.value)} />
      </label>
      <p className="mut dt-peq dt-lista-t" aria-live="polite">{q.length >= 2 ? `${lista.length} encontrados` : 'Os do seu plano e os que você cadastrou. Busque para ver os outros.'}</p>
      {lista.length === 0 ? (
        <div className="empty"><Icone nome="folha" /><b>Nenhum alimento com esse nome</b>Cadastre pelo rótulo, logo abaixo.</div>
      ) : (
        <ul className="dt-alis" aria-label="Alimentos">
          {lista.map((a) => {
            const u = uso.get(a.id)
            const k = u ? nutrientesDe(a, u.gramas).kcal : null
            return (
              <li key={a.id}>
                <button type="button" className="card dt-ali" aria-haspopup="dialog" onClick={() => setAberto(a.id)}>
                  <span className="dt-entre"><b>{nomeDeExibicao(a.nome)}</b><span className="num dt-peq">{a.por100.kcal === null ? 'sem dado' : `${num(a.por100.kcal)} kcal`} <span className="mut">por 100 {a.unidade}</span></span></span>
                  <small className="mut">{u ? `No plano: ${quantidadeCurta(u.opcao, u.gramas)}${k !== null ? `, ${num(k)} kcal` : ''}` : a.fonte === 'rótulo' ? 'Cadastrado por você' : 'Fora do plano, para registrar quando sair dele'}</small>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <button type="button" className="btn2 dt-mt" aria-haspopup="dialog" onClick={() => setNovo(true)}><Icone nome="plus" />Cadastrar um alimento pelo rótulo</button>

      {aberto && c.tabela.get(aberto) && (
        <FolhaAlimento a={c.tabela.get(aberto)!} uso={uso.get(aberto) ?? null} c={c} plano={dieta.plano?.plano ?? null} aoFechar={() => setAberto(null)}
          aoPeso={async (medida, g) => {
            if (!dieta.db) return
            try {
              await salvarAjustes(dieta.db, { ...dieta.ajustes, pesosMedida: { ...dieta.ajustes.pesosMedida, [chaveMedida(aberto, medida)]: g } })
              await dieta.recarregar()
              ctx.avisar(`Peso de 1 ${medida} salvo.`)
            } catch { ctx.avisar('Não consegui salvar o peso. Tente de novo.', 'erro') }
          }}
          aoApagar={async () => {
            if (!dieta.db) return
            try {
              await apagarAlimentoProprio(dieta.db, aberto)
              setAberto(null)
              await dieta.recarregar()
              ctx.avisar('Alimento apagado.')
            } catch { ctx.avisar('Não consegui apagar. Tente de novo.', 'erro') }
          }} />
      )}
      {novo && (
        <FolhaNovo aoFechar={() => setNovo(false)} aoSalvar={async (a) => {
          if (!dieta.db) return
          try {
            await salvarAlimentoProprio(dieta.db, a)
            setNovo(false)
            await dieta.recarregar()
            setBusca('')
            ctx.avisar(`${nomeDeExibicao(a.nome)} cadastrado.`)
          } catch { ctx.avisar('Não consegui cadastrar. Tente de novo.', 'erro') }
        }} />
      )}
    </div>
  )
}

/** Medidas caseiras do alimento: as conhecidas e as que o plano usa. */
function medidasDe(id: string, c: ContextoDieta, plano: PlanoAlimentar | null): string[] {
  const s = new Set(medidasDoAlimento(id, c.ajustes).map((m) => m.medida))
  if (plano) for (const r of plano.refeicoes) for (const v of r.variantes) for (const it of v.itens) for (const op of it.opcoes) {
    if (!ehMedidaDireta(op.medida) && op.gramasNaMedida === null && opcaoEfetiva(op, c).alimentoId === id) s.add(op.medida)
  }
  return [...s]
}

function FolhaAlimento({ a, uso, c, plano, aoFechar, aoPeso, aoApagar }: {
  a: Alimento; uso: OpcaoEfetiva | null; c: ContextoDieta; plano: PlanoAlimentar | null; aoFechar: () => void; aoPeso: (medida: string, g: number) => Promise<void>; aoApagar: () => Promise<void>
}) {
  const g = uso?.gramas ?? null
  const porcao = g !== null ? nutrientesDe(a, g) : null
  const medidas = medidasDe(a.id, c, plano)
  return (
    <Dialogo aberto aoFechar={aoFechar} titulo={nomeDeExibicao(a.nome)} idTitulo="dlg-dt-ali">
      <p className="dt-peq">Valores de: {FONTE_EM_PALAVRAS[a.fonte]}{a.nota ? `, ${a.nota}` : ''}.</p>
      <p className="mut dt-peq">{a.referencia}</p>
      <table className="dt-tab">
        <thead><tr><th scope="col">Nutriente</th><th scope="col">100 {a.unidade}</th>{porcao && <th scope="col">No plano, {gramasTxt(g!)} {a.unidade}</th>}</tr></thead>
        <tbody>
          {CHAVES_NUTRIENTES.map((k) => (
            <tr key={k}><th scope="row">{NOMES_NUTRIENTES[k]} <span className="mut">{UNIDADES[k]}</span></th><td className="num">{valorTxt(a.por100[k], k)}</td>{porcao && <td className="num">{valorTxt(porcao[k], k)}</td>}</tr>
          ))}
        </tbody>
      </table>
      {medidas.length > 0 && (
        <>
          <p className="dt-rot">Medidas caseiras</p>
          {medidas.map((m) => <CampoMedida key={m} id={a.id} medida={m} c={c} aoSalvar={(gr) => aoPeso(m, gr)} />)}
        </>
      )}
      <div className="acoes">
        {a.fonte === 'rótulo' && <button type="button" className="btn2 danger" onClick={() => void aoApagar()}>Apagar este alimento</button>}
        <button type="button" className="btn2" onClick={aoFechar}>Fechar</button>
      </div>
    </Dialogo>
  )
}

function CampoMedida({ id, medida, c, aoSalvar }: { id: string; medida: string; c: ContextoDieta; aoSalvar: (g: number) => Promise<void> }) {
  const atual = gramasPorMedida(id, medida, c.ajustes)
  const [texto, setTexto] = useState(atual.gramas === null ? '' : String(atual.gramas).replace('.', ','))
  const g = Number(texto.replace(',', '.'))
  const valido = texto.trim() !== '' && Number.isFinite(g) && g > 0 && g < 5000
  const origem = atual.origem === 'usuário' ? 'mudado por você' : medidaPadrao(id, medida) ? 'peso comum' : 'sem peso conhecido'
  return (
    <div className="dt-medida">
      <label className="fcampo"><span className="lb">Peso de 1 {medida} (g), {origem}</span>
        <input className="fld" type="text" inputMode="decimal" value={texto} aria-invalid={texto !== '' && !valido} onChange={(e) => setTexto(e.target.value)} />
      </label>
      <button type="button" className="btn2 dt-mini" disabled={!valido || g === atual.gramas} onClick={() => void aoSalvar(g)}>Salvar</button>
    </div>
  )
}

const CAMPOS_ROTULO: { k: ChaveNutriente; rot: string }[] = [
  { k: 'kcal', rot: 'Energia (kcal)' }, { k: 'proteina', rot: 'Proteína (g)' }, { k: 'carboidrato', rot: 'Carboidrato (g)' },
  { k: 'gordura', rot: 'Gordura (g)' }, { k: 'fibra', rot: 'Fibra (g)' }, { k: 'sodio', rot: 'Sódio (mg)' },
]

function FolhaNovo({ aoFechar, aoSalvar }: { aoFechar: () => void; aoSalvar: (a: Alimento) => Promise<void> }) {
  const [nome, setNome] = useState('')
  const [unidade, setUnidade] = useState<'g' | 'ml'>('g')
  const [valores, setValores] = useState<Partial<Record<ChaveNutriente, string>>>({})
  const [erro, setErro] = useState('')
  const lerNum = (s: string | undefined) => (s === undefined || s.trim() === '' ? null : Number(s.replace(',', '.')))
  function salvar(e: React.FormEvent) {
    e.preventDefault()
    if (!nome.trim()) return setErro('Escreva o nome do alimento.')
    const kcal = lerNum(valores.kcal)
    if (kcal === null || !Number.isFinite(kcal) || kcal < 0) return setErro('Informe a energia por 100 ' + unidade + ', como está no rótulo.')
    const por100: Partial<Record<ChaveNutriente, number>> = {}
    for (const { k } of CAMPOS_ROTULO) {
      const v = lerNum(valores[k])
      if (v !== null) {
        if (!Number.isFinite(v) || v < 0) return setErro('Use só números nos valores.')
        por100[k] = v
      }
    }
    void aoSalvar(criarAlimentoProprio({ id: 'proprio-' + crypto.randomUUID(), nome, unidade, por100 }))
  }
  return (
    <Dialogo aberto aoFechar={aoFechar} titulo="Cadastrar pelo rótulo" idTitulo="dlg-dt-novo">
      <form onSubmit={salvar} noValidate>
        <p className="mut dt-peq">Copie os valores da tabela nutricional da embalagem, convertidos para 100 {unidade}. O que deixar em branco fica "sem dado".</p>
        <label className="fcampo"><span className="lb">Nome</span><input className="fld" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} data-foco /></label>
        <div className="fcampo"><span className="lb" id="dt-novo-un">Valores por</span>
          <div className="segctl" role="group" aria-labelledby="dt-novo-un">
            <button type="button" aria-pressed={unidade === 'g'} onClick={() => setUnidade('g')}>100 g</button>
            <button type="button" aria-pressed={unidade === 'ml'} onClick={() => setUnidade('ml')}>100 ml</button>
          </div>
        </div>
        <div className="dt-grade2">
          {CAMPOS_ROTULO.map(({ k, rot }) => (
            <label key={k} className="fcampo"><span className="lb">{rot}</span>
              <input className="fld" type="text" inputMode="decimal" value={valores[k] ?? ''} onChange={(e) => setValores({ ...valores, [k]: e.target.value })} />
            </label>
          ))}
        </div>
        {erro && <p className="err" role="alert">{erro}</p>}
        <div className="acoes">
          <button type="submit" className="cta"><Icone nome="check" />Cadastrar</button>
          <button type="button" className="btn2" onClick={aoFechar}>Cancelar</button>
        </div>
      </form>
    </Dialogo>
  )
}
