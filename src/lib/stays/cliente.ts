import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decifrar } from "@/lib/cripto";

// API externa da Stays (https://stays.net/external-api/). Cada pousada tem o próprio sistema
// (ex.: minhapousada.stays.com.br) e as próprias credenciais (client_id + client_secret), pedidas ao suporte da Stays.
// Autenticação: Basic base64(client_id:client_secret). Tudo só no servidor.

export type CredStays = { dominio: string; clientId: string; secret: string };

export class ErroStays extends Error {
  constructor(msg: string, public status = 0) { super(msg); }
}

/** "https://x.stays.com.br/painel" → "x.stays.com.br". Aceita só um nome de domínio (sem caminho, porta ou usuário). */
export function normalizarDominio(entrada: string): string | null {
  const t = entrada.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(t) && t.length <= 120 ? t : null;
}

export async function credenciaisStays(db: SupabaseClient, pousadaId: string): Promise<CredStays | null> {
  const { data, error } = await db.from("pousada_segredos").select("stays_dominio, stays_client_id, stays_secret_cripto").eq("pousada_id", pousadaId).maybeSingle();
  if (error || !data?.stays_dominio || !data.stays_client_id) return null;
  const secret = decifrar(data.stays_secret_cripto as string | null);
  return secret ? { dominio: data.stays_dominio as string, clientId: data.stays_client_id as string, secret } : null;
}

export async function chamarStays<T>(c: CredStays, caminho: string): Promise<T> {
  const url = `https://${c.dominio}/external/v1${caminho}`;
  let r: Response;
  try {
    r = await fetch(url, {
      headers: { Authorization: `Basic ${Buffer.from(`${c.clientId}:${c.secret}`).toString("base64")}`, "Content-Type": "application/json", Accept: "application/json" },
      signal: AbortSignal.timeout(25_000), cache: "no-store",
    });
  } catch {
    throw new ErroStays("A Stays não respondeu. Confira o endereço do sistema ou tente de novo em alguns minutos.");
  }
  if (r.status === 401 || r.status === 403) throw new ErroStays("A Stays recusou o acesso: confira o client_id e o client_secret (e se a API está liberada para a sua conta).", r.status);
  if (r.status === 404) throw new ErroStays("Endereço não encontrado na Stays. Confira o endereço do seu sistema (ex.: suapousada.stays.com.br).", r.status);
  if (!r.ok) throw new ErroStays(`A Stays respondeu com erro ${r.status}. Tente de novo em alguns minutos.`, r.status);
  try { return (await r.json()) as T; } catch { throw new ErroStays("A Stays respondeu num formato inesperado."); }
}

export type ReservaStays = {
  _id: string; id: string; type?: string; checkInDate: string; checkOutDate: string;
  _idlisting?: string; _idclient?: string; partnerCode?: string; partner?: { id?: string; name?: string } | null;
  price?: { _f_total?: number } | null; stats?: { _f_totalPaid?: number } | null;
  guests?: number; guestsDetails?: { adults?: number; children?: number; infants?: number; list?: HospedeStays[] } | null;
};
export type HospedeStays = { type?: string; name?: string; email?: string; phones?: { iso?: string; num?: string }[]; documents?: { type?: string; numb?: string }[]; primary?: boolean };
export type ClienteStays = { _id: string; name?: string; fName?: string; lName?: string; email?: string; phones?: { iso?: string; num?: string }[]; documents?: { type?: string; numb?: string }[] };
export type ListingStays = { _id: string; id?: string; internalName?: string; _mstitle?: Record<string, string> };

const isoData = (d: Date) => d.toISOString().slice(0, 10);

/** Reservas que tocam o período (entrada, estadia ou saída), de 20 em 20 (limite da API). Inclui canceladas. */
export async function listarReservas(c: CredStays, de: Date, ate: Date): Promise<ReservaStays[]> {
  const tipos = ["reserved", "booked", "contract", "canceled"].map((t) => `&type=${t}`).join("");
  const todas: ReservaStays[] = [];
  for (let skip = 0; skip < 2000; skip += 20) {
    const pagina = await chamarStays<ReservaStays[]>(c, `/booking/reservations?from=${isoData(de)}&to=${isoData(ate)}&dateType=included${tipos}&skip=${skip}&limit=20`);
    if (!Array.isArray(pagina)) throw new ErroStays("A Stays respondeu num formato inesperado (lista de reservas).");
    todas.push(...pagina);
    if (pagina.length < 20) break;
  }
  return todas;
}

export const obterCliente = (c: CredStays, id: string) => chamarStays<ClienteStays>(c, `/booking/clients/${encodeURIComponent(id)}`);
export const obterListing = (c: CredStays, id: string) => chamarStays<ListingStays>(c, `/content/listings/${encodeURIComponent(id)}`);
