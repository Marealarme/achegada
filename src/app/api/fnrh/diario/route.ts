import { supabaseServico } from "@/lib/supabase";
import { processarEnvio } from "@/lib/fnrh/envio";
import { horaValida, momentoChegadaAutomatica, momentoSaidaAutomatica, registrarChegadaNoGoverno, registrarSaidaNoGoverno, type ReservaSaida } from "@/lib/fnrh/saida";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Rotina automática das 23h30 (cron da Vercel, ver vercel.json): fichas que ainda estão guardadas e cuja chegada
// é hoje ou já passou vão ao governo para não ficarem sem registro. Sem a chegada marcada, vão como pré-check-in
// pendente (o governo não aceita motivo/transporte nessa situação); com a chegada marcada, vão completas.
export async function GET(req: Request) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo || req.headers.get("authorization") !== `Bearer ${segredo}`) return new Response("não autorizado", { status: 401 });
  const db = supabaseServico();
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const { data: fila } = await db.from("fnrh_envios").select("reserva_id").not("payload", "is", null);
  const ids = (fila ?? []).map((f) => f.reserva_id as string);
  const { data: candidatas } = !ids.length ? { data: [] } : await db.from("reservas").select("id, checkin_em, fnrh_status, fnrh_erro")
    .in("id", ids).is("fnrh_reserva_id", null).is("cancelada_em", null).is("descartada_em", null).lte("check_in", hoje);
  // erro de dados fica para a equipe corrigir; quando o governo só não respondeu a tempo, tenta de novo sozinho
  const reservas = ((candidatas ?? []) as { id: string; checkin_em: string | null; fnrh_status: string | null; fnrh_erro: string | null }[])
    .filter((r) => r.fnrh_status !== "erro" || /não respondeu|timeout|tempo esgotado|indispon/i.test(r.fnrh_erro ?? ""));
  let ok = 0, falhas = 0;
  for (const r of reservas) {
    const res = await processarEnvio(r.id, r.checkin_em ? new Date(r.checkin_em) : undefined);
    if (res.ok) ok++; else falhas++;
  }

  // horário de check-in e check-out de cada pousada (migração 0023; sem as colunas, 15h e 12h)
  const { data: horarios, error: semHorario } = await db.from("pousadas").select("id, hora_checkin, hora_checkout");
  const hora = new Map(((semHorario ? [] : horarios) ?? []).map((p) => [p.id as string, { entra: horaValida(p.hora_checkin, "15:00"), sai: horaValida(p.hora_checkout, "12:00") }]));
  const horaDe = (pousadaId: string) => hora.get(pousadaId) ?? { entra: "15:00", sai: "12:00" };

  // chegada automática: ficha que foi ao governo como pré-check-in e cuja chegada é hoje ou já passou
  // (ninguém clicou "Hóspede chegou"). Vai com o dia da chegada, no horário de check-in da pousada.
  // Quem ficou como "No-show" no sistema de reservas (importação) não recebe chegada automática.
  const { error: semStatus } = await db.from("reservas").select("status_sistema").limit(1);
  const { data: chegando } = await db.from("reservas").select(semStatus ? "id, pousada_id, fnrh_reserva_id, check_in" : "id, pousada_id, fnrh_reserva_id, check_in, status_sistema")
    .not("fnrh_reserva_id", "is", null).is("checkin_em", null).is("cancelada_em", null).is("descartada_em", null).lte("check_in", hoje).limit(200);
  let chegadas = 0, noShows = 0;
  for (const r of (chegando ?? []) as unknown as { id: string; pousada_id: string; fnrh_reserva_id: string; check_in: string; status_sistema?: string | null }[]) {
    if (/no.?show/i.test(r.status_sistema ?? "")) { noShows++; continue; }
    if (await registrarChegadaNoGoverno(db, r, momentoChegadaAutomatica(r.check_in, horaDe(r.pousada_id).entra))) chegadas++;
  }

  // saída automática: quem já foi ao governo com a chegada registrada e cuja saída é hoje ou já passou
  // (se a equipe não clicou "Hóspede saiu"). Vai com o dia da saída, no horário de check-out da pousada.
  const { data: saindo } = await db.from("reservas").select("id, pousada_id, fnrh_reserva_id, check_out, checkin_em")
    .not("fnrh_reserva_id", "is", null).not("checkin_em", "is", null).is("checkout_em", null).is("cancelada_em", null).lte("check_out", hoje).limit(200);
  let saidas = 0, saidasFalha = 0;
  for (const r of (saindo ?? []) as ReservaSaida[]) {
    if (await registrarSaidaNoGoverno(db, r, momentoSaidaAutomatica(r, horaDe(r.pousada_id).sai))) saidas++; else saidasFalha++;
  }
  return Response.json({ enviados: ok, falhas, chegadas, noShows, saidas, saidasFalha });
}
