import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decifrar } from "@/lib/cripto";

// Chave da API Digisan de cada pousada: fica criptografada em pousada_segredos.digisan_chave_cripto
// (a chave de criptografia CRIPTO_CHAVE só existe no servidor). Nunca vai ao navegador.
// Compatibilidade: a pousada-piloto (slug FNRH_POUSADA_PILOTO, padrão "lua") pode usar a variável DIGISAN_API_KEY
// enquanto não cadastrar a chave pela tela. Nenhuma outra pousada usa essa variável.

export type ChaveDigisan = { chave: string; origem: "pousada" | "servidor" | "gateway" };

export async function chaveDigisan(db: SupabaseClient, pousadaId: string): Promise<ChaveDigisan | null> {
  const { data: seg } = await db.from("pousada_segredos").select("digisan_chave_cripto").eq("pousada_id", pousadaId).maybeSingle();
  const propria = decifrar((seg as { digisan_chave_cripto?: string | null } | null)?.digisan_chave_cripto);
  if (propria) return { chave: propria, origem: "pousada" };
  const { data: p } = await db.from("pousadas").select("slug").eq("id", pousadaId).maybeSingle();
  if (process.env.DIGISAN_API_KEY && p?.slug === (process.env.FNRH_POUSADA_PILOTO ?? "lua")) return { chave: process.env.DIGISAN_API_KEY, origem: "servidor" };
  // Conta Gateway da Inn Experts (notas inclusas no plano): vale para toda pousada sem chave própria.
  // A variável DIGISAN_GATEWAY_KEY liga o Gateway. A conta Gateway é a mesma conta Digisan da Inn Expert
  // (a da chave DIGISAN_API_KEY, que já emite as notas da piloto), então essa chave é usada primeiro;
  // a DIGISAN_GATEWAY_KEY guardada antes era recusada pela Digisan (401).
  if (process.env.DIGISAN_GATEWAY_KEY) {
    const chave = (process.env.DIGISAN_API_KEY || process.env.DIGISAN_GATEWAY_KEY).trim();
    return { chave, origem: "gateway" };
  }
  return null;
}

/** Endereço do aviso automático (webhook) da pousada. */
export function urlWebhook(pousadaId: string) {
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "https://achegada.innexperts.com.br";
  return `${base}/api/nfse/webhook?p=${pousadaId}`;
}
