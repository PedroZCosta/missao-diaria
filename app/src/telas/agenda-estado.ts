// Último dia selecionado e modo (Mês ligado ou não) da aba Agenda. Ficam fora do componente porque a tela é remontada a cada
// troca de aba: voltar à aba na mesma sessão mantém o dia e o modo; ao abrir o app, começa em Dia ou Semana (RN177, RN245).
export const agendaEstado: { dia: string | null; mes: boolean } = { dia: null, mes: false }
