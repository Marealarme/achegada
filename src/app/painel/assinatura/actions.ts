"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { sessaoEquipe } from "@/lib/sessao";
import { supabaseServico } from "@/lib/supabase";
import { alterarAdicionalNotas, alterarAdicionalWhatsapp, criarCheckout, planoDisponivel, portalCliente, stripeLigado } from "@/lib/assinatura";
import { revalidatePath } from "next/cache";

async function base() {
  const h = await headers();
  return process.env.NEXT_PUBLIC_SITE_URL ?? `https://${h.get("host")}`;
}

export async function assinar(form: FormData) {
  const s = await sessaoEquipe();
  if (s.perfil.papel !== "dono" || !stripeLigado()) redirect("/painel/assinatura");
  void form;
  const plano = await planoDisponivel(); // nunca confia no plano vindo da tela
  const { data: p } = await supabaseServico().from("pousadas").select("stripe_customer_id, stripe_subscription_id, teste_ate").eq("id", s.pousada.id).single();
  let url: string;
  try {
    url = await criarCheckout({
      pousadaId: s.pousada.id, nomePousada: s.pousada.nome, email: s.email, plano, notas: false, base: await base(),
      jaTeveTeste: !!(p?.stripe_subscription_id || p?.teste_ate), customerId: p?.stripe_customer_id ?? null,
      fimTeste: !p?.stripe_subscription_id ? p?.teste_ate ?? null : null,
    });
  } catch (e) {
    // mostra o motivo na tela em vez da página de erro genérica
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[Stripe] checkout", msg);
    redirect(`/painel/assinatura?erro=${encodeURIComponent(msg.slice(0, 300))}`);
  }
  redirect(url);
}

export async function gerenciar() {
  const s = await sessaoEquipe();
  if (s.perfil.papel !== "dono" || !stripeLigado()) redirect("/painel/assinatura");
  const { data: p } = await supabaseServico().from("pousadas").select("stripe_customer_id").eq("id", s.pousada.id).single();
  if (!p?.stripe_customer_id) redirect("/painel/assinatura");
  let url: string;
  try { url = await portalCliente(p.stripe_customer_id, await base()); }
  catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[Stripe] portal", msg);
    redirect(`/painel/assinatura?erro=${encodeURIComponent(msg.slice(0, 300))}`);
  }
  redirect(url);
}

/** Liga ou desliga o adicional "Notas fiscais automáticas" numa assinatura que já existe. */
export async function alterarNotas(form: FormData) {
  const s = await sessaoEquipe();
  if (s.perfil.papel !== "dono" || !stripeLigado()) redirect("/painel/assinatura");
  const ligar = form.get("ligar") === "1";
  const { data: p } = await supabaseServico().from("pousadas").select("stripe_subscription_id").eq("id", s.pousada.id).single();
  if (!p?.stripe_subscription_id) redirect("/painel/assinatura");
  try { await alterarAdicionalNotas(p.stripe_subscription_id, ligar); }
  catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[Stripe] adicional notas", msg);
    redirect(`/painel/assinatura?erro=${encodeURIComponent(msg.slice(0, 300))}`);
  }
  revalidatePath("/painel", "layout");
  redirect(`/painel/assinatura?notas=${ligar ? "on" : "off"}`);
}

/** Liga ou desliga o adicional "Lembretes no WhatsApp" numa assinatura que já existe. */
export async function alterarWhatsapp(form: FormData) {
  const s = await sessaoEquipe();
  if (s.perfil.papel !== "dono" || !stripeLigado()) redirect("/painel/assinatura");
  const ligar = form.get("ligar") === "1";
  const { data: p } = await supabaseServico().from("pousadas").select("stripe_subscription_id").eq("id", s.pousada.id).single();
  if (!p?.stripe_subscription_id) redirect("/painel/assinatura");
  try { await alterarAdicionalWhatsapp(p.stripe_subscription_id, ligar); }
  catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[Stripe] adicional whatsapp", msg);
    redirect(`/painel/assinatura?erro=${encodeURIComponent(msg.slice(0, 300))}`);
  }
  revalidatePath("/painel", "layout");
  redirect(`/painel/assinatura?whatsapp=${ligar ? "on" : "off"}`);
}
