import "server-only";

/** Lê o e-mail "Confirmação de Reserva" que o Hotel Link manda ao hóspede (com cópia para a pousada).
 *  Devolve o nº da reserva, o nome e o e-mail do hóspede (o destinatário que não é a pousada). */
export type ContatoLido = { referencia: string; email: string; nome: string | null };

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export function ehConfirmacaoHotelLink(remetente: string, assunto: string) {
  return /hotellinksolutions\.com$/i.test(remetente.trim()) && /(confirma[çc][ãa]o de reserva|booking confirmation|reservation confirmation)/i.test(assunto);
}

export function lerConfirmacaoHotelLink(a: { assunto: string; texto: string; para: string[]; dominioImportacao: string }): ContatoLido | null {
  const ref = (a.assunto.match(/\|\s*([A-Z]{2}[A-Z0-9]{6,})\s*$/i)?.[1]
    ?? a.texto.match(/(?:Número de Referência|Reference Number|Booking Reference)\s*:?\s*\*?\s*([A-Z]{2}[A-Z0-9]{6,})/i)?.[1] ?? "").toUpperCase();
  if (!ref) return null;
  // e-mails que aparecem no corpo são da pousada ("entre em contato com …"): não são do hóspede
  const doCorpo = new Set((a.texto.match(EMAIL) ?? []).map((e) => e.toLowerCase()));
  const candidatos = a.para.map((e) => (e.match(/<([^>]+)>/)?.[1] ?? e).trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !e.endsWith(`@${a.dominioImportacao}`) && !doCorpo.has(e)
      && !/hotellinksolutions\.com$|guest\.booking\.com$|airbnb\.com$|expedia|agoda/i.test(e));
  if (candidatos.length !== 1) return null;
  const nome = a.texto.match(/H[óo]spede\s*\|\s*\*?([^*|\n]+?)\*?\s*\|/i)?.[1]?.trim() ?? a.texto.match(/Obrigado\s+\*?([^*\n]+?)\*/i)?.[1]?.trim() ?? null;
  return { referencia: ref, email: candidatos[0], nome };
}
