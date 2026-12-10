import "server-only";
import Stripe from "stripe";
import { supabaseServico } from "@/lib/supabase";

// Assinatura das pousadas via Stripe. O cartão fica guardado no Stripe (nunca no nosso banco).
// Variáveis da Vercel: STRIPE_SECRET_KEY (sk_live_… ou sk_test_…) e STRIPE_WEBHOOK_SECRET (whsec_…).

// Preço de fundador (decisão do Marcello, 13/11/2026): R$ 99/mês para as 10 primeiras pousadas, travado por 12 meses;
// depois, Completo a R$ 149/mês. Os dois incluem até 50 notas fiscais por mês, emitidas pela conta Gateway da Digisan.
export const PLANOS = {
  fundador: { nome: "Fundador", descricao: "Preço de lançamento, travado por 12 meses · até 50 notas fiscais/mês inclusas", valor: 9900 },
  completo: { nome: "Completo", descricao: "Qualquer tamanho de pousada · até 50 notas fiscais/mês inclusas", valor: 14900 },
} as const;
export const VAGAS_FUNDADOR = 10;
export const NOTAS_INCLUSAS = 50;
export const VALOR_NOTA_EXCEDENTE = 0.9;
export type Plano = keyof typeof PLANOS;
/** Adicional: notas fiscais automáticas (NFS-e pela Digisan da pousada). Mesmo valor em qualquer plano. */
export const ADICIONAL_NOTAS = { nome: "Notas fiscais automáticas", valor: 4900, lookup: "achegada_notas_mensal" } as const;
/** Adicional: lembrete do check-in pelo WhatsApp (número do A Chegada), até 300 mensagens/mês (decisão do Marcello, 10/12/2026). */
export const ADICIONAL_WHATSAPP = { nome: "Lembretes no WhatsApp", valor: 2900, lookup: "achegada_whatsapp_mensal", mensagens: 300 } as const;
export const DIAS_TESTE = 30;

export const stripeLigado = () => !!process.env.STRIPE_SECRET_KEY;
let cliente: Stripe | null = null;
export function stripe() {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error("Stripe não configurado.");
  cliente ??= new Stripe(process.env.STRIPE_SECRET_KEY);
  return cliente;
}

const ATIVAS = ["trialing", "active", "past_due", "unpaid", "paused"];
/** Quantas vagas de fundador ainda restam (pousadas com assinatura viva no plano Fundador contam). */
export async function vagasFundador(): Promise<number> {
  try {
    const { count, error } = await supabaseServico().from("pousadas").select("id", { count: "exact", head: true }).eq("plano", "fundador").in("assinatura_status", ATIVAS);
    if (error) return 0; // na dúvida, não promete vaga
    return Math.max(0, VAGAS_FUNDADOR - (count ?? 0));
  } catch {
    return 0; // sem banco (ex.: montagem local): não promete vaga
  }
}
/** Plano que uma nova assinatura recebe agora: Fundador enquanto houver vaga, depois Completo. Decidido no servidor. */
export async function planoDisponivel(): Promise<Plano> {
  return (await vagasFundador()) > 0 ? "fundador" : "completo";
}
export const reais = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Busca o preço do plano no Stripe pela "lookup key"; cria produto e preço na primeira vez. */
async function precoDoPlano(plano: Plano): Promise<string> {
  const s = stripe();
  const lookup = `achegada_${plano}_mensal`;
  const achados = await s.prices.list({ lookup_keys: [lookup], active: true, limit: 1 });
  if (achados.data[0]) return achados.data[0].id;
  const p = PLANOS[plano];
  const produto = await s.products.create({ name: `A Chegada · ${p.nome}`, description: `${p.descricao}. Check-in online e ficha FNRH automática.`, metadata: { app: "achegada", plano } });
  const preco = await s.prices.create({
    product: produto.id, currency: "brl", unit_amount: p.valor, recurring: { interval: "month" },
    lookup_key: lookup, nickname: `A Chegada ${p.nome} mensal`, metadata: { app: "achegada", plano },
  });
  return preco.id;
}

/** Preço do adicional de notas fiscais no Stripe (cria na primeira vez). */
async function precoAdicionalNotas(): Promise<string> {
  const s = stripe();
  const achados = await s.prices.list({ lookup_keys: [ADICIONAL_NOTAS.lookup], active: true, limit: 1 });
  if (achados.data[0]) return achados.data[0].id;
  const produto = await s.products.create({ name: `A Chegada · ${ADICIONAL_NOTAS.nome}`, description: "Emissão de NFS-e das reservas pelo A Chegada (a conta da Digisan é da pousada).", metadata: { app: "achegada", adicional: "notas" } });
  const preco = await s.prices.create({
    product: produto.id, currency: "brl", unit_amount: ADICIONAL_NOTAS.valor, recurring: { interval: "month" },
    lookup_key: ADICIONAL_NOTAS.lookup, nickname: "A Chegada notas fiscais mensal", metadata: { app: "achegada", adicional: "notas" },
  });
  return preco.id;
}

/** Preço do adicional de WhatsApp no Stripe (cria na primeira vez). */
async function precoAdicionalWhatsapp(): Promise<string> {
  const s = stripe();
  const achados = await s.prices.list({ lookup_keys: [ADICIONAL_WHATSAPP.lookup], active: true, limit: 1 });
  if (achados.data[0]) return achados.data[0].id;
  const produto = await s.products.create({ name: `A Chegada · ${ADICIONAL_WHATSAPP.nome}`, description: `Link do check-in online enviado sozinho pelo WhatsApp, até ${ADICIONAL_WHATSAPP.mensagens} mensagens por mês.`, metadata: { app: "achegada", adicional: "whatsapp" } });
  const preco = await s.prices.create({
    product: produto.id, currency: "brl", unit_amount: ADICIONAL_WHATSAPP.valor, recurring: { interval: "month" },
    lookup_key: ADICIONAL_WHATSAPP.lookup, nickname: "A Chegada WhatsApp mensal", metadata: { app: "achegada", adicional: "whatsapp" },
  });
  return preco.id;
}

/** Liga ou desliga o adicional de WhatsApp numa assinatura que já existe (proporcional na próxima fatura). */
export async function alterarAdicionalWhatsapp(subscriptionId: string, ligar: boolean) {
  const s = stripe();
  const sub = await s.subscriptions.retrieve(subscriptionId);
  const item = sub.items.data.find((i) => i.price?.lookup_key === ADICIONAL_WHATSAPP.lookup);
  if (ligar && !item) await s.subscriptionItems.create({ subscription: sub.id, price: await precoAdicionalWhatsapp(), quantity: 1, proration_behavior: "create_prorations" });
  if (!ligar && item) await s.subscriptionItems.del(item.id, { proration_behavior: "create_prorations" });
  await sincronizarAssinatura(await s.subscriptions.retrieve(subscriptionId));
}

/** Liga ou desliga o adicional de notas numa assinatura que já existe (a diferença entra proporcional na próxima fatura). */
export async function alterarAdicionalNotas(subscriptionId: string, ligar: boolean) {
  const s = stripe();
  const sub = await s.subscriptions.retrieve(subscriptionId);
  const item = sub.items.data.find((i) => i.price?.lookup_key === ADICIONAL_NOTAS.lookup);
  if (ligar && !item) await s.subscriptionItems.create({ subscription: sub.id, price: await precoAdicionalNotas(), quantity: 1, proration_behavior: "create_prorations" });
  if (!ligar && item) await s.subscriptionItems.del(item.id, { proration_behavior: "create_prorations" });
  await sincronizarAssinatura(await s.subscriptions.retrieve(subscriptionId));
}

/** Abre a página de pagamento do Stripe (cartão) com 30 dias grátis na primeira assinatura. */
export async function criarCheckout(args: { pousadaId: string; nomePousada: string; email: string; plano: Plano; notas: boolean; base: string; jaTeveTeste: boolean; customerId: string | null; fimTeste?: string | null }) {
  const s = stripe();
  let customer = args.customerId;
  if (!customer) {
    const c = await s.customers.create({ email: args.email, name: args.nomePousada, metadata: { app: "achegada", pousada_id: args.pousadaId } });
    customer = c.id;
    await supabaseServico().from("pousadas").update({ stripe_customer_id: customer }).eq("id", args.pousadaId);
  }
  const sessao = await s.checkout.sessions.create({
    mode: "subscription",
    customer,
    client_reference_id: args.pousadaId,
    line_items: [
      { price: await precoDoPlano(args.plano), quantity: 1 },
      ...(args.notas ? [{ price: await precoAdicionalNotas(), quantity: 1 }] : []),
    ],
    payment_method_collection: "always",
    subscription_data: {
      // teste liberado à mão (sem cartão): a cobrança só começa no fim desse teste
      ...(args.fimTeste && new Date(args.fimTeste).getTime() > Date.now() + 2 * 86400_000
        ? { trial_end: Math.floor(new Date(args.fimTeste).getTime() / 1000) }
        : args.jaTeveTeste ? {} : { trial_period_days: DIAS_TESTE }),
      metadata: { app: "achegada", pousada_id: args.pousadaId, plano: args.plano },
    },
    metadata: { app: "achegada", pousada_id: args.pousadaId },
    locale: "pt-BR",
    allow_promotion_codes: true,
    success_url: `${args.base}/painel/assinatura?ok=1`,
    cancel_url: `${args.base}/painel/assinatura`,
  });
  return sessao.url!;
}

/** Portal do Stripe: trocar cartão, ver faturas, cancelar. */
export async function portalCliente(customerId: string, base: string) {
  const p = await stripe().billingPortal.sessions.create({ customer: customerId, return_url: `${base}/painel/assinatura`, locale: "pt-BR" });
  return p.url;
}

/** Atualiza a pousada a partir de uma assinatura do Stripe (chamado pelo webhook). */
export async function sincronizarAssinatura(sub: Stripe.Subscription) {
  if (sub.metadata?.app && sub.metadata.app !== "achegada") return; // assinaturas de outros apps na mesma conta
  const db = supabaseServico();
  let pousadaId = sub.metadata?.pousada_id;
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  if (!pousadaId) {
    const { data } = await db.from("pousadas").select("id").eq("stripe_customer_id", customerId).maybeSingle();
    pousadaId = data?.id;
  }
  if (!pousadaId) return;
  const lookups = sub.items.data.map((i) => i.price?.lookup_key ?? "");
  const plano = (Object.keys(PLANOS) as Plano[]).find((p) => lookups.includes(`achegada_${p}_mensal`)) ?? sub.metadata?.plano ?? null;
  const notas = lookups.includes(ADICIONAL_NOTAS.lookup) && !["canceled", "incomplete_expired"].includes(sub.status);
  const whatsapp = lookups.includes(ADICIONAL_WHATSAPP.lookup) && !["canceled", "incomplete_expired"].includes(sub.status);
  const { data: atual } = await db.from("pousadas").select("assinatura_status").eq("id", pousadaId).maybeSingle();
  if (atual?.assinatura_status === "isenta") return;
  await db.from("pousadas").update({
    assinatura_status: sub.status,
    stripe_subscription_id: sub.id,
    stripe_customer_id: customerId,
    teste_ate: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
    plano,
    adicional_notas: notas,
    adicional_whatsapp: whatsapp,
    // sem o adicional, o envio pelo WhatsApp para sozinho
    ...(whatsapp ? {} : { lembrete_whatsapp: false }),
  }).eq("id", pousadaId);
}
