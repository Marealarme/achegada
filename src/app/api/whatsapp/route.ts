import { after } from "next/server";
import { supabaseServico } from "@/lib/supabase";
import { assinaturaValida, enviarTextoWhatsapp, remetentes } from "@/lib/whatsapp/meta";

export const dynamic = "force-dynamic";

// Aviso da Meta (webhook) do número do A Chegada. O número só ENVIA o link do check-in; quem responder recebe,
// no máximo uma vez a cada 6 h, o WhatsApp da pousada da reserva (ou um aviso genérico, se o telefone não for achado).

/** Verificação do webhook (a Meta chama uma vez ao configurar). */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const ok = u.searchParams.get("hub.mode") === "subscribe" && !!process.env.WHATSAPP_VERIFY && u.searchParams.get("hub.verify_token") === process.env.WHATSAPP_VERIFY;
  return ok ? new Response(u.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("não autorizado", { status: 403 });
}

export async function POST(req: Request) {
  const corpo = await req.text();
  if (!assinaturaValida(corpo, req.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET)) return new Response("assinatura inválida", { status: 401 });
  let payload: unknown;
  try { payload = JSON.parse(corpo); } catch { return new Response("ok"); }
  const quem = [...new Set(remetentes(payload).map((r) => r.de))];
  if (quem.length) after(() => responder(quem));
  return new Response("ok");
}

async function responder(numeros: string[]) {
  const db = supabaseServico();
  for (const numero of numeros) {
    const { data: ultima } = await db.from("whatsapp_respostas").select("respondido_em").eq("numero", numero).maybeSingle();
    if (ultima && Date.now() - Date.parse(ultima.respondido_em as string) < 6 * 3600e3) continue;
    // reserva mais recente com esse telefone (compara pelos últimos 8 dígitos: o card pode estar sem o 55 ou sem o 9)
    const fim = numero.slice(-8);
    const { data: res } = await db.from("reservas").select("pousada_id, pousadas(nome, whatsapp)")
      .ilike("telefone", `%${fim}`).is("cancelada_em", null).order("check_in", { ascending: false }).limit(1);
    const r = (res ?? [])[0] as unknown as { pousada_id: string; pousadas: { nome: string; whatsapp: string | null } | null } | undefined;
    const fone = (r?.pousadas?.whatsapp ?? "").replace(/\D/g, "");
    const texto = r?.pousadas
      ? `Olá! Este número só envia o link do check-in online e não recebe mensagens. Para falar com a ${r.pousadas.nome}${fone ? `, chame aqui: https://wa.me/${fone.startsWith("55") ? fone : "55" + fone}` : ", use o contato que veio na sua reserva"}.`
      : "Olá! Este número só envia o link do check-in online e não recebe mensagens. Para falar com a pousada, use o contato que veio na sua reserva.";
    const ok = (await enviarTextoWhatsapp(numero, texto)).ok;
    if (ok) await db.from("whatsapp_respostas").upsert({ numero, pousada_id: r?.pousada_id ?? null, respondido_em: new Date().toISOString() });
  }
}
