// O que fazer em cada recusa conhecida do padrão nacional / Digisan. A mensagem original continua junto,
// e a dica diz em português simples onde corrigir. Cada código aqui já aconteceu em alguma pousada.
const DICAS: [RegExp, string][] = [
  [/E0175/, "Empresa do Simples Nacional não pode ter regime especial de ISS. Em Configurar → Empresa, deixe o regime especial como “Nenhum” e salve de novo."],
  [/E0959/, "A classificação tributária precisa começar com os 3 números do CST. Corrija o par em Notas fiscais → Configurar (bloco IBS/CBS), com o contador."],
  [/E0120/, "A prefeitura não registrou a inscrição municipal no cadastro nacional. Em Configurar → Empresa, deixe a inscrição municipal em branco, salve e emita de novo."],
  [/E0928/, "Este serviço não leva o endereço do imóvel. Confira o código do serviço e o indicador de operação em Configurar."],
  [/E0932/, "Este indicador de operação exige o endereço do imóvel. Preencha o endereço do imóvel em Configurar."],
  [/E0904/, "O tipo de operação não vale para este serviço. Confira o código do serviço em Configurar."],
  [/E0625/, "A alíquota do ISS não deve ir quando o ISS não é retido. Avise o suporte do A Chegada."],
  [/E0015|E0008/, "Problema de data na nota. Tente de novo em alguns minutos; se repetir, avise o suporte do A Chegada."],
  [/E1235|cTribNac/i, "O código do serviço precisa ter 6 números no padrão nacional (ex.: 090101). Corrija em Configurar."],
  [/E351|NBS/i, "Falta o código NBS (9 números). Preencha em Configurar, com o contador."],
  [/Emitente n[aã]o encontrado/i, "A empresa ainda não está cadastrada no emissor. Em Configurar → Empresa, envie o certificado e clique em “Cadastrar empresa e enviar certificado”."],
  [/TelefoneTomador/i, "Esta prefeitura não aceita o telefone do hóspede na nota. Avise o suporte do A Chegada."],
  [/certificad/i, "Problema com o certificado digital. Confira se o A1 está dentro da validade e envie de novo em Configurar → Empresa."],
];

export function dicaRecusa(mensagem: string): string {
  const d = DICAS.find(([re]) => re.test(mensagem));
  return d ? `${mensagem} → O que fazer: ${d[1]}` : `${mensagem} → Se não souber o que corrigir, mande um print para o suporte do A Chegada.`;
}
