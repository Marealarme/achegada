import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkinReserva, checkoutReserva, ErroFnrh } from "./cliente";

export type ReservaSaida = { id: string; pousada_id: string; fnrh_reserva_id: string | null; check_out: string; checkin_em: string | null };

/**
 * Hora do check-out que vai ao governo: estadia que já terminou → meio-dia do dia da saída (horário de Brasília);
 * saída hoje ou depois → agora. Nunca antes da chegada registrada.
 */
export function momentoSaida(r: Pick<ReservaSaida, "check_out" | "checkin_em">): Date {
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  let quando = r.check_out < hoje ? new Date(`${r.check_out}T12:00:00-03:00`) : new Date();
  if (r.checkin_em && quando.getTime() <= new Date(r.checkin_em).getTime()) quando = new Date(new Date(r.checkin_em).getTime() + 60_000);
  if (quando.getTime() > Date.now()) quando = new Date();
  return quando;
}

/** Registra a saída no governo e no card. Devolve true se o governo aceitou. */
export async function registrarSaidaNoGoverno(db: SupabaseClient, r: ReservaSaida): Promise<boolean> {
  if (!r.fnrh_reserva_id) return false;
  const quando = momentoSaida(r);
  try {
    await checkoutReserva(r.pousada_id, r.fnrh_reserva_id, quando);
    await db.from("reservas").update({ checkout_em: quando.toISOString(), fnrh_erro: null }).eq("id", r.id);
    return true;
  } catch (e) {
    await db.from("reservas").update({ fnrh_erro: e instanceof ErroFnrh ? `Check-out não registrado: ${e.message}` : "Check-out não registrado." }).eq("id", r.id);
    return false;
  }
}

/** Hora da chegada que vai ao governo: chegada em dia que já passou → 14h daquele dia (horário de Brasília); hoje → agora. */
export function momentoChegada(checkIn: string): Date {
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  return checkIn < hoje ? new Date(`${checkIn}T14:00:00-03:00`) : new Date();
}

/**
 * Ficha que foi ao governo como pré-check-in (ninguém marcou a chegada) e cuja estadia já começou:
 * registra o check-in com a data da chegada. "Check-in realizado" na resposta = já estava feito lá.
 */
export async function registrarChegadaNoGoverno(db: SupabaseClient, r: { id: string; pousada_id: string; fnrh_reserva_id: string | null; check_in: string }): Promise<boolean> {
  if (!r.fnrh_reserva_id) return false;
  const quando = momentoChegada(r.check_in);
  try {
    await checkinReserva(r.pousada_id, r.fnrh_reserva_id, quando);
  } catch (e) {
    if (!(e instanceof ErroFnrh && /check-in realizado/i.test(e.message))) {
      await db.from("reservas").update({ fnrh_erro: e instanceof ErroFnrh ? `Check-in não registrado: ${e.message}` : "Check-in não registrado." }).eq("id", r.id);
      return false;
    }
  }
  await db.from("reservas").update({ checkin_em: quando.toISOString(), fnrh_erro: null }).eq("id", r.id);
  return true;
}
