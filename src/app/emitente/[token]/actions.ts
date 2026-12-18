"use server";

import { timingSafeEqual } from "node:crypto";
import { enviarCertificado, mensagemErro, salvarEmpresa } from "@/lib/notas/digisan";

// Cadastro do emitente da GERENTE (empresa dela, que fatura a pousada) na conta Gateway da Digisan.
// Página pública protegida por um link secreto (variável EMITENTE_GERENTE_TOKEN na Vercel).
// O certificado A1 e as senhas vão direto para a Digisan e NÃO ficam guardados no A Chegada nem no banco.

const txt = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
const dig = (f: FormData, k: string) => txt(f, k).replace(/\D/g, "");

/** Confere o link secreto da página (comparação em tempo constante). */
export async function tokenEmitenteOk(token: string): Promise<boolean> {
  const certo = process.env.EMITENTE_GERENTE_TOKEN?.trim();
  if (!certo || !token) return false;
  const a = Buffer.from(token), b = Buffer.from(certo);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Código IBGE do município pelo CEP (ViaCEP), para a pessoa não precisar procurar. */
async function ibgePeloCep(cep: string): Promise<string> {
  try {
    const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    const j = (await r.json()) as { ibge?: string };
    return String(j.ibge ?? "").replace(/\D/g, "");
  } catch { return ""; }
}

export async function cadastrarEmitenteGerente(token: string, _: string, f: FormData): Promise<string> {
  if (!(await tokenEmitenteOk(token))) return "Link inválido ou vencido. Peça um novo link.";
  const chave = process.env.DIGISAN_GATEWAY_KEY?.trim();
  if (!chave) return "A emissão ainda não está ligada. Avise o Marcello.";

  const cnpj = dig(f, "e_cnpj"), cep = dig(f, "e_cep"), cnae = dig(f, "e_cnae");
  const razao = txt(f, "e_razao", 150), im = txt(f, "e_im", 30), email = txt(f, "e_email", 120).toLowerCase();
  const regime = txt(f, "e_regime", 2);
  if (cnpj.length !== 14) return "Informe o CNPJ (14 números).";
  if (razao.length < 3) return "Informe a razão social (como está no cartão CNPJ).";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return "Informe um e-mail válido.";
  if (cnae.length !== 7) return "Informe o CNAE principal com 7 números (está no cartão CNPJ, sem pontos e traços).";
  if (cep.length !== 8) return "Informe o CEP com 8 números.";
  if (!txt(f, "e_logradouro") || !txt(f, "e_numero", 20) || !txt(f, "e_bairro") || !txt(f, "e_municipio", 80) || txt(f, "e_uf", 2).length !== 2)
    return "Complete o endereço (rua, número, bairro, cidade e UF).";
  if (!["1", "2", "3", "4"].includes(regime)) return "Escolha o regime tributário.";

  const arq = f.get("e_certificado");
  const senha = String(f.get("e_cert_senha") ?? "");
  if (!(arq instanceof File) || arq.size === 0) return "Anexe o certificado digital A1 (arquivo .pfx).";
  if (!/\.(pfx|p12)$/i.test(arq.name)) return "O certificado precisa ser o arquivo A1 (.pfx ou .p12).";
  if (arq.size > 200_000) return "O arquivo do certificado está grande demais. Confira se é o A1 (.pfx).";
  if (!senha) return "Digite a senha do certificado.";

  const ibge = dig(f, "e_ibge") || (await ibgePeloCep(cep));
  if (ibge.length !== 7) return "Não achei o código IBGE da cidade pelo CEP. Confira o CEP.";

  const empresa = {
    cnpj, razaoSocial: razao, email, telefone: dig(f, "e_telefone"), cnaePrincipal: cnae,
    inscricaoEstadual: txt(f, "e_ie", 30) || "ISENTO", inscricaoMunicipal: im,
    optanteSimples: regime === "1" || regime === "2", mei: regime === "4",
    codigoRegimeTributario: regime,
    codigoRegimeTributarioEspecial: "0", // Simples Nacional e MEI: tem que ser "Nenhum" no padrão nacional (E0175)
    endereco: {
      uf: txt(f, "e_uf", 2).toUpperCase(), codigoMunicipioIbge: ibge, municipio: txt(f, "e_municipio", 80),
      logradouro: txt(f, "e_logradouro"), complemento: txt(f, "e_complemento", 60), numero: txt(f, "e_numero", 20), bairro: txt(f, "e_bairro"), cep,
    },
  };
  const r = await salvarEmpresa(chave, empresa);
  if (!r.ok) {
    console.error("[emitente-gerente] cadastro recusado", cnpj, r.status, JSON.stringify(r.corpo ?? r.erro ?? null).slice(0, 2000));
    return `A Digisan recusou o cadastro da empresa: ${mensagemErro(r)}`;
  }
  const c = await enviarCertificado(chave, cnpj, arq, arq.name, senha);
  if (!c.ok) return `Empresa cadastrada, mas a Digisan recusou o certificado (confira o arquivo e a senha): ${mensagemErro(c)}`;
  console.info("[emitente-gerente] empresa e certificado cadastrados", cnpj);
  return "Salvo! Empresa cadastrada e certificado enviado. Pode fechar esta página.";
}
