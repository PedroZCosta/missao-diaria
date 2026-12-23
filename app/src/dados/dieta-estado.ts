import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ajustesVazios, carregarTabela, gerarDuvidas,
  type AjustesDieta, type Alimento, type ContextoDieta, type Duvida, type PlanoSalvo, type RegistroRefeicao, type TabelaAlimentos,
} from '../dominio/dieta'
import { bancoDieta, lerAjustes, listarAlimentosProprios, listarPlanos, type BancoDieta } from './dieta'

// Estado da Dieta visto pelas telas: lê o banco próprio da dieta e deixa tudo pronto para as contas do domínio.
// A tabela de alimentos (TACO) é um arquivo à parte e só carrega quando há plano ou quando uma tela pede (importar, tabela).

export interface EstadoDieta {
  /** Verdadeiro na primeira leitura do banco; as recargas seguintes não voltam a mostrar "carregando". */
  carregando: boolean
  /** Mensagem em palavras comuns quando o banco da dieta não abriu ou a tabela não carregou; null quando está tudo bem. */
  erro: string | null
  /** Conexão com o banco da dieta, para as gravações (salvarRegistro, salvarAjustes...). Null enquanto abre ou se falhou. */
  db: BancoDieta | null
  /** Plano em uso, ou null antes da primeira importação (aí a tela mostra o convite para importar). */
  plano: PlanoSalvo | null
  /** Todos os planos guardados: o em uso primeiro, depois os anteriores do mais novo para o mais antigo. */
  planos: PlanoSalvo[]
  /** Respostas da conferência, pesos de medidas, meta de peso e gasto pela fórmula. */
  ajustes: AjustesDieta
  /** Todos os registros de refeição (uso pessoal, a lista é pequena); filtre por dia com `r.dia`. */
  registros: RegistroRefeicao[]
  /** Alimentos cadastrados pelo rótulo. */
  alimentosProprios: Alimento[]
  /** Tabela de alimentos completa (TACO, complementos e próprios); null enquanto não carregou. */
  tabela: TabelaAlimentos | null
  /** Contexto das contas (`calcularItens`, `resumirDia`...); null enquanto a tabela não carregou. */
  ctx: ContextoDieta | null
  /** Dúvidas da conferência do plano em uso, já com as respostas dos ajustes; vazio sem plano ou sem tabela. */
  duvidas: Duvida[]
  /** Pede a tabela agora (importar sem plano, tela da tabela). Devolve a tabela pronta; lança se não carregar. */
  garantirTabela: () => Promise<TabelaAlimentos>
  /** Lê tudo de novo do banco. Chame depois de qualquer gravação. */
  recarregar: () => Promise<void>
}

interface Lido {
  db: BancoDieta
  planos: PlanoSalvo[]
  ajustes: AjustesDieta
  registros: RegistroRefeicao[]
  alimentosProprios: Alimento[]
}

async function lerBanco(): Promise<Lido> {
  const db = await bancoDieta()
  const [planos, ajustes, registros, alimentosProprios] = await Promise.all([listarPlanos(db), lerAjustes(db), db.getAll('registros'), listarAlimentosProprios(db)])
  return { db, planos, ajustes, registros, alimentosProprios }
}

const chaveProprios = (lista: readonly Alimento[]) => JSON.stringify(lista)

/** Hook da Dieta: carrega o banco da dieta ao montar e expõe os dados prontos para as contas. */
export function useDieta(): EstadoDieta {
  const [lido, setLido] = useState<Lido | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [tabela, setTabela] = useState<TabelaAlimentos | null>(null)
  const [querTabela, setQuerTabela] = useState(false)
  // a tabela montada corresponde a esta lista de alimentos próprios; muda quando o usuário cadastra um
  const tabelaDe = useRef<{ chave: string; promessa: Promise<TabelaAlimentos> } | null>(null)

  const recarregar = useCallback(async () => {
    try {
      setLido(await lerBanco())
      setErro(null)
    } catch {
      setErro('Não consegui abrir os dados da dieta neste aparelho.')
    }
  }, [])

  useEffect(() => {
    let vivo = true
    lerBanco().then((l) => { if (vivo) setLido(l) }, () => { if (vivo) setErro('Não consegui abrir os dados da dieta neste aparelho.') })
    return () => { vivo = false }
  }, [])

  const proprios = lido?.alimentosProprios
  const montar = useCallback((lista: readonly Alimento[]) => {
    const chave = chaveProprios(lista)
    if (tabelaDe.current?.chave !== chave) {
      const promessa = carregarTabela(lista)
      tabelaDe.current = { chave, promessa }
      promessa.then(
        (t) => { if (tabelaDe.current?.promessa === promessa) { setTabela(t); setErro(null) } },
        () => { if (tabelaDe.current?.promessa === promessa) { tabelaDe.current = null; setErro('Não consegui carregar a tabela de alimentos.') } },
      )
    }
    return tabelaDe.current.promessa
  }, [])

  const temPlano = !!lido?.planos.some((p) => p.arquivadoEm === null)
  useEffect(() => {
    if (proprios && (temPlano || querTabela)) montar(proprios).catch(() => {})
  }, [proprios, temPlano, querTabela, montar])

  const garantirTabela = useCallback(async () => {
    setQuerTabela(true)
    const l = lido ?? (await lerBanco())
    return montar(l.alimentosProprios)
  }, [lido, montar])

  const ajustes = useMemo(() => lido?.ajustes ?? ajustesVazios(), [lido])
  const plano = lido?.planos.find((p) => p.arquivadoEm === null) ?? null
  const ctx = useMemo<ContextoDieta | null>(() => (tabela ? { tabela, ajustes } : null), [tabela, ajustes])
  const duvidas = useMemo(() => (plano && ctx ? gerarDuvidas(plano.plano, ctx) : []), [plano, ctx])

  return {
    carregando: !lido && !erro,
    erro,
    db: lido?.db ?? null,
    plano,
    planos: lido?.planos ?? [],
    ajustes,
    registros: lido?.registros ?? [],
    alimentosProprios: lido?.alimentosProprios ?? [],
    tabela,
    ctx,
    duvidas,
    garantirTabela,
    recarregar,
  }
}

/** Nome em português do mesmo hook (é o nome do contrato entre as telas da Dieta); chame só no corpo do componente. */
export const usarDieta: () => EstadoDieta = useDieta

/** Partes da área Dieta: as três abas e as telas abertas pelo menu "mais" ou pelos convites. */
export type VistaDieta = 'dia' | 'analise' | 'peso' | 'importar' | 'conferir' | 'plano' | 'alimentos' | 'sobre'

/**
 * Onde a Dieta abre na próxima vez (fica fora do componente, como o estado da Agenda): o cartão do Hoje marca antes de
 * chamar `irPara('dieta')`. `refeicaoId` é a refeição que o Dia deve abrir em foco ("Outro registro"); a tela lê e limpa.
 */
export const dietaAbertura: { vista: VistaDieta; refeicaoId: string | null } = { vista: 'dia', refeicaoId: null }
