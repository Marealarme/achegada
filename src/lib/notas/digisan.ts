import "server-only";
import { createHmac } from "node:crypto";
import type { LinhaNota } from "./linhas";

// Cliente da API de NFS-e da Digisan. Roda SÓ no servidor.
// Cada pousada usa a PRÓPRIA chave da Digisan (guardada criptografada em pousada_segredos; ver ./chave.ts).
// A chave nunca vai ao navegador nem ao código. Não existe homologação para NFS-e na Digisan: toda emissão gera nota REAL.

const BASE = "https://api.digisan.com.br/api/v1";

/** Segredo que a Digisan devolve no header Authorization de cada aviso (webhook). Derivado da chave da pousada. */
export function segredoWebhook(chave: string): string {
  return createHmac("sha256", chave).update("achegada-webhook-nfse").digest("hex");
}

/** Configuração da pousada (pousadas.nfse_config): CNPJ do prestador e os dados fixos do serviço cadastrado na Digisan. */
export type NfseConfig = {
  prestadorCnpj: string;
  padraoNacional?: boolean;
  naturezaTributacao?: number;
  enviarPorEmail?: boolean;
  limiteMensal?: number;                 // plano da Digisan (padrão 160)
  cicloDia?: number;                     // dia em que o período do plano vira (ex.: 6 = de 06 a 06)
  telefoneTomador?: boolean;             // enviar telefone do tomador (São Sebastião não aceita → padrão: não envia)
  prefixoDescricao?: string;            // começo do texto da nota (padrão "Hospedagem"); muda junto com o serviço
  servico: Record<string, unknown>;      // copiado tal como está em Cadastros > Serviços (código, alíquota, CNAE, NBS…)
};

export type RespostaDigisan = { ok: boolean; status: number; corpo: Record<string, unknown> | null; erro?: string };

async function chamar(chave: string | null, caminho: string, init: RequestInit = {}): Promise<RespostaDigisan> {
  if (!chave) return { ok: false, status: 0, corpo: null, erro: "A chave da Digisan desta pousada ainda não foi cadastrada." };
  try {
    const r = await fetch(`${BASE}${caminho}`, {
      ...init,
      headers: { "x-api-key": chave, "Content-Type": "application/json", Accept: "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(25_000),
      cache: "no-store",
    });
    const texto = await r.text();
    let corpo: Record<string, unknown> | null = null;
    try { corpo = texto ? JSON.parse(texto) : null; } catch { corpo = { mensagem: texto.slice(0, 300) }; }
    return { ok: r.ok, status: r.status, corpo };
  } catch (e) {
    return { ok: false, status: 0, corpo: null, erro: e instanceof Error && e.name === "TimeoutError" ? "A Digisan demorou para responder." : "Não foi possível falar com a Digisan." };
  }
}

const dataBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
/** Nome que vai na nota: sem marcações do sistema de reservas, como "(grupo)". */
export const limparNome = (n: string | null | undefined) => String(n ?? "").replace(/\s*\(\s*grupo\s*\)\s*/gi, " ").replace(/\s+/g, " ").trim();
const digitos = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");

/** Texto da nota: "Hospedagem – [Chalé] – [check-in] a [check-out] – [N] noites – Reserva [nº]". */
export function descricaoNota(l: Pick<LinhaNota, "chale" | "grupo" | "checkIn" | "checkOut" | "noites" | "numeroReserva">, prefixo = "Hospedagem") {
  // grupo: o valor é do grupo todo; o sistema guarda só o 1º quarto, então a nota não cita um quarto
  return `${prefixo} – ${l.grupo ? "Grupo" : l.chale || "Chalé"} – ${dataBr(l.checkIn)} a ${dataBr(l.checkOut)} – ${l.noites} ${l.noites === 1 ? "noite" : "noites"} – Reserva ${l.numeroReserva}`;
}

/**
 * Data de emissão: hora de Brasília, 2 minutos no passado, sem fuso ("2026-11-16T11:30:00").
 * A Digisan lê o campo como LocalDateTime (hora de Brasília): com a hora UTC a nota ficava 3 h no futuro (E0008)
 * e com "-03:00" no fim ela recusa o JSON (400).
 */
function agoraBrasilia(): string {
  // a Digisan lê como LocalDateTime (sem fuso): mandar só "aaaa-mm-ddThh:mm:ss" na hora de Brasília
  return new Date(Date.now() - 2 * 60_000 - 3 * 3600_000).toISOString().slice(0, 19); // Brasil sem horário de verão: UTC−3
}

/** Padrão nacional (E0928): grupo "imóvel" só nos subitens de construção abaixo ou com indicador de operação com imóvel. */
const SUBITENS_IMOVEL = ["070201", "070202", "070401", "070501", "070502", "070601", "070602", "070701", "070801", "071701", "071901"];
const INDOP_IMOVEL = ["020101", "020201", "020301"];
export function imovelPermitido(cTribNac: string, indOp: string): boolean {
  return SUBITENS_IMOVEL.includes(cTribNac.replace(/\D/g, "")) || INDOP_IMOVEL.includes(indOp.replace(/\D/g, ""));
}

/** Padrão nacional (E0904): o tipo de operação (tpOper) só pode ir nos serviços 25.05, 15.09, 17.12 e 10.05. */
export function tipoOperacaoPermitido(cTribNac: string): boolean {
  return ["2505", "1509", "1712", "1005"].includes(cTribNac.replace(/\D/g, "").slice(0, 4));
}

/** Competência = check-out; se o check-out ainda não chegou, hoje (o padrão nacional recusa competência futura). */
function competenciaAte(checkOut: string): string {
  const hoje = agoraBrasilia().slice(0, 10);
  return checkOut > hoje ? hoje : checkOut;
}

/** Corpo do POST /nfse para uma reserva. Só chamar com a linha sem pendências. */
export function montarNfse(l: LinhaNota, cfg: NfseConfig, cidadeTomador?: string, idExterno = l.numeroReserva): Record<string, unknown> {
  const h = l.tomador!;
  const total = Math.round((l.total ?? 0) * 100) / 100;
  // padrão nacional sem ISS retido: a alíquota NÃO vai na nota (o sistema nacional calcula; para Simples Nacional,
  // informar dá o erro E0625). No padrão municipal antigo, a alíquota continua indo.
  const semAliquota = !!cfg.padraoNacional && !cfg.servico.issRetido;
  const aliquota = !semAliquota && typeof cfg.servico.aliquotaIss === "number" ? cfg.servico.aliquotaIss : null;
  const servicoFixo: Record<string, unknown> = { ...cfg.servico };
  // sem o campo, a Digisan completa com a alíquota do cadastro dela (5%) e a Receita recusa; com 0 ela não informa
  if (semAliquota) Object.assign(servicoFixo, { aliquotaIss: 0, valorIss: 0, baseCalculo: 0 });
  // grupo "imóvel" só é aceito em serviço de construção (07.xx) ou operação com imóvel (E0928); hospedagem 090101 não leva
  const ibs = servicoFixo.ibscbs as Record<string, unknown> | undefined;
  if (ibs) {
    const item = String(servicoFixo.itemListaServicoLC116 ?? "");
    const limpo: Record<string, unknown> = { ...ibs };
    if (limpo.imovel && !imovelPermitido(item, String(ibs.codigoIndicadorOperacao ?? ""))) delete limpo.imovel;
    // tpOper só vale para compra governamental ou serviços 25.05, 15.09, 17.12 e 10.05 (E0904); hospedagem não leva
    if (limpo.tipoOperacao !== undefined && !tipoOperacaoPermitido(item)) delete limpo.tipoOperacao;
    servicoFixo.ibscbs = limpo;
  }
  const tomador: Record<string, unknown> = {
    nome: limparNome(h.nome),
    tipoPessoa: digitos(h.cpf).length === 14 ? "JURIDICA" : "FISICA",
    ...(h.email ? { email: h.email } : {}),
    // São Sebastião recusa a tag TelefoneTomador: o telefone só vai quando a config pedir (telefoneTomador: true)
    ...(cfg.telefoneTomador && digitos(h.telefone ?? l.telefoneCard) ? { telefone: digitos(h.telefone ?? l.telefoneCard) } : {}),
  };
  if (!l.estrangeiro && h.cpf) {
    tomador.cpfCnpj = digitos(h.cpf);
    tomador.endereco = {
      uf: h.uf, cep: digitos(h.cep), logradouro: h.logradouro, numero: h.numero, bairro: h.bairro,
      ...(h.complemento ? { complemento: h.complemento } : {}),
      municipio: { codigoIbge: String(h.cidade_ibge ?? ""), nome: cidadeTomador ?? h.cidade },
      pais: { nome: "Brasil", sigla: "BR", bacen: "1058" },
    };
  } else {
    // estrangeiro: documento estrangeiro (passaporte) no lugar do CPF
    tomador.codigoEstrangeiro = h.passaporte ?? "";
    if (h.pais_residencia) tomador.endereco = { pais: { sigla: h.pais_residencia } };
  }
  return {
    idExterno,
    emissao: agoraBrasilia(),
    competencia: competenciaAte(l.checkOut),       // data do check-out, nunca depois de hoje (E0015)
    enviarPorEmail: cfg.enviarPorEmail ?? false,
    ...(cfg.padraoNacional !== undefined ? { padraoNacional: cfg.padraoNacional } : {}),
    ...(cfg.naturezaTributacao !== undefined ? { naturezaTributacao: cfg.naturezaTributacao } : {}),
    prestador: { cnpj: digitos(cfg.prestadorCnpj) },
    tomador,
    servico: {
      ...servicoFixo,                              // dados fixos do serviço cadastrado na Digisan
      descricao: descricaoNota(l, cfg.prefixoDescricao || "Hospedagem"),
      valorServicos: total,                        // ISS já incluído no valor total
      ...(aliquota !== null ? { baseCalculo: total, valorIss: Math.round(total * aliquota) / 100 } : {}),
    },
  };
}

export const emitirNfse = (chave: string, corpo: Record<string, unknown>) => chamar(chave, "/nfse", { method: "POST", body: JSON.stringify(corpo) });
/** Lista notas na Digisan (só leitura; usado para conferir como uma nota já autorizada foi montada). */
export const listarNfse = (chave: string, query: string) => chamar(chave, `/nfse?${query}`);
export const consultarNfse = (chave: string, id: string) => chamar(chave, `/nfse/${encodeURIComponent(id)}`);
export const cancelarNfse = (chave: string, id: string, codigo: number, motivo: string) =>
  chamar(chave, `/nfse/${encodeURIComponent(id)}/cancelar`, { method: "POST", body: JSON.stringify({ codigo, motivo }) });

/** Procura na Digisan uma nota já criada para o idExterno (usado quando a resposta da emissão se perdeu). */
export async function procurarPorIdExterno(chave: string, cnpj: string, idExterno: string, competencia: string): Promise<Record<string, unknown> | null> {
  const mes = competencia.slice(0, 7);
  const fim = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10);
  let cursor = "";
  for (let pagina = 0; pagina < 10; pagina++) {
    const q = pagina === 0
      ? `?cnpj=${digitos(cnpj)}&dataReferencia=COMPETENCIA&dataInicio=${mes}-01&dataFim=${fim}&limit=100`
      : `?cursor=${encodeURIComponent(cursor)}`;
    const r = await chamar(chave, `/nfse${q}`);
    if (!r.ok || !r.corpo) return null;
    const lista = (Array.isArray(r.corpo) ? r.corpo : (r.corpo.itens ?? r.corpo.dados ?? r.corpo.data ?? r.corpo.items ?? r.corpo.notas ?? [])) as Record<string, unknown>[];
    const achou = lista.find((n) => String(n.idExterno ?? "") === idExterno);
    if (achou) return achou;
    cursor = String((r.corpo as Record<string, unknown>).cursor ?? (r.corpo as Record<string, unknown>).proximoCursor ?? "");
    if (!cursor || !lista.length) return null;
  }
  return null;
}

/** Baixa o PDF ou o XML (a Digisan exige a chave; o navegador baixa por uma rota do A Chegada). */
export async function baixarArquivo(chave: string | null, id: string, tipo: "pdf" | "xml"): Promise<Response | null> {
  if (!chave) return null;
  try {
    const r = await fetch(`${BASE}/nfse/${encodeURIComponent(id)}/${tipo}`, { headers: { "x-api-key": chave }, signal: AbortSignal.timeout(25_000), cache: "no-store" });
    return r.ok ? r : null;
  } catch { return null; }
}

/** Cadastra o aviso (webhook) da Digisan apontando para o A Chegada. */
export const cadastrarWebhook = (chave: string, url: string) =>
  chamar(chave, "/webhook", { method: "POST", body: JSON.stringify({ url, method: "POST", headers: { Authorization: `Bearer ${segredoWebhook(chave)}` } }) });
export const verWebhook = (chave: string) => chamar(chave, "/webhook");

/** Traduz o status da Digisan para o do A Chegada. */
export function statusDoApp(statusDigisan: string | undefined): { status: string; cancelamentoRecusado?: boolean } {
  const s = String(statusDigisan ?? "").toUpperCase();
  if (s === "AUTORIZADA") return { status: "autorizada" };
  if (s === "CANCELADA") return { status: "cancelada" };
  if (s === "FALHA_CANCELAMENTO") return { status: "autorizada", cancelamentoRecusado: true };
  if (/FALHA|REJEIT|ERRO|DENEG/.test(s)) return { status: "rejeitada" };
  return { status: "processando" };
}

/** Mensagem legível de um erro da Digisan ({codigo, mensagem} ou lista de erros). */
export function mensagemErro(r: RespostaDigisan): string {
  if (r.erro) return r.erro;
  if (r.status === 401 || r.status === 403) return "Chave da Digisan inválida ou sem permissão.";
  const c = r.corpo ?? {};
  const m = c.mensagem ?? c.message ?? c.mensagemRejeicao ?? c.erro ?? c.detail ?? c.title;
  // erros podem vir como lista (["…"]) ou por campo ({ "tomador.cpf": ["…"] }, padrão de validação)
  const bruto = c.mensagens ?? c.erros ?? c.errors;
  const lista = Array.isArray(bruto)
    ? (bruto as unknown[]).map((e) => {
        if (typeof e === "string") return e;
        const o = e as { message?: string; mensagem?: string; field?: string | null };
        const txt = o.message ?? o.mensagem;
        return txt ? (o.field ? `${o.field}: ${txt}` : txt) : JSON.stringify(e);
      }).join("; ")
    : bruto && typeof bruto === "object"
      ? Object.entries(bruto as Record<string, unknown>).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`).join("; ")
      : "";
  const texto = [m, lista].filter(Boolean).map(String).join(" · ") || (Object.keys(c).length ? JSON.stringify(c) : "");
  return `Erro ${r.status} na Digisan${texto ? ": " + texto : ""}`.slice(0, 600);
}

// ---------- Empresas (só conta Gateway): cadastro do emitente e certificado A1 ----------
/** Dados do emitente/prestador no formato da Digisan (POST /empresa e PUT /empresa/{cnpj}). */
export type EmpresaDigisan = {
  cnpj: string; razaoSocial: string; email: string; telefone: string; cnaePrincipal: string;
  inscricaoEstadual: string; inscricaoMunicipal: string; optanteSimples: boolean; mei: boolean;
  codigoRegimeTributario: string; codigoRegimeTributarioEspecial: string;
  endereco: { uf: string; codigoMunicipioIbge: string; municipio: string; logradouro: string; complemento: string; numero: string; bairro: string; cep: string };
  loginPrefeitura?: string; senhaPrefeitura?: string;
};
export const obterEmpresa = (chave: string, cnpj: string) => chamar(chave, `/empresa/${cnpj}`);
/** Cadastra o emitente; se o CNPJ já existe na conta, atualiza. */
export async function salvarEmpresa(chave: string, e: EmpresaDigisan): Promise<RespostaDigisan> {
  // a documentação grafa "incetivoFiscal" no pedido e "incentivoFiscal" na resposta: manda os dois
  const corpo = JSON.stringify({ ...e, incentivoCultural: false, incetivoFiscal: false, incentivoFiscal: false });
  const existe = await obterEmpresa(chave, e.cnpj);
  return existe.ok
    ? chamar(chave, `/empresa/${e.cnpj}`, { method: "PUT", body: corpo })
    : chamar(chave, "/empresa", { method: "POST", body: corpo });
}
/** Envia o certificado A1 (.pfx) do emitente. O arquivo e a senha só passam por aqui: não são guardados no A Chegada. */
export async function enviarCertificado(chave: string, cnpj: string, arquivo: Blob, nome: string, senha: string): Promise<RespostaDigisan> {
  const form = new FormData();
  form.append("certificado", arquivo, nome);
  form.append("senha", senha);
  try {
    const r = await fetch(`${BASE}/empresa/${cnpj}/certificado-digital`, {
      method: "POST", headers: { "x-api-key": chave, Accept: "application/json" }, body: form, signal: AbortSignal.timeout(30_000), cache: "no-store",
    });
    const texto = await r.text();
    let corpo: Record<string, unknown> | null = null;
    try { corpo = texto ? JSON.parse(texto) : null; } catch { corpo = { mensagem: texto.slice(0, 300) }; }
    return { ok: r.ok, status: r.status, corpo };
  } catch (e) {
    return { ok: false, status: 0, corpo: null, erro: e instanceof Error && e.name === "TimeoutError" ? "A Digisan demorou para responder." : "Não foi possível falar com a Digisan." };
  }
}
