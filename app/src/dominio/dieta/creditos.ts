import { FONTE_REFERENCIAS } from './referencias'

// Créditos das fontes nutricionais, para a tela "Sobre". A TACO permite reprodução desde que a fonte seja citada;
// a FoodData Central é de domínio público. A TBCA não é usada (não permite embutir).

export interface CreditoFonte { titulo: string; texto: string }

export const CREDITOS_FONTES: readonly CreditoFonte[] = [
  {
    titulo: 'TACO',
    texto: 'Tabela Brasileira de Composição de Alimentos (TACO), 4ª edição revisada e ampliada. Núcleo de Estudos e Pesquisas em Alimentação (NEPA), Universidade Estadual de Campinas (Unicamp), 2011. Reproduzida a partir da cópia aberta do projeto taco-api (Raul de Melo, licença MIT). A TACO não mede vitamina B12, D, E nem folato; nesses casos o app mostra "sem dado".',
  },
  {
    titulo: 'USDA FoodData Central',
    texto: 'U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, domínio público. Usada para alimentos que a TACO não tem, como tilápia grelhada, quinoa, macarrão cozido, chia, farelo de aveia e orégano.',
  },
  {
    titulo: 'Rótulos e estimativas',
    texto: 'Whey, requeijão light, iogurtes, peito de peru, tapioca e maionese light usam valores típicos de rótulos de marcas comuns, que variam de marca para marca. Alimentos que nenhuma tabela traz aparecem como "estimado". Alimentos cadastrados por você usam o rótulo do produto.',
  },
  {
    titulo: 'Pratos prontos',
    texto: 'Pizzas, lanches, pratos, doces e bebidas que a TACO não tem vêm da USDA FoodData Central (com o número do registro), de rótulos de fabricantes ou de receitas calculadas com ingredientes da TACO, marcadas como "estimado". Alguns rótulos foram lidos no Open Food Facts (openfoodfacts.org), base colaborativa sob a licença Open Database License (ODbL).',
  },
  { titulo: 'Referências diárias', texto: FONTE_REFERENCIAS },
]

/** Texto corrido, pronto para um parágrafo da tela Sobre. */
export const TEXTO_CREDITOS = CREDITOS_FONTES.map((c) => `${c.titulo}: ${c.texto}`).join('\n\n')
