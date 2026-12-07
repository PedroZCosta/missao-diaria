import { describe, expect, it } from 'vitest'
import { montarBackup, validarArquivoConfiguracao, validarBackup } from './backup'
import { agendaDoDia, agendaEstaVazia, personalizacaoPadrao, validarPersonalizacao } from './personalizacao'
import type { TabelasApp } from './tipos'

const vazio: TabelasApp = { checkins: [], goals: [], weights: [], expenses: [], water_logs: [], xp_events: [], rest_days: [], savings_deposits: [], fixed_removals: [], events: [] }
const agora = new Date('2026-12-07T12:00:00Z')
const arquivo = {
  app: 'missao-diaria', tipo: 'configuracao', versao: 1, nome: 'Ana',
  areas: { trabalho: 'Escritório', projeto: 'Horta' },
  metas_sugeridas: [{ titulo: 'Caminhar', area: 'treino' }],
  agenda: {
    periodo: { inicio: '2026-12-07', fim: '2027-03-02' },
    semana: { seg: [{ inicio: '09:00', fim: '10:00', titulo: 'Foco', area: 'trabalho' }, { inicio: '07:00', titulo: 'Acordar', area: 'sono' }] },
    especiais: { '2026-12-12': [{ inicio: '11:00', titulo: 'Mutirão', area: 'comunidade' }] },
  },
}

describe('padrão genérico', () => {
  it('nasce sem nome, com áreas neutras, metas sugeridas e agenda vazia', () => {
    const p = personalizacaoPadrao()
    expect(p.nome).toBe('')
    expect(p.areas).toMatchObject({ trabalho: 'Trabalho', projeto: 'Projeto pessoal', estudo: 'Estudo', faculdade: 'Faculdade' })
    expect(p.metas_sugeridas.length).toBeGreaterThan(0)
    expect(agendaEstaVazia(p.agenda)).toBe(true)
    expect(agendaDoDia(p.agenda, '2026-12-07')).toBeNull()
  })
})

describe('validação da configuração', () => {
  it('aceita o arquivo completo e normaliza', () => {
    const r = validarArquivoConfiguracao(arquivo)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.config.nome).toBe('Ana')
    expect(r.config.areas.trabalho).toBe('Escritório')
    expect(r.config.areas.estudo).toBe('Estudo') // o que não veio fica no padrão
    expect(r.config.metas_sugeridas).toEqual([{ titulo: 'Caminhar', area: 'treino' }])
  })
  it('aceita só alguns campos', () => {
    const r = validarArquivoConfiguracao({ app: 'missao-diaria', tipo: 'configuracao', versao: 1, nome: 'Ana' })
    expect(r.ok && r.config.metas_sugeridas.length > 0 && agendaEstaVazia(r.config.agenda)).toBe(true)
  })
  it.each([
    ['arquivo de outro app', { ...arquivo, app: 'outro' }],
    ['tipo ausente', { ...arquivo, tipo: undefined }],
    ['versão desconhecida', { ...arquivo, versao: 7 }],
    ['área desconhecida', { ...arquivo, areas: { lazer: 'Lazer' } }],
    ['nome de área vazio', { ...arquivo, areas: { trabalho: ' ' } }],
    ['hora inválida', { ...arquivo, agenda: { semana: { seg: [{ inicio: '25:00', titulo: 'x', area: 'sono' }] } } }],
    ['fim antes do início', { ...arquivo, agenda: { semana: { seg: [{ inicio: '10:00', fim: '09:00', titulo: 'x', area: 'sono' }] } } }],
    ['dia da semana inválido', { ...arquivo, agenda: { semana: { segunda: [] } } }],
    ['data especial inválida', { ...arquivo, agenda: { especiais: { '2026-13-45': [] } } }],
    ['área de bloco inválida', { ...arquivo, agenda: { semana: { seg: [{ inicio: '09:00', titulo: 'x', area: 'lazer' }] } } }],
    ['período invertido', { ...arquivo, agenda: { periodo: { inicio: '2027-01-02', fim: '2027-01-01' } } }],
    ['meta sugerida sem título', { ...arquivo, metas_sugeridas: [{ area: 'treino' }] }],
    ['nome gigante', { ...arquivo, nome: 'x'.repeat(41) }],
  ])('recusa %s', (_n, bruto) => {
    expect(validarArquivoConfiguracao(bruto).ok).toBe(false)
  })
  it('recusa lixo', () => {
    expect(validarArquivoConfiguracao(null).ok).toBe(false)
    expect(validarPersonalizacao([]).ok).toBe(false)
  })
})

describe('agenda do dia', () => {
  const cfg = validarArquivoConfiguracao(arquivo)
  const agenda = cfg.ok ? cfg.config.agenda : personalizacaoPadrao().agenda
  it('ordena os blocos, usa a semana e o dia especial, respeita o período', () => {
    expect(agendaDoDia(agenda, '2026-12-07')?.map((b) => b.titulo)).toEqual(['Acordar', 'Foco']) // segunda
    expect(agendaDoDia(agenda, '2026-12-12')?.map((b) => b.titulo)).toEqual(['Mutirão']) // sábado especial
    expect(agendaDoDia(agenda, '2026-12-08')).toBeNull() // terça sem blocos
    expect(agendaDoDia(agenda, '2026-12-01')).toBeNull() // antes do período
  })
})

describe('backup v1 e v2', () => {
  const config = validarArquivoConfiguracao(arquivo)
  const cfg = config.ok ? config.config : personalizacaoPadrao()
  it('o backup atual (v5) leva a configuração e ela sobrevive ao ciclo exportar e validar', () => {
    const b = montarBackup(vazio, agora, cfg)
    expect(b.schema_version).toBe(5)
    const r = validarBackup(JSON.parse(JSON.stringify(b)))
    expect(r.ok && r.configuracao).toEqual(cfg)
  })
  it('importa backup v1 (sem configuração) sem perder dados e sinaliza manter a atual', () => {
    const v1 = { app: 'missao-diaria', schema_version: 1, exported_at: agora.toISOString(), tabelas: { ...vazio, rest_days: [{ day: '2026-12-07' }] } }
    const r = validarBackup(v1)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.configuracao).toBeNull()
      expect(r.contagem.rest_days).toBe(1)
    }
  })
  it('recusa v2 ou v3 sem configuração ou com configuração inválida', () => {
    const b = montarBackup(vazio, agora, cfg)
    expect(validarBackup({ ...b, configuracao: undefined }).ok).toBe(false)
    expect(validarBackup({ ...b, configuracao: { nome: 5 } }).ok).toBe(false)
  })
})
