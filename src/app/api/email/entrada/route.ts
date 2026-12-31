import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { supabaseServico } from "@/lib/supabase";
import { aplicarImportacao, aplicarReservas } from "@/lib/importarReservas";
import { lerEmailHotelLink } from "@/lib/reservaHotelLinkEmail";
import type { ReservaHL } from "@/lib/hotellink";
import { DOMINIO_IMPORTACAO, type UltimaImportacaoEmail } from "@/lib/emailImportacao";
import { ehConfirmacaoHotelLink, lerConfirmacaoHotelLink } from "@/lib/contatoHotelLink";

// Importação de reservas por e-mail.
// O pousadeiro manda a planilha do sistema de reservas para o endereço da pousada
// (ex.: luachales-k7p2@mail.innexperts.com.br). O Resend recebe o e-mail e avisa aqui.
// Variáveis da Vercel: RESEND_API_KEY (ler os anexos) e RESEND_WEBHOOK_SECRET (whsec_…).
// Cadastre no Resend: Webhooks → evento email.received → https://achegada.innexperts.com.br/api/email/entrada

export const runtime = "nodejs";
export const maxDuration = 60;

/** Confere a assinatura do aviso (padrão Svix, usado pelo Resend). */
function assinaturaValida(corpo: string, h: Headers, segredo: string) {
  const id = h.get("svix-id"), ts = h.get("svix-timestamp"), assinaturas = h.get("svix-signature");
  if (!id || !ts || !assinaturas) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 5 * 60) return false;
  const chave = Buffer.from(segredo.replace(/^whsec_/, ""), "base64");
  const esperado = createHmac("sha256", chave).update(`${id}.${ts}.${corpo}`).digest();
  return assinaturas.split(" ").some((parte) => {
    const [, valor] = parte.split(",");
    if (!valor) return false;
    const recebido = Buffer.from(valor, "base64");
    return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
  });
}

/**
 * Repassa a reserva para o Bateu (escala da limpeza), quando a pousada usa os dois apps.
 * BATEU_POUSADAS = "<id no A Chegada>:<id no Bateu>,…"; BATEU_EMAIL_SEGREDO = o mesmo valor nas duas Vercel.
 * Falha no Bateu não atrapalha o A Chegada (o relatório do dia corrige).
 */
async function avisarBateu(pousadaId: string, r: ReservaHL, cancelada: boolean) {
  const segredo = process.env.BATEU_EMAIL_SEGREDO;
  const par = (process.env.BATEU_POUSADAS ?? "").split(",").map((x) => x.trim().split(":")).find(([a]) => a === pousadaId);
  if (!segredo || !par?.[1]) return;
  try {
    await fetch(`${process.env.BATEU_URL ?? "https://bateu.innexperts.com.br"}/api/reservas/email`, {
      method: "POST", headers: { "content-type": "application/json", "x-segredo": segredo },
      body: JSON.stringify({ pousadaId: par[1], referencia: r.referencia, entrada: r.checkIn, saida: r.checkOut, hospede: r.titular, cancelada, tipoChale: "" }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch { /* o relatório do dia corrige */ }
}

const enderecoDe = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();
const ehPlanilha = (nome: string, tipo: string) =>
  /\.(xlsx?|csv|xml)$/i.test(nome) || /spreadsheet|excel|csv|ms-excel|xml/i.test(tipo);

export async function POST(req: Request) {
  const segredo = process.env.RESEND_WEBHOOK_SECRET;
  const chaveApi = process.env.RESEND_API_KEY;
  if (!segredo || !chaveApi) return NextResponse.json({ erro: "não configurado" }, { status: 503 });

  const corpo = await req.text();
  if (!assinaturaValida(corpo, req.headers, segredo)) return NextResponse.json({ erro: "assinatura inválida" }, { status: 400 });

  const evento = JSON.parse(corpo) as {
    type?: string;
    data?: { email_id?: string; from?: string; to?: string[]; cc?: string[]; subject?: string; attachments?: { id: string; filename?: string; content_type?: string }[] };
  };
  if (evento.type !== "email.received" || !evento.data?.email_id) return NextResponse.json({ ok: true });
  const d = evento.data;

  // de qual pousada é: o endereço tem o código da pousada antes do @
  const codigos = [...(d.to ?? []), ...(d.cc ?? [])].map(enderecoDe)
    .filter((e) => e.endsWith(`@${DOMINIO_IMPORTACAO}`)).map((e) => e.split("@")[0]);
  const db = supabaseServico();

  // E-mails automáticos do Hotel Link (encaminhados pelo Gmail da pousada): reserva nova, confirmação, cancelamento, alteração.
  // A reserva entra no painel na hora (sem esperar a planilha do dia) e a confirmação ainda dá o e-mail do hóspede
  // (o Hotel Link apaga e-mail e telefone da planilha; assim o lembrete automático continua chegando).
  const remetente = d.from ? enderecoDe(d.from) : "";
  const assuntoHL = /confirma[çc][ãa]o de reserva|booking confirmation|reservation confirmation|nova reserva|cancelamento de reserva|altera[çc][ãa]o na reserva|substitui[çc][ãa]o de reserva/i;
  if (/hotellinksolutions\.com$/i.test(remetente) || assuntoHL.test(d.subject ?? "")) {
    const r = await fetch(`https://api.resend.com/emails/receiving/${d.email_id}`, { headers: { Authorization: `Bearer ${chaveApi}` } });
    if (!r.ok) return NextResponse.json({ ok: true, ignorado: "não li o e-mail do Hotel Link" });
    const m = (await r.json()) as { subject?: string; text?: string | null; html?: string | null; to?: string[]; cc?: string[]; headers?: Record<string, string> };
    const assunto = m.subject ?? d.subject ?? "";
    const texto = m.text || (m.html ?? "").replace(/<br\s*\/?>|<\/(p|div|tr|td|th)>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
    // só e-mail do Hotel Link (direto, ou encaminhado à mão com o Hotel Link no corpo)
    if (!/hotellinksolutions\.com$/i.test(remetente) && !/hotellinksolutions\.com/i.test(texto)) return NextResponse.json({ ok: true, ignorado: "não é do Hotel Link" });
    const evento = lerEmailHotelLink(assunto, texto);
    const cab = m.headers ?? {};
    const para = [...(m.to ?? []), ...(m.cc ?? []), ...(d.to ?? []), ...(d.cc ?? []),
      ...[cab.to, cab.To, cab.cc, cab.Cc].filter(Boolean).flatMap((v) => String(v).split(","))];
    const lido = ehConfirmacaoHotelLink(remetente, assunto, texto) ? lerConfirmacaoHotelLink({ assunto, texto, para, dominioImportacao: DOMINIO_IMPORTACAO }) : null;
    const ref = evento ? (evento.tipo === "alterada" ? evento.referencia : evento.reserva.referencia) : lido?.referencia;
    if (!ref) { console.log(`[email Hotel Link] não entendi: ${assunto.slice(0, 80)}`); return NextResponse.json({ ok: true, ignorado: "e-mail do Hotel Link sem reserva" }); }
    // pousada: pelo endereço de importação; sem ele no cabeçalho, pelo nº da reserva (se só uma pousada tem)
    let pousadaId: string | null = null;
    if (codigos.length) {
      const { data: p } = await db.from("pousadas").select("id").in("email_importacao", codigos).limit(1).maybeSingle();
      pousadaId = (p?.id as string) ?? null;
    }
    if (!pousadaId) {
      const { data: rs } = await db.from("reservas").select("pousada_id").eq("referencia_externa", ref).limit(2);
      const ps = [...new Set((rs ?? []).map((x) => x.pousada_id as string))];
      pousadaId = ps.length === 1 ? ps[0] : null;
    }
    if (!pousadaId) return NextResponse.json({ ok: true, ignorado: "pousada não encontrada" });
    if (lido) await db.from("contatos_reserva").upsert({ pousada_id: pousadaId, referencia: lido.referencia, email: lido.email, nome: lido.nome, recebido_em: new Date().toISOString() });
    let resultado = "";
    if (evento && evento.tipo !== "alterada") {
      // mesma regra da planilha: não duplica, não mexe em quem já fez o check-in online, chalé fica para a planilha do dia
      const res = await aplicarReservas(pousadaId, null, [evento.reserva], {}, { fonte: "O e-mail do Hotel Link" });
      resultado = res.mensagem;
      await avisarBateu(pousadaId, evento.reserva, evento.tipo === "cancelada");
    }
    // card já existe sem e-mail: completa agora (nunca troca um e-mail que já está no card)
    if (lido) await db.from("reservas").update({ email: lido.email }).eq("pousada_id", pousadaId).eq("referencia_externa", lido.referencia).is("email", null);
    console.log(`[email Hotel Link] ${evento?.tipo ?? "contato"} ${ref}: ${resultado || (lido ? "e-mail do hóspede guardado" : "sem mudança")}`);
    return NextResponse.json({ ok: true, referencia: ref, tipo: evento?.tipo ?? "contato", resultado });
  }

  if (!codigos.length) return NextResponse.json({ ok: true, ignorado: "sem endereço de pousada" });
  const { data: pousada } = await db.from("pousadas").select("id").in("email_importacao", codigos).limit(1).maybeSingle();
  if (!pousada) return NextResponse.json({ ok: true, ignorado: "endereço desconhecido" });
  const pousadaId = pousada.id as string;
  const de = d.from ? enderecoDe(d.from) : undefined;

  async function registrar(r: Omit<UltimaImportacaoEmail, "em" | "de">) {
    const ultima: UltimaImportacaoEmail = { em: new Date().toISOString(), de, ...r };
    await db.from("pousadas").update({ ultima_importacao_email: ultima }).eq("id", pousadaId);
    return NextResponse.json({ ok: true, resultado: ultima });
  }

  // Gmail pedindo para confirmar o encaminhamento automático para este endereço: mostra o código na tela de importação
  if (/forwarding-noreply@google\.com$/i.test(de ?? "")) {
    const r = await fetch(`https://api.resend.com/emails/receiving/${d.email_id}`, { headers: { Authorization: `Bearer ${chaveApi}` } });
    const m = r.ok ? ((await r.json()) as { text?: string | null; html?: string | null }) : {};
    const texto = m.text || (m.html ?? "").replace(/<[^>]+>/g, " ");
    const codigo = texto.match(/(?:c[óo]digo de confirma[çc][ãa]o|confirmation code)\s*:?\s*(\d{6,})/i)?.[1];
    const link = texto.match(/https:\/\/mail[^\s"<>]*google\.com\/mail\/vf[^\s"<>]*/i)?.[0];
    return registrar({ ok: false, mensagem: codigo
      ? `O Gmail pediu para confirmar o encaminhamento. Código de confirmação: ${codigo}. Cole esse código no Gmail (Configurações → Encaminhamento) para terminar.`
      : link ? `O Gmail pediu para confirmar o encaminhamento. Abra este link para confirmar: ${link}`
      : "O Gmail pediu para confirmar o encaminhamento, mas não achei o código. Peça para reenviar a confirmação no Gmail." });
  }

  // anexos: o Resend dá um link temporário para baixar cada um
  const resp = await fetch(`https://api.resend.com/emails/receiving/${d.email_id}/attachments`, {
    headers: { Authorization: `Bearer ${chaveApi}` },
  });
  if (!resp.ok) return registrar({ ok: false, mensagem: "O e-mail chegou, mas não foi possível ler o anexo. Tente mandar de novo." });
  const lista = ((await resp.json()) as { data?: { filename?: string; content_type?: string; download_url?: string; size?: number }[] }).data ?? [];
  const planilha = lista.find((a) => a.download_url && ehPlanilha(a.filename ?? "", a.content_type ?? ""));
  if (!planilha) return registrar({ ok: false, mensagem: "O e-mail chegou sem planilha anexada. Anexe o arquivo de reservas (.xls, .xlsx ou .csv)." });
  if ((planilha.size ?? 0) > 3_000_000)
    return registrar({ ok: false, arquivo: planilha.filename, mensagem: "Planilha grande demais. Exporte só as próximas semanas." });

  const arquivo = await fetch(planilha.download_url!);
  if (!arquivo.ok) return registrar({ ok: false, arquivo: planilha.filename, mensagem: "Não foi possível baixar o anexo. Tente mandar de novo." });
  const bytes = new Uint8Array(await arquivo.arrayBuffer());

  try {
    const r = await aplicarImportacao(pousadaId, null, bytes);
    if (r.mapear)
      return registrar({ ok: false, arquivo: planilha.filename, mensagem: "Planilha de um formato novo. Importe esta planilha uma vez pela tela “Importar reservas” para dizer qual coluna é qual. Depois, o e-mail funciona sozinho." });
    return registrar({ ok: r.ok, arquivo: planilha.filename, mensagem: r.mensagem });
  } catch {
    return registrar({ ok: false, arquivo: planilha.filename, mensagem: "Não foi possível importar esta planilha. Tente pela tela “Importar reservas”." });
  }
}
