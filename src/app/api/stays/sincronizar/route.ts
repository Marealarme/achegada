import { supabaseServico } from "@/lib/supabase";
import { sincronizarStays } from "@/lib/stays/sincronizar";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Importação automática da Stays (cron da Vercel, de 30 em 30 minutos, ver vercel.json):
// todas as pousadas com a Stays conectada. Cada uma é independente: erro numa não para as outras.
export async function GET(req: Request) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo || req.headers.get("authorization") !== `Bearer ${segredo}`) return new Response("não autorizado", { status: 401 });
  const db = supabaseServico();
  const { data } = await db.from("pousada_segredos").select("pousada_id").not("stays_dominio", "is", null).not("stays_secret_cripto", "is", null);
  const resultado: { pousada: string; ok: boolean }[] = [];
  for (const p of (data ?? []) as { pousada_id: string }[]) {
    const r = await sincronizarStays(db, p.pousada_id).catch(() => ({ ok: false }));
    resultado.push({ pousada: p.pousada_id, ok: r.ok });
  }
  return Response.json({ pousadas: resultado.length, resultado });
}
