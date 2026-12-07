// Último dia selecionado na aba Agenda. Fica fora do componente porque a tela é remontada a cada troca de aba,
// e voltar à aba na mesma sessão mantém o dia (RN177).
export const agendaEstado: { dia: string | null } = { dia: null }
