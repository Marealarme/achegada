import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dataCurta, primeiroNome } from "@/lib/util";
import { enviarLembreteWhatsapp, numeroWhatsapp, whatsappLigado } from "@/lib/whatsapp/meta";

// Lembretes automáticos por e-mail com o link do check-in online (rota /api/lembretes, de hora em hora).
// Até 3 e-mails por reserva, só das 9h às 21h (Brasília), e para quando o hóspede preenche ou a reserva é cancelada:
//   1º: a partir de 7 dias antes da chegada (ou assim que a reserva entra, se faltar menos);
//   2º: a partir de 3 dias antes, pelo menos 24 h depois do 1º;
//   3º: véspera, a partir das 18h, pelo menos 12 h depois do anterior.
// Cada pousada liga em Configurações (pousadas.lembrete_email). Remetente: LEMBRETE_DE (Vercel).

export const MAX_LEMBRETES = 3;
const HORA = 3600e3;

export type CandidatoLembrete = { check_in: string; lembretes_email: number; lembrete_email_em: string | null };

/** Data de hoje e hora atual em Brasília. */
export function agoraBrasilia(agora = Date.now()) {
  const d = new Date(agora - 3 * HORA);
  return { hoje: d.toISOString().slice(0, 10), hora: d.getUTCHours() };
}

const somaDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 24 * HORA).toISOString().slice(0, 10);

/** Decide se esta reserva deve receber um lembrete agora (função pura, testada em testes/lembretes.ts). */
export function deveLembrar(r: CandidatoLembrete, agora = Date.now()): boolean {
  const { hoje, hora } = agoraBrasilia(agora);
  if (hora < 9 || hora >= 21) return false;
  if (r.check_in < hoje || r.lembretes_email >= MAX_LEMBRETES) return false;
  const desde = r.lembrete_email_em ? agora - Date.parse(r.lembrete_email_em) : Infinity;
  if (r.lembretes_email === 0) return r.check_in <= somaDias(hoje, 7);
  if (r.lembretes_email === 1) return r.check_in <= somaDias(hoje, 3) && desde >= 24 * HORA;
  // 3º e último: véspera (ou o próprio dia, se a reserva entrou em cima da hora) depois das 18h
  return r.check_in <= somaDias(hoje, 1) && hora >= 18 && desde >= 12 * HORA;
}

export const emailValido = (e: string | null | undefined) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((e ?? "").trim());

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function montarEmail(d: { titular: string; pousada: string; unidade: string; check_in: string; check_out: string; link: string; whatsapp: string | null; logo: string | null; numero: number }) {
  const nome = primeiroNome(d.titular);
  const ultimo = d.numero >= MAX_LEMBRETES;
  const assunto = ultimo
    ? `Amanhã é a sua chegada na ${d.pousada}: falta o check-in online`
    : `Check-in online da sua reserva na ${d.pousada} (${dataCurta(d.check_in)})`;
  const fone = (d.whatsapp ?? "").replace(/\D/g, "");
  const wa = fone ? `https://wa.me/${fone.startsWith("55") ? fone : "55" + fone}` : null;
  const abertura = d.numero === 1
    ? `Sua reserva na <b>${esc(d.pousada)}</b> está confirmada: ${esc(d.unidade)}, de ${dataCurta(d.check_in)} a ${dataCurta(d.check_out)}.`
    : ultimo
      ? `Sua chegada na <b>${esc(d.pousada)}</b> está chegando (${dataCurta(d.check_in)}) e ainda falta o check-in online.`
      : `Passando para lembrar do check-in online da sua reserva na <b>${esc(d.pousada)}</b> (${dataCurta(d.check_in)} a ${dataCurta(d.check_out)}).`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#16302D">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:24px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;padding:28px">
${d.logo ? `<tr><td align="center" style="padding-bottom:16px"><img src="${esc(d.logo)}" alt="${esc(d.pousada)}" style="max-height:64px;max-width:200px"></td></tr>` : ""}
<tr><td style="font-size:16px;line-height:1.5">
<p style="margin:0 0 12px">Olá, ${esc(nome)}!</p>
<p style="margin:0 0 12px">${abertura}</p>
<p style="margin:0 0 20px">Para chegar sem fila, faça seu check-in online. Leva uns 3 minutos e vale para todos os hóspedes da reserva.</p>
<p style="margin:0 0 24px" align="center"><a href="${esc(d.link)}" style="display:inline-block;background:#16302D;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 28px;border-radius:8px">Fazer o check-in online</a></p>
<p style="margin:0 0 8px;font-size:13px;color:#555">Se o botão não abrir, copie este endereço no navegador:<br><a href="${esc(d.link)}" style="color:#16302D">${esc(d.link)}</a></p>
${wa ? `<p style="margin:16px 0 0;font-size:14px">Dúvidas? Fale com a pousada pelo <a href="${wa}" style="color:#16302D">WhatsApp</a>.</p>` : ""}
<p style="margin:16px 0 0;font-size:12px;color:#888">Se você já fez o check-in, pode ignorar este e-mail.</p>
</td></tr></table></td></tr></table></body></html>`;
  const texto = `Olá, ${nome}!\n\n${abertura.replace(/<[^>]+>/g, "")}\n\nFaça seu check-in online (uns 3 minutos): ${d.link}\n${wa ? `\nDúvidas? WhatsApp da pousada: ${wa}\n` : ""}\nSe você já fez o check-in, pode ignorar este e-mail.`;
  return { assunto, html, texto };
}

async function enviar(para: string, nomePousada: string, m: { assunto: string; html: string; texto: string }): Promise<boolean> {
  const chave = process.env.RESEND_API_KEY;
  if (!chave) return false;
  const endereco = process.env.LEMBRETE_DE || "checkin@mail.innexperts.com.br";
  const nomeLimpo = nomePousada.replace(/["<>]/g, "").slice(0, 60);
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `${nomeLimpo} <${endereco}>`, to: [para], subject: m.assunto, html: m.html, text: m.texto }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) console.warn("[lembretes] Resend recusou:", r.status, (await r.text()).slice(0, 300));
    return r.ok;
  } catch (e) {
    console.warn("[lembretes] falhou:", e instanceof Error ? e.message : e);
    return false;
  }
}

type Linha = {
  id: string; pousada_id: string; titular: string; email: string | null; check_in: string; check_out: string; token: string;
  lembretes_email: number; lembrete_email_em: string | null; link_enviado_em: string | null;
  unidades: { nome: string } | null; pre_chegadas: { id: string }[] | { id: string } | null;
};

/** Manda os lembretes devidos agora. Devolve quantos saíram e quantos falharam. */
export async function enviarLembretes(db: SupabaseClient, base: string, agora = Date.now()) {
  const { hoje, hora } = agoraBrasilia(agora);
  if (hora < 9 || hora >= 21) return { enviados: 0, falhas: 0, fora: true };
  const { data: pousadas } = await db.from("pousadas").select("id, nome, whatsapp, logo_url, assinatura_status").eq("lembrete_email", true);
  const ativas = (pousadas ?? []).filter((p) => ["isenta", "trialing", "active"].includes(String(p.assinatura_status)));
  let enviados = 0, falhas = 0;
  for (const p of ativas) {
    const { data } = await db.from("reservas")
      .select("id, pousada_id, titular, email, check_in, check_out, token, lembretes_email, lembrete_email_em, link_enviado_em, unidades(nome), pre_chegadas(id)")
      .eq("pousada_id", p.id).is("cancelada_em", null).is("descartada_em", null).is("checkin_em", null)
      .not("email", "is", null).lt("lembretes_email", MAX_LEMBRETES)
      .gte("check_in", hoje).lte("check_in", somaDias(hoje, 7)).limit(300);
    for (const r of (data ?? []) as unknown as Linha[]) {
      const jaFez = Array.isArray(r.pre_chegadas) ? r.pre_chegadas.length > 0 : !!r.pre_chegadas;
      if (jaFez || !emailValido(r.email) || !deveLembrar(r, agora)) continue;
      const numero = r.lembretes_email + 1;
      // marca antes de enviar: se duas rodadas se cruzarem, só uma manda (a outra não acha a linha com o número antigo)
      const { data: marcada } = await db.from("reservas")
        .update({ lembretes_email: numero, lembrete_email_em: new Date(agora).toISOString(), ...(r.link_enviado_em ? {} : { link_enviado_em: new Date(agora).toISOString() }) })
        .eq("id", r.id).eq("lembretes_email", r.lembretes_email).select("id");
      if (!marcada?.length) continue;
      const m = montarEmail({
        titular: r.titular, pousada: p.nome as string, unidade: r.unidades?.nome ?? "sua acomodação", check_in: r.check_in, check_out: r.check_out,
        link: `${base}/c/${r.token}`, whatsapp: (p.whatsapp as string | null) ?? null, logo: (p.logo_url as string | null) ?? null, numero,
      });
      if (await enviar(r.email!.trim(), p.nome as string, m)) enviados++;
      else {
        falhas++;
        // não saiu: devolve o número para tentar de novo na próxima rodada
        await db.from("reservas").update({ lembretes_email: r.lembretes_email, lembrete_email_em: r.lembrete_email_em, link_enviado_em: r.link_enviado_em }).eq("id", r.id);
      }
    }
  }
  return { enviados, falhas, fora: false };
}

type LinhaWa = {
  id: string; titular: string; telefone: string | null; check_in: string; token: string;
  lembretes_whatsapp: number; lembrete_whatsapp_em: string | null; link_enviado_em: string | null;
  pre_chegadas: { id: string }[] | { id: string } | null;
};

/**
 * Lembretes pelo WhatsApp (número único do A Chegada, modelo aprovado pela Meta), no mesmo calendário do e-mail.
 * Só para pousadas com o adicional contratado (adicional_whatsapp, ou isenta) e o envio ligado (lembrete_whatsapp).
 */
export async function enviarLembretesWhatsapp(db: SupabaseClient, base: string, agora = Date.now()) {
  const { hoje, hora } = agoraBrasilia(agora);
  if (!whatsappLigado() || hora < 9 || hora >= 21) return { enviados: 0, falhas: 0, fora: true };
  const { data: pousadas } = await db.from("pousadas").select("id, nome, assinatura_status, adicional_whatsapp").eq("lembrete_whatsapp", true);
  const ativas = (pousadas ?? []).filter((p) => p.assinatura_status === "isenta" || (p.adicional_whatsapp && ["trialing", "active"].includes(String(p.assinatura_status))));
  let enviados = 0, falhas = 0;
  for (const p of ativas) {
    const { data } = await db.from("reservas")
      .select("id, titular, telefone, check_in, token, lembretes_whatsapp, lembrete_whatsapp_em, link_enviado_em, pre_chegadas(id)")
      .eq("pousada_id", p.id).is("cancelada_em", null).is("descartada_em", null).is("checkin_em", null)
      .not("telefone", "is", null).lt("lembretes_whatsapp", MAX_LEMBRETES)
      .gte("check_in", hoje).lte("check_in", somaDias(hoje, 7)).limit(300);
    for (const r of (data ?? []) as unknown as LinhaWa[]) {
      const jaFez = Array.isArray(r.pre_chegadas) ? r.pre_chegadas.length > 0 : !!r.pre_chegadas;
      const para = numeroWhatsapp(r.telefone);
      if (jaFez || !para || !deveLembrar({ check_in: r.check_in, lembretes_email: r.lembretes_whatsapp, lembrete_email_em: r.lembrete_whatsapp_em }, agora)) continue;
      const numero = r.lembretes_whatsapp + 1, quando = new Date(agora).toISOString();
      const { data: marcada } = await db.from("reservas")
        .update({ lembretes_whatsapp: numero, lembrete_whatsapp_em: quando, ...(r.link_enviado_em ? {} : { link_enviado_em: quando }) })
        .eq("id", r.id).eq("lembretes_whatsapp", r.lembretes_whatsapp).select("id");
      if (!marcada?.length) continue;
      const res = await enviarLembreteWhatsapp(para, { nome: primeiroNome(r.titular), pousada: p.nome as string, data: dataCurta(r.check_in), link: `${base}/c/${r.token}` });
      if (res.ok) enviados++;
      else {
        falhas++;
        await db.from("reservas").update({ lembretes_whatsapp: r.lembretes_whatsapp, lembrete_whatsapp_em: r.lembrete_whatsapp_em, link_enviado_em: r.link_enviado_em }).eq("id", r.id);
      }
    }
  }
  return { enviados, falhas, fora: false };
}
