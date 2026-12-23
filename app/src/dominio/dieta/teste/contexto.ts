// Tabela completa e plano de exemplo já ligado, para os testes da dieta.
import { ajustesVazios, type ContextoDieta } from '../contas'
import { interpretarTextoDietbox } from '../interpretar'
import { ligarPlano } from '../ligar'
import { juntarPaginas } from '../pdf-linhas'
import { montarTabela, type TabelaTacoJson } from '../tabela'
import taco from '../tabela-taco.json'
import type { AjustesDieta } from '../tipos'
import { PAGINAS_EXEMPLO } from './plano-dietbox-exemplo'

export const TABELA = montarTabela(taco as TabelaTacoJson)
export const PLANO = ligarPlano(interpretarTextoDietbox(juntarPaginas(PAGINAS_EXEMPLO)).plano, TABELA)
export const ctx = (ajustes: AjustesDieta = ajustesVazios()): ContextoDieta => ({ tabela: TABELA, ajustes })
