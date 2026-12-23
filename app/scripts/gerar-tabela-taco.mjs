// Gera src/dominio/dieta/tabela-taco.json a partir da cópia aberta da TACO 4ª edição (NEPA/Unicamp).
//
// Origem: repositório público raulfdm/taco-api (licença MIT), pasta references/csv, fixado no commit abaixo
// para a tabela não mudar sozinha. A TACO permite reprodução citando a fonte; o crédito fica em
// src/dominio/dieta/creditos.ts e aparece na tela Sobre.
//
// Uso (na pasta app):
//   node scripts/gerar-tabela-taco.mjs            baixa os CSV do commit fixado e grava o JSON
//   node scripts/gerar-tabela-taco.mjs <pasta>    lê food.csv, nutrients.csv e categories.csv de uma pasta local
//
// Regras da conversão:
// - célula vazia na fonte ("NA", "Tr" ou "*" na TACO impressa) vira null, que significa "sem dado", nunca zero;
// - fibra vazia em carnes, pescados, leite, ovos, gorduras e bebidas vira 0, porque ali a TACO marca "não aplicável";
// - vitamina A em µg de RAE; quando a TACO só traz o retinol (alimentos de origem animal), usa o retinol;
// - a TACO não mede B12, D, E nem folato: esses campos não entram aqui e ficam null no app.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const COMMIT = '06e466ad2f3d76064b587808b1804564b2c40f67'
const BASE = `https://raw.githubusercontent.com/raulfdm/taco-api/${COMMIT}/references/csv`
const DESTINO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/dominio/dieta/tabela-taco.json')

// campo do app ← coluna do CSV (a ordem aqui é a ordem dos valores no JSON)
const CAMPOS = [
  ['kcal', 'kcal'], ['proteina', 'protein'], ['carboidrato', 'carbohydrates'], ['gordura', 'lipids'], ['fibra', 'dietaryFiber'],
  ['sodio', 'sodium'], ['calcio', 'calcium'], ['ferro', 'iron'], ['potassio', 'potassium'], ['magnesio', 'magnesium'],
  ['zinco', 'zinc'], ['vitaminaC', 'vitaminC'], ['vitaminaA', null], ['colesterol', 'cholesterol'], ['fosforo', 'phosphorus'],
  ['manganes', 'manganese'], ['cobre', 'copper'], ['tiamina', 'thiamin'], ['riboflavina', 'riboflavin'], ['piridoxina', 'pyridoxine'],
  ['niacina', 'niacin'],
]
const SEM_FIBRA = new Set([4, 5, 6, 7, 8, 9]) // gorduras, pescados, carnes, leite, bebidas, ovos

function lerCsv(texto) {
  const linhas = []
  let campo = '', linha = [], aspas = false
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++ } else if (c === '"') aspas = false
      else campo += c
    } else if (c === '"') aspas = true
    else if (c === ',') { linha.push(campo); campo = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++
      linha.push(campo); linhas.push(linha); linha = []; campo = ''
    } else campo += c
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha) }
  const [cab, ...resto] = linhas.filter((l) => l.some((x) => x !== ''))
  return resto.map((l) => Object.fromEntries(cab.map((k, i) => [k, l[i] ?? ''])))
}

const num = (s) => {
  const t = (s ?? '').trim()
  if (t === '' || !/^-?\d+(\.\d+)?$/.test(t)) return null
  return Number(t)
}

async function obter(pasta, nome) {
  if (pasta) return fs.readFileSync(path.join(pasta, nome), 'utf8')
  const r = await fetch(`${BASE}/${nome}`)
  if (!r.ok) throw new Error(`falha ao baixar ${nome}: ${r.status}`)
  return r.text()
}

const pasta = process.argv[2]
const [food, nutrients, categories] = await Promise.all(['food.csv', 'nutrients.csv', 'categories.csv'].map((n) => obter(pasta, n)))
const nut = new Map(lerCsv(nutrients).map((r) => [r.foodId, r]))
const categorias = Object.fromEntries(lerCsv(categories).map((r) => [r.id, r.name.trim()]))

const alimentos = lerCsv(food).map((f) => {
  const r = nut.get(f.id)
  if (!r) throw new Error(`sem nutrientes para o alimento ${f.id}`)
  const cat = Number(f.categoryId)
  const valores = CAMPOS.map(([campo, coluna]) => {
    if (campo === 'vitaminaA') return num(r.rae) ?? num(r.retinol)
    const v = num(r[coluna])
    if (campo === 'fibra' && v === null && SEM_FIBRA.has(cat)) return 0
    return v
  })
  return [Number(f.id), f.name.replace(/\s+/g, ' ').trim(), cat, ...valores]
})

const saida = {
  fonte: 'TACO, Tabela Brasileira de Composição de Alimentos, 4ª edição revisada e ampliada, NEPA/Unicamp, 2011',
  origem: `github.com/raulfdm/taco-api (MIT), commit ${COMMIT}, references/csv`,
  campos: CAMPOS.map(([c]) => c),
  categorias,
  alimentos,
}
// uma linha por alimento: o diff fica legível quando a tabela mudar
const json = `{"fonte":${JSON.stringify(saida.fonte)},"origem":${JSON.stringify(saida.origem)},"campos":${JSON.stringify(saida.campos)},"categorias":${JSON.stringify(saida.categorias)},"alimentos":[\n${alimentos.map((a) => JSON.stringify(a)).join(',\n')}\n]}\n`
fs.writeFileSync(DESTINO, json)
console.log(`ok: ${alimentos.length} alimentos, ${(json.length / 1024).toFixed(0)} KB em ${path.relative(process.cwd(), DESTINO)}`)
