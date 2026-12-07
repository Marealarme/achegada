import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReservaHL } from "@/lib/hotellink";
import { aplicarReservas, type ResultadoImportacao } from "@/lib/importarReservas";
import { credenciaisStays, ErroStays, listarReservas, obterCliente, obterListing, type ClienteStays, type CredStays, type ReservaStays } from "./cliente";

const telefoneDe = (p?: { iso?: string; num?: string }[]) => {
  const t = (p ?? []).map((x) => x.iso || x.num || "").find((x) => x.replace(/\D/g, "").length >= 10) ?? "";
  return t.trim();
};

/** Converte uma reserva da Stays no mesmo formato da planilha (o importador é um só). */
export function paraReserva(r: ReservaStays, cliente: ClienteStays | null, chale: string): ReservaHL {
  const principal = r.guestsDetails?.list?.find((g) => g.primary) ?? r.guestsDetails?.list?.[0];
  const nome = (cliente?.name || [cliente?.fName, cliente?.lName].filter(Boolean).join(" ") || principal?.name || "").trim();
  const canal = (r.partner?.name ?? "").trim();
  const tipo = (r.type ?? "").toLowerCase();
  // booked = reserva confirmada; contract = contrato (estadia longa); reserved = pré-reserva (ainda sem pagamento: não vira ficha
  // nem recebe link; quando a Stays confirmar, entra na próxima rodada); canceled = cancelada
  const status = /cancel/.test(tipo) ? "Cancelada" : tipo === "reserved" ? "Pré-reserva" : "Confirmada";
  return {
    referencia: r.id,                                   // código da Stays (ex.: CJ01G), o mesmo que a equipe vê lá
    otaReferencia: r.partnerCode ?? "",
    titular: nome,                                      // vazio = mantém o nome do card (o importador põe "Hóspede" só em card novo)
    telefone: telefoneDe(cliente?.phones) || telefoneDe(principal?.phones),
    email: (cliente?.email || principal?.email || "").trim(),
    origem: canal || "Direta (Stays)",
    checkIn: r.checkInDate.slice(0, 10),
    checkOut: r.checkOutDate.slice(0, 10),
    status,
    quarto: chale,
    adultos: Math.max(1, Number(r.guestsDetails?.adults ?? r.guests ?? 1) || 1),
    criancas: Math.max(0, Number(r.guestsDetails?.children ?? 0) + Number(r.guestsDetails?.infants ?? 0)),
    valorTotal: typeof r.price?._f_total === "number" ? r.price._f_total : null,
    valorPago: typeof r.stats?._f_totalPaid === "number" ? r.stats._f_totalPaid : null,
  };
}

/** Busca as reservas da Stays (de ontem a +60 dias) e grava pelo importador. Guarda o resultado em stays_ultima_sinc. */
export async function sincronizarStays(db: SupabaseClient, pousadaId: string, autorId: string | null = null, cred?: CredStays | null): Promise<ResultadoImportacao> {
  const c = cred ?? (await credenciaisStays(db, pousadaId));
  if (!c) return { ok: false, mensagem: "A Stays ainda não está conectada nesta pousada." };
  let resultado: ResultadoImportacao;
  try {
    const hoje = Date.now() - 3 * 3600e3;
    const lista = await listarReservas(c, new Date(hoje - 864e5), new Date(hoje + 60 * 864e5));
    // dados do hóspede: só para reserva nova ou que ainda está sem telefone (as outras já estão no A Chegada).
    // Assim a rodada de 30 em 30 min faz poucas consultas à Stays.
    const refs = lista.map((r) => r.id).filter(Boolean);
    const { data: jaTem } = refs.length
      ? await db.from("reservas").select("referencia_externa, telefone").eq("pousada_id", pousadaId).in("referencia_externa", refs)
      : { data: [] as { referencia_externa: string; telefone: string | null }[] };
    const completas = new Set((jaTem ?? []).filter((x) => (x.telefone ?? "").replace(/\D/g, "").length >= 10).map((x) => x.referencia_externa as string));
    // nome do chalé e dados do hóspede: uma consulta por chalé/cliente diferente (guardadas nesta rodada)
    const chales = new Map<string, string>(), clientes = new Map<string, ClienteStays | null>();
    for (const r of lista) {
      if (r._idlisting && !chales.has(r._idlisting)) {
        const l = await obterListing(c, r._idlisting).catch(() => null);
        chales.set(r._idlisting, (l?.internalName || l?._mstitle?.pt_BR || l?.id || "").trim());
      }
      if (r._idclient && !clientes.has(r._idclient) && !completas.has(r.id) && /^(booked|contract)$/i.test(r.type ?? "")) clientes.set(r._idclient, await obterCliente(c, r._idclient).catch(() => null));
    }
    const reservas = lista.filter((r) => r.id && r.checkInDate && r.checkOutDate)
      .map((r) => paraReserva(r, r._idclient ? clientes.get(r._idclient) ?? null : null, r._idlisting ? chales.get(r._idlisting) ?? "" : ""));
    resultado = reservas.length
      ? await aplicarReservas(pousadaId, autorId, reservas, {}, { fonte: "A Stays" })
      : { ok: true, mensagem: "Nenhuma reserva na Stays de ontem até os próximos 60 dias." };
  } catch (e) {
    resultado = { ok: false, mensagem: e instanceof ErroStays ? e.message : "Não foi possível buscar as reservas na Stays agora." };
  }
  await db.from("pousada_segredos").update({ stays_ultima_sinc: { em: new Date().toISOString(), ok: resultado.ok, mensagem: resultado.mensagem.slice(0, 500) } }).eq("pousada_id", pousadaId);
  return resultado;
}
