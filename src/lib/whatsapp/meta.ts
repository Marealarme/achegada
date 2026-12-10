import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// WhatsApp Cloud API (direto na Meta) do número único do A Chegada: (19) 99784-0050, conta "A Chegada" no portfólio Inn Experts.
// Variáveis (Vercel): WHATSAPP_TOKEN (usuário do sistema, permanente), WHATSAPP_PHONE_ID, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY,
// WHATSAPP_MODELO (nome do modelo aprovado; padrão "lembrete_checkin").
const VERSAO = "v21.0";

export const whatsappLigado = () => !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);

/** Telefone do card → número internacional só com dígitos (Brasil ganha 55). Devolve null se não parecer celular válido. */
export function numeroWhatsapp(telefone: string | null | undefined): string | null {
  const bruto = (telefone ?? "").trim();
  const d = bruto.replace(/\D/g, "");
  if (!d) return null;
  if (bruto.startsWith("+") || d.startsWith("55")) return d.length >= 11 && d.length <= 15 ? d : null;
  return d.length === 10 || d.length === 11 ? `55${d}` : null;
}

/** Cabeçalho X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(corpo, segredo do app). */
export function assinaturaValida(corpo: string, cabecalho: string | null, segredo: string | undefined): boolean {
  if (!segredo || !cabecalho?.startsWith("sha256=")) return false;
  const esperado = createHmac("sha256", segredo).update(corpo, "utf8").digest("hex");
  const recebido = cabecalho.slice(7);
  return recebido.length === esperado.length && timingSafeEqual(Buffer.from(recebido), Buffer.from(esperado));
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Quem escreveu para o número (só mensagens, não avisos de entrega). */
export function remetentes(payload: unknown): { de: string; wamid: string }[] {
  const saida: { de: string; wamid: string }[] = [];
  for (const e of lista(obj(payload).entry)) for (const c of lista(obj(e).changes))
    for (const m of lista(obj(obj(obj(c).value)).messages)) {
      const de = String(obj(m).from ?? ""), wamid = String(obj(m).id ?? "");
      if (de && wamid) saida.push({ de, wamid });
    }
  return saida;
}

async function chamar(corpo: Obj): Promise<{ ok: boolean; erro?: string }> {
  try {
    const r = await fetch(`https://graph.facebook.com/${VERSAO}/${process.env.WHATSAPP_PHONE_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...corpo }),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok) return { ok: true };
    const t = (await r.text()).slice(0, 400);
    console.warn("[whatsapp] Meta recusou:", r.status, t);
    return { ok: false, erro: t };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Lembrete do check-in (modelo aprovado pela Meta, categoria utilidade). Texto do modelo, em pt_BR:
 * "Olá, {{1}}! Aqui é da {{2}}. Para agilizar sua chegada em {{3}}, faça o check-in online de todos os hóspedes
 *  da reserva: {{4}} Leva cerca de 3 minutos. Se já fez, pode desconsiderar esta mensagem."
 */
export function enviarLembreteWhatsapp(para: string, v: { nome: string; pousada: string; data: string; link: string }) {
  return chamar({
    to: para, type: "template",
    template: {
      name: process.env.WHATSAPP_MODELO || "lembrete_checkin", language: { code: "pt_BR" },
      components: [{ type: "body", parameters: [v.nome, v.pousada, v.data, v.link].map((text) => ({ type: "text", text: text.slice(0, 200) })) }],
    },
  });
}

/** Texto livre (só dentro das 24 h depois que a pessoa escreveu): usado na resposta automática. */
export function enviarTextoWhatsapp(para: string, texto: string) {
  return chamar({ to: para, type: "text", text: { body: texto.slice(0, 4000), preview_url: false } });
}
