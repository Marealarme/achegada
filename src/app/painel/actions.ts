"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseEquipe, supabaseServico } from "@/lib/supabase";
import { ehOta } from "@/lib/hotellink";
import { CAMPOS, type Indices } from "@/lib/importacao";
import { aplicarImportacao, type ResultadoImportacao } from "@/lib/importarReservas";
export type { ResultadoImportacao };
import { cancelarReserva, checkinReserva, checkoutReserva, ErroFnrh } from "@/lib/fnrh/cliente";
import { lerMomentoEscolhido, registrarChegadaNoGoverno, registrarSaidaNoGoverno } from "@/lib/fnrh/saida";
import { processarEnvio } from "@/lib/fnrh/envio";

export async function criarReserva(_: string, form: FormData): Promise<string> {
  const db = await supabaseEquipe();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return "Sua sessão expirou. Entre de novo.";
  const { data: perfil } = await db.from("perfis").select("pousada_id").eq("user_id", auth.user.id).maybeSingle();
  if (!perfil) return "Seu usuário ainda não está ligado a uma pousada.";

  const titular = String(form.get("titular") ?? "").trim();
  const telefone = String(form.get("telefone") ?? "").trim();
  const unidade = String(form.get("unidade") ?? "");
  const checkIn = String(form.get("check_in") ?? "");
  const checkOut = String(form.get("check_out") ?? "");
  const adultos = Number(form.get("adultos") ?? 2);
  const criancas = Number(form.get("criancas") ?? 0);
  const cafe = String(form.get("cafe") ?? ""); // "" = padrão da pousada, "sim", "nao"

  if (titular.length < 3) return "Informe o nome do titular.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(checkOut) || checkOut <= checkIn)
    return "A data de check-out precisa ser depois do check-in.";
  if (!(adultos >= 1 && adultos <= 200) || !(criancas >= 0 && criancas <= 200)) return "Confira o número de hóspedes.";

  const { data, error } = await db
    .from("reservas")
    .insert({
      pousada_id: perfil.pousada_id,
      unidade_id: unidade || null,
      titular,
      telefone: telefone || null,
      check_in: checkIn,
      check_out: checkOut,
      adultos,
      criancas,
      ...(cafe === "sim" ? { cafe_incluso: true } : cafe === "nao" ? { cafe_incluso: false } : {}),
      token: randomBytes(12).toString("hex"),
      criado_por: auth.user.id,
    })
    .select("id")
    .single();
  if (error || !data) return "Não foi possível criar a reserva. Tente de novo.";

  revalidatePath("/painel");
  redirect(`/painel?r=${data.id}#r-${data.id}`);
}

/** Café da manhã da reserva: "sim", "nao" ou "" (volta ao padrão da pousada). */
export async function definirCafe(form: FormData) {
  const id = String(form.get("id") ?? "");
  const v = String(form.get("cafe") ?? "");
  const db = await supabaseEquipe(); // RLS: só reservas da própria pousada
  await db.from("reservas").update({ cafe_incluso: v === "sim" ? true : v === "nao" ? false : null }).eq("id", id);
  revalidatePath("/painel");
}

export async function marcarFnrh(form: FormData) {
  const id = String(form.get("id") ?? "");
  const db = await supabaseEquipe();
  await db.from("reservas").update({ fnrh_concluida: true }).eq("id", id);
  await db.from("hospedes_reserva").update({ status_fnrh: "concluido" }).eq("reserva_id", id);
  revalidatePath("/painel");
}

/** Chamado quando a recepção clica em "Enviar no WhatsApp" ou "Copiar mensagem". */
export async function marcarLinkEnviado(id: string) {
  const db = await supabaseEquipe();
  const { error } = await db.from("reservas").update({ link_enviado_em: new Date().toISOString() }).eq("id", id).is("link_enviado_em", null);
  if (!error) revalidatePath("/painel");
}

/** Corrige o WhatsApp do card. Aceita com ou sem DDI 55; guarda só os dígitos. */
export async function corrigirTelefone(id: string, valor: string): Promise<string> {
  const db = await supabaseEquipe();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return "Sua sessão expirou. Entre de novo.";
  const digitos = valor.replace(/\D/g, "");
  let fone: string;
  if (valor.trim().startsWith("+") && !digitos.startsWith("55")) {
    // estrangeiro: guarda com "+" e o código do país, para o WhatsApp não colocar 55 na frente
    if (digitos.length < 8 || digitos.length > 15) return "Confira o número estrangeiro: + código do país + número.";
    fone = "+" + digitos;
  } else {
    fone = digitos.length >= 12 && digitos.startsWith("55") ? digitos.slice(2) : digitos;
    if (fone.length !== 10 && fone.length !== 11)
      return "Confira o número: DDD + número, ex.: (11) 91234-5678. Estrangeiro: comece com + e o código do país.";
  }
  const { data, error } = await db.from("reservas").update({ telefone: fone }).eq("id", id).select("id");
  if (error || !data?.length) return "Não foi possível salvar. Tente de novo.";
  revalidatePath("/painel");
  return "";
}

// ---------- Fase 2: ficha FNRH automática ----------

/** O governo responde 400 "Situação: Cancelada" quando a ficha já foi cancelada (ex.: direto no site da FNRH). */
const jaCanceladaNoGoverno = (e: unknown) => e instanceof ErroFnrh && /situa[cç][aã]o:\s*cancelad/i.test(e.message);

/** Cancela no governo; se já estava cancelada lá, conta como sucesso. */
async function cancelarNoGoverno(pousadaId: string, fnrhReservaId: string) {
  try { await cancelarReserva(pousadaId, fnrhReservaId); }
  catch (e) { if (!jaCanceladaNoGoverno(e)) throw e; }
}

/** Confere (com as regras de segurança da equipe) que a reserva é da pousada de quem está logado. */
async function reservaDaEquipe(id: string) {
  const db = await supabaseEquipe();
  const { data } = await db.from("reservas").select("id, pousada_id, fnrh_reserva_id").eq("id", id).maybeSingle();
  return { db, reserva: data as { id: string; pousada_id: string; fnrh_reserva_id: string | null } | null };
}

export async function reenviarFnrh(form: FormData) {
  const { db, reserva } = await reservaDaEquipe(String(form.get("id") ?? ""));
  if (reserva) {
    const { data } = await db.from("reservas").select("checkin_em").eq("id", reserva.id).maybeSingle();
    await processarEnvio(reserva.id, data?.checkin_em ? new Date(data.checkin_em) : undefined);
    revalidatePath(`/painel/ficha/${reserva.id}`);
  }
  revalidatePath("/painel");
  revalidatePath("/painel/historico");
}

export async function registrarChegada(form: FormData) {
  const { db, reserva } = await reservaDaEquipe(String(form.get("id") ?? ""));
  if (!reserva) return;
  // data e hora escolhidas na ficha (opcional); sem escolha, o app decide (agora, ou 14h do dia da chegada se já passou)
  const escolhido = lerMomentoEscolhido(form.get("quando"));
  if (typeof escolhido === "string") {
    await db.from("reservas").update({ fnrh_erro: `Check-in não registrado: ${escolhido}` }).eq("id", reserva.id);
    revalidatePath(`/painel/ficha/${reserva.id}`);
    return;
  }
  const agora = escolhido ?? new Date();
  if (!reserva.fnrh_reserva_id) {
    // ficha ainda não foi ao governo: vai agora, completa, já com o check-in
    const envio = await processarEnvio(reserva.id, agora);
    // sem ficha na fila (hóspede ainda não preencheu ou integração desligada): guarda a chegada; a ficha vai completa quando ele preencher
    if (!envio.ok && /Não há ficha pendente|não configurada/.test(envio.erro ?? "")) await db.from("reservas").update({ checkin_em: agora.toISOString() }).eq("id", reserva.id);
    revalidatePath("/painel");
    return;
  }
  // chegada em dia que já passou vai com a data da chegada (14h); "check-in realizado" no governo não é erro
  const { data: ci } = await db.from("reservas").select("check_in").eq("id", reserva.id).maybeSingle();
  await registrarChegadaNoGoverno(db, { ...reserva, check_in: (ci?.check_in as string) ?? agora.toISOString().slice(0, 10) }, escolhido);
  revalidatePath("/painel");
  revalidatePath(`/painel/ficha/${reserva.id}`);
}

export async function registrarSaida(form: FormData) {
  const { db, reserva } = await reservaDaEquipe(String(form.get("id") ?? ""));
  if (!reserva?.fnrh_reserva_id) return;
  const { data } = await db.from("reservas").select("check_out, checkin_em").eq("id", reserva.id).maybeSingle();
  if (!data) return;
  const escolhido = lerMomentoEscolhido(form.get("quando"));
  if (typeof escolhido === "string") {
    await db.from("reservas").update({ fnrh_erro: `Check-out não registrado: ${escolhido}` }).eq("id", reserva.id);
    revalidatePath(`/painel/ficha/${reserva.id}`);
    return;
  }
  // sem data escolhida: estadia já encerrada vai com a data do check-out (meio-dia), não com a hora do clique
  await registrarSaidaNoGoverno(db, { ...reserva, check_out: data.check_out as string, checkin_em: (data.checkin_em as string | null) ?? null }, escolhido);
  revalidatePath("/painel");
  revalidatePath(`/painel/ficha/${reserva.id}`);
  revalidatePath("/painel/historico");
}

export async function cancelarFicha(form: FormData) {
  const { db, reserva } = await reservaDaEquipe(String(form.get("id") ?? ""));
  if (!reserva?.fnrh_reserva_id) return;
  try {
    await cancelarNoGoverno(reserva.pousada_id, reserva.fnrh_reserva_id);
    await db.from("reservas").update({
      fnrh_status: "nao_enviado", fnrh_reserva_id: null, fnrh_concluida: false, fnrh_enviado_em: null,
      fnrh_erro: `Ficha cancelada no governo em ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`,
    }).eq("id", reserva.id);
    await db.from("hospedes_reserva").update({ status_fnrh: "pendente" }).eq("reserva_id", reserva.id);
  } catch (e) {
    await db.from("reservas").update({ fnrh_erro: e instanceof ErroFnrh ? `Não foi possível cancelar: ${e.message}` : "Não foi possível cancelar." }).eq("id", reserva.id);
  }
  revalidatePath("/painel");
}

/**
 * Cancela o card da reserva: se a ficha já foi ao governo, cancela lá primeiro.
 * O card some da lista; o cadastro dos hóspedes (se já fizeram o check-in) continua guardado.
 */
export async function cancelarCard(form: FormData) {
  const id = String(form.get("id") ?? "");
  const db = await supabaseEquipe();
  const { data: auth } = await db.auth.getUser();
  const { data } = await db.from("reservas").select("id, pousada_id, fnrh_reserva_id, checkin_em").eq("id", id).maybeSingle();
  const reserva = data as { id: string; pousada_id: string; fnrh_reserva_id: string | null; checkin_em: string | null } | null;
  if (!reserva || !auth.user) return;
  if (reserva.checkin_em) {
    await db.from("reservas").update({ fnrh_erro: "Este hóspede já chegou: registre a saída em vez de cancelar." }).eq("id", reserva.id);
    revalidatePath("/painel");
    return;
  }
  if (reserva.fnrh_reserva_id) {
    try {
      await cancelarNoGoverno(reserva.pousada_id, reserva.fnrh_reserva_id);
    } catch (e) {
      await db.from("reservas").update({
        fnrh_erro: `A reserva não foi cancelada porque a ficha do governo não pôde ser cancelada: ${e instanceof ErroFnrh ? e.message : "sem resposta"}. Tente de novo.`,
      }).eq("id", reserva.id);
      revalidatePath("/painel");
      return;
    }
  }
  const { error } = await db.from("reservas").update({
    cancelada_em: new Date().toISOString(), cancelada_por: auth.user.id, fnrh_erro: null,
    ...(reserva.fnrh_reserva_id ? { fnrh_status: "nao_enviado", fnrh_reserva_id: null, fnrh_concluida: false } : {}),
  }).eq("id", reserva.id);
  if (error) {
    await db.from("reservas").update({ fnrh_erro: "Para cancelar reservas, rode a migração 0007 no Supabase." }).eq("id", reserva.id);
    revalidatePath("/painel");
    return;
  }
  // pacote da ficha que ainda não foi ao governo: não precisa mais ficar guardado
  await supabaseServico().from("fnrh_envios").delete().eq("reserva_id", reserva.id).eq("pousada_id", reserva.pousada_id);
  revalidatePath("/painel");
  redirect("/painel");
}

// ---------- Importação da planilha de reservas ----------

export async function importarReservas(_: ResultadoImportacao | null, form: FormData): Promise<ResultadoImportacao> {
  const equipe = await supabaseEquipe();
  const { data: auth } = await equipe.auth.getUser();
  if (!auth.user) return { ok: false, mensagem: "Sua sessão expirou. Entre de novo." };
  const { data: perfil } = await equipe.from("perfis").select("pousada_id").eq("user_id", auth.user.id).maybeSingle();
  if (!perfil) return { ok: false, mensagem: "Seu usuário ainda não está ligado a uma pousada." };

  const arquivo = form.get("arquivo");
  if (!(arquivo instanceof File) || arquivo.size === 0) return { ok: false, mensagem: "Escolha a planilha de reservas." };
  if (arquivo.size > 3_000_000) return { ok: false, mensagem: "Arquivo grande demais. Exporte só as próximas semanas." };

  return aplicarImportacao(perfil.pousada_id as string, auth.user.id, new Uint8Array(await arquivo.arrayBuffer()), {
    manual: form.get("mapear") === "1" ? Object.fromEntries(CAMPOS.map((c) => [c.id, String(form.get(`col_${c.id}`) ?? "")]).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)])) as Indices : undefined,
    refazer: form.get("refazer") === "1",
    passadas: form.get("passadas") === "on" || form.get("passadas") === "1",
  });
}

// ---------- Valor e nº da reserva para a nota fiscal (cards criados à mão) ----------

export type EstadoValorNota = { ok?: boolean; erro?: string; campo?: "valor" | "numero" };

/**
 * A equipe informa o valor total da estadia (e, se o card não veio do sistema, o nº da reserva) para poder emitir a nota.
 * Sem nº, o A Chegada cria um ("AC-…"), só para identificar a nota na Digisan.
 */
export async function salvarValorNota(_: EstadoValorNota, form: FormData): Promise<EstadoValorNota> {
  const db = await supabaseEquipe(); // RLS: só reservas da própria pousada
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return { erro: "Sua sessão expirou. Entre de novo." };
  const id = String(form.get("id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { erro: "Reserva inválida. Recarregue a página." };
  const bruto = String(form.get("valor") ?? "").replace(/[R$\s]/g, "");
  // aceita 2.580,00 / 2580,00 / 2580.00 / 2580
  const normal = bruto.includes(",") ? bruto.replace(/\./g, "").replace(",", ".") : bruto;
  const valor = Number(normal);
  if (!bruto || !Number.isFinite(valor) || valor <= 0 || valor > 1_000_000) return { erro: "Informe o valor total da estadia, ex.: 2.580,00.", campo: "valor" };
  const numero = String(form.get("numero") ?? "").trim().slice(0, 40);
  if (numero && !/^[A-Za-z0-9._\/-]{2,40}$/.test(numero)) return { erro: "Use só letras, números e - . / no nº da reserva.", campo: "numero" };

  const { data: atual } = await db.from("reservas").select("referencia_externa").eq("id", id).maybeSingle();
  if (!atual) return { erro: "Reserva não encontrada." };
  const ref = (atual as { referencia_externa: string | null }).referencia_externa;
  const temNumeroReal = !!ref && !ref.startsWith("PL-");
  const novoRef = temNumeroReal ? ref : numero || `AC-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;

  const { error } = await db.from("reservas").update({ valor_total: Math.round(valor * 100) / 100, referencia_externa: novoRef }).eq("id", id);
  if (error) return { erro: /duplicate|unique/i.test(error.message) ? "Já existe outra reserva com esse nº. Confira o número." : "Não foi possível salvar. Tente de novo.", campo: error && /duplicate|unique/i.test(error.message) ? "numero" : undefined };
  revalidatePath("/painel");
  revalidatePath("/painel/notas");
  return { ok: true };
}
