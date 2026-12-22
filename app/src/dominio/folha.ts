// Regras das folhas que sobem de baixo (componente Dialogo): arrastar para baixo para fechar e convivência com o teclado.
// Funções puras; o componente só mede a tela e o dedo e aplica o resultado.

/** Distância mínima (px) para o arrasto valer: abaixo disso é toque ou tremida do dedo. */
export const ARRASTO_MINIMO = 8
/** Fração da altura da folha que, passada ao soltar, fecha. */
export const FRACAO_PARA_FECHAR = 0.25
/** Velocidade (px/ms) para baixo que fecha mesmo antes da fração, o "peteleco". */
export const VELOCIDADE_PARA_FECHAR = 0.5
/** Diferença (px) entre a janela e a área visível a partir da qual conta como teclado aberto (a barra de sugestões sozinha tem uns 50). */
export const TECLADO_MINIMO = 120
/** Folga (px) que a folha deixa acima dela quando o teclado limita a altura, para continuar parecendo folha. */
export const FOLGA_TOPO = 12

export type InicioArrasto = 'alca' | 'conteudo' | 'nao'

/**
 * Onde o dedo pousou decide se o gesto pode virar arrasto da folha: num campo de texto ou seletor, nunca
 * (o toque é para digitar ou escolher); na alça ou no cabeçalho, sempre; no resto, só com a rolagem no topo,
 * senão o gesto é a rolagem do conteúdo.
 */
export function inicioDoArrasto(p: { emCampo: boolean; naAlca: boolean; rolagemNoTopo: boolean }): InicioArrasto {
  if (p.emCampo) return 'nao'
  if (p.naAlca) return 'alca'
  return p.rolagemNoTopo ? 'conteudo' : 'nao'
}

/**
 * Primeiro movimento do dedo: 'arrastar' quando desce de verdade e mais na vertical que na horizontal,
 * 'soltar' quando sobe ou vai de lado (aí o gesto fica com a rolagem ou com o que estiver embaixo),
 * 'esperar' enquanto o movimento é pequeno demais para decidir.
 */
export function primeiroMovimento(dx: number, dy: number): 'arrastar' | 'soltar' | 'esperar' {
  if (Math.abs(dx) < ARRASTO_MINIMO && Math.abs(dy) < ARRASTO_MINIMO) return 'esperar'
  if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) return 'soltar'
  return 'arrastar'
}

/** Quanto a folha desce com o dedo: acompanha para baixo e não sobe além da posição aberta. */
export function deslocamentoDaFolha(dy: number): number {
  return Math.max(0, dy)
}

/** Ao soltar: fecha depois de 25% da altura da folha, ou com um peteleco para baixo que já andou um pouco; senão volta. */
export function deveFechar(p: { deslocamento: number; altura: number; velocidade: number }): boolean {
  if (p.deslocamento <= 0) return false
  if (p.altura > 0 && p.deslocamento >= p.altura * FRACAO_PARA_FECHAR) return true
  return p.velocidade >= VELOCIDADE_PARA_FECHAR && p.deslocamento >= ARRASTO_MINIMO * 3
}

/** Velocidade (px/ms) entre duas amostras do dedo; zero quando o tempo não andou. */
export function velocidade(dy: number, ms: number): number {
  return ms > 0 ? dy / ms : 0
}

export interface AjusteTeclado {
  teclado: boolean
  /** Quanto a folha sobe a partir do pé da janela para ficar acima do teclado (px). */
  baixo: number
  /** Altura máxima da folha para caber na área visível (px), ou nulo para seguir o CSS. */
  alturaMax: number | null
}

/**
 * Com o teclado aberto, o Safari do iPhone encolhe só a área visível (visualViewport) e deixa a janela
 * (innerHeight) do mesmo tamanho; numa PWA instalada a janela às vezes encolhe junto. A folha fica presa ao pé
 * da janela, então sobe a diferença entre o pé da janela e o pé da área visível e limita a altura ao que se vê.
 * `janelaMax` é a maior altura de janela já vista, para notar o teclado também quando a janela encolhe junto.
 * Só vale com um campo da folha em foco: depois de fechar o teclado o iOS pode deixar o offsetTop errado.
 */
export function ajusteDoTeclado(p: { janela: number; janelaMax: number; visivel: number; topo: number; campoEmFoco: boolean }): AjusteTeclado {
  const baixo = Math.max(0, Math.round(p.janela - p.visivel - p.topo))
  const encolheu = Math.max(p.janela, p.janelaMax) - p.visivel
  if (!p.campoEmFoco || encolheu < TECLADO_MINIMO) return { teclado: false, baixo: 0, alturaMax: null }
  return { teclado: true, baixo, alturaMax: Math.max(0, Math.round(p.visivel - FOLGA_TOPO)) }
}
