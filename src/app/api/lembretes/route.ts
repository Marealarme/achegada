import { supabaseServico } from "@/lib/supabase";
import { enviarLembretes, enviarLembretesWhatsapp } from "@/lib/lembretes";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Lembretes automáticos por e-mail com o link do check-in online (cron da Vercel, de hora em hora, ver vercel.json).
// Só as pousadas que ligaram em Configurações; só das 9h às 21h (Brasília). Regras em src/lib/lembretes.ts.
export async function GET(req: Request) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo || req.headers.get("authorization") !== `Bearer ${segredo}`) return new Response("não autorizado", { status: 401 });
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? `https://${new URL(req.url).host}`;
  const db = supabaseServico();
  const email = await enviarLembretes(db, base);
  const whatsapp = await enviarLembretesWhatsapp(db, base).catch((e) => ({ erro: String(e) }));
  return Response.json({ email, whatsapp });
}
