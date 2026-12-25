// API pública do domínio da Dieta. As telas importam daqui; os arquivos internos podem mudar.
// Fluxo: texto do PDF → interpretarTextoDietbox → ligarPlano → gerarDuvidas → responderDuvida/aceitarSuposicoes
// → salvar (dados/dieta.ts) → calcularItens/resumirDia → registros → aderenciaSemana, analisarPeso, estimarGasto.

export * from './tipos'
export { montarTabela, carregarComplementos, carregarTaco, carregarTabela, criarAlimentoProprio, nutrientesVazios, type TabelaTacoJson } from './tabela'
export { COMPLEMENTOS, type Complemento } from './complementos'
export { MEDIDAS_PADRAO, medidaPadrao, medidasDoAlimento, gramasPorMedida, gramasDaOpcao, chaveMedida, ehMedidaDireta, type MedidaPadrao, type OrigemPeso } from './medidas'
export { REFERENCIAS_DIARIAS, FONTE_REFERENCIAS, MICROS_A_VISTA, MICROS_DEMAIS, NOMES_NUTRIENTES, UNIDADES, type ReferenciaDiaria } from './referencias'
export { CREDITOS_FONTES, TEXTO_CREDITOS, type CreditoFonte } from './creditos'
export { nomeDeExibicao, normalizarTexto } from './texto'
export { buscarComParecidos, termosDaBusca, umaLetraDeDiferenca, SINONIMOS, MINIMO_SEM_PARECIDOS, type Busca, type ResultadoBusca } from './busca'
export {
  montarPedidoEstimativa, lerEstimativa, criarAlimentoEstimado, medidaDaPorcao, textoParaEstimar, kcalCoerente, kcalDosMacros, PROMPT_ESTIMATIVA, ESQUEMA_ESTIMATIVA,
  LIMITES_ESTIMATIVA, NUTRIENTES_ESTIMADOS, CONFIANCAS, MENSAGEM_RECUSA_ESTIMATIVA,
  type Estimativa, type Confianca, type NutrienteEstimado, type ResultadoEstimativa, type MotivoRecusaEstimativa,
} from './estimar-ia'
export { montarLinhasPdf, juntarPaginas, type PedacoTextoPdf } from './pdf-linhas'
export { interpretarTextoDietbox, normalizarMedida, type ResultadoInterpretacao } from './interpretar'
export { ligarPlano, ligarNome, buscarAlimentos, buscarAlimentosParaRegistrar, similaridade, apelidoDe, LIMIAR_CONFIANCA, LIMIAR_MINIMO, type Candidato, type ResultadoLigacao, type Apelido } from './ligar'
export { gerarDuvidas, responderDuvida, aceitarSuposicoes, duvidasPendentes, estadoDoItem, GRAMAS_MEDIDA_AMBIGUA, type Duvida, type TipoDuvida, type EstadoDuvida, type OpcaoDuvida, type OcorrenciaDuvida, type ValorResposta } from './duvidas'
export {
  ajustesVazios, escolhasPadrao, opcaoEfetiva, nutrientesDe, somar, totaisVazios, calcularItens, totalItens, totalRefeicao, totalDiaPlano,
  varianteEscolhida, percentuaisMacros, gramasPorKg, avaliarMicronutrientes, FATOR_ASSADO, KCAL_POR_GRAMA, LIMIAR_PARCIAL, PERCENTUAL_BAIXO,
  type ContextoDieta, type OpcaoEfetiva, type Totais, type ItemCalculado, type PercentuaisMacros, type AvaliacaoMicro, type SituacaoMicro,
} from './contas'
export {
  idRegistro, novoRegistro, nutrientesDoExtra, comidoDaRefeicao, resumirDia, compararComPlano, diasDaSemanaAte, aderenciaSemana, mediaDeTotais,
  TOLERANCIA_DIA_KCAL, type ResumoDia, type ResumoRefeicaoDia, type ComparacaoDia, type AderenciaSemana,
} from './registros'
export {
  marcarSuspeitos, analisarPeso, estimarGasto, SALTO_SUSPEITO_KG, KCAL_POR_KG, MIN_PESAGENS_RITMO, MIN_DIAS_RITMO, JANELA_GASTO_DIAS,
  MIN_DIAS_COMPLETOS_GASTO, LIMIAR_CONCLUSAO_KCAL, type PontoPesoAnalisado, type AnalisePeso, type SituacaoMeta, type DiaComido, type GastoEstimado, type ConclusaoGasto,
} from './balanca'
export {
  APP_DIETA, VERSAO_ARQUIVO_DIETA, montarArquivoDieta, serializarArquivoDieta, nomeArquivoDieta, validarArquivoDieta, lerArquivoDieta, planoValido, comFonteConhecida,
  type PlanoSalvo, type ConteudoDieta, type ArquivoDieta, type ResultadoArquivoDieta,
} from './arquivo'
