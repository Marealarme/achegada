import "server-only";

/** Lê o e-mail "Confirmação de Reserva" que o Hotel Link manda ao hóspede (com cópia para a pousada).
 *  Devolve o nº da reserva, o nome e o e-mail do hóspede (o destinatário que não é a pousada). */
export type ContatoLido = { referencia: string; email: string; nome: string | null };

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const ASSUNTO = /(confirma[çc][ãa]o de reserva|booking confirmation|reservation confirmation)/i;
/** Cabeçalho de mensagem encaminhada à mão ("De:", "Para:"…) dentro do corpo. */
const CABECALHO = /^[\s>*|]*(De|From|Para|To|Cc|Cco|Bcc|Data|Date|Enviado|Sent|Assunto|Subject)\s*:/i;

/** Direto do Hotel Link (encaminhamento automático guarda o remetente) ou encaminhado à mão (o corpo mostra o Hotel Link). */
export function ehConfirmacaoHotelLink(remetente: string, assunto: string, texto = "") {
  if (!ASSUNTO.test(assunto)) return false;
  return /hotellinksolutions\.com$/i.test(remetente.trim()) || /hotellinksolutions\.com/i.test(texto);
}

export function lerConfirmacaoHotelLink(a: { assunto: string; texto: string; para: string[]; dominioImportacao: string }): ContatoLido | null {
  const ref = (a.assunto.match(/\|\s*([A-Z]{2}[A-Z0-9]{6,})\s*$/i)?.[1]
    ?? a.texto.match(/(?:Número de Referência|Reference Number|Booking Reference)\s*:?\s*\*?\s*([A-Z]{2}[A-Z0-9]{6,})/i)?.[1] ?? "").toUpperCase();
  if (!ref) return null;
  // e-mails que aparecem no corpo são da pousada ("entre em contato com …"): não são do hóspede
  const linhas = a.texto.split(/\r?\n/);
  const corpo = linhas.filter((l) => !CABECALHO.test(l)).join("\n");
  const doCorpo = new Set((corpo.match(EMAIL) ?? []).map((e) => e.toLowerCase()));
  // encaminhada à mão: o destinatário original está na linha "Para:" do corpo
  const paraNoCorpo = linhas.filter((l) => /^[\s>*|]*(Para|To)\s*:/i.test(l)).flatMap((l) => l.match(EMAIL) ?? []);
  const candidatos = [...a.para, ...paraNoCorpo].map((e) => (e.match(/<([^>]+)>/)?.[1] ?? e).trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !e.endsWith(`@${a.dominioImportacao}`) && !doCorpo.has(e)
      && !/hotellinksolutions\.com$|guest\.booking\.com$|airbnb\.com$|expedia|agoda/i.test(e));
  const unicos = [...new Set(candidatos)];
  if (unicos.length !== 1) return null;
  const nome = a.texto.match(/H[óo]spede\s*\|\s*\*?([^*|\n]+?)\*?\s*\|/i)?.[1]?.trim() ?? a.texto.match(/Obrigado\s+\*?([^*\n]+?)\*/i)?.[1]?.trim() ?? null;
  return { referencia: ref, email: unicos[0], nome };
}
