/**
 * Lê os e-mails automáticos do Hotel Link (reserva nova, confirmação, cancelamento, alteração) e devolve a reserva
 * no mesmo formato da planilha, para entrar no painel na hora (sem esperar a importação do dia).
 * Função pura (sem banco): testada em testes/reservaHotelLinkEmail.ts.
 *
 * O e-mail traz o TIPO de chalé (Suíte, Mezanino, Villa), não o chalé exato: o quarto fica vazio e a planilha
 * do dia (ou o Relatório de Chegadas) completa. O e-mail de "Alteração" só diz que mudou: não altera nada.
 */
import type { ReservaHL } from "@/lib/hotellink";

export type EmailHotelLink =
  | { tipo: "nova" | "cancelada"; reserva: ReservaHL }
  | { tipo: "alterada"; referencia: string }
  | null;

const MESES: [RegExp, number][] = [
  [/^jan/i, 1], [/^fe[vb]/i, 2], [/^mar/i, 3], [/^a[bp]r/i, 4], [/^ma[iy]/i, 5], [/^jun/i, 6],
  [/^jul/i, 7], [/^a[gu][og]/i, 8], [/^se[pt]/i, 9], [/^o[cu]t/i, 10], [/^nov/i, 11], [/^de[zc]/i, 12],
];
// "January 12, 2027", "Janeiro 12, 2027", "Jan 6, 2027" (com ou sem o dia da semana antes)
const DATA = /\b(Jan\w*|Fe[vb]\w*|Mar\w*|A[bp]r\w*|Ma[iy]\w*|Jun\w*|Jul\w*|A[gu][og]\w*|Se[pt]\w*|O[cu]t\w*|Nov\w*|De[zc]\w*)\.?\s+(\d{1,2}),?\s+(\d{4})\b/gi;
const REF = /\b((?:OF|BW|AI|BO|EX|AG|TR|DE|HC|GO)[A-Z0-9]{8,})\b/;

/** Tira a "tabela" do e-mail (|, *, quebras) e deixa tudo numa linha só. */
export function achatar(texto: string) {
  return texto.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[|*]+/g, " ").replace(/-{3,}/g, " ").replace(/\s+/g, " ").trim();
}

function datas(t: string): string[] {
  const out: string[] = [];
  for (const m of t.matchAll(DATA)) {
    const mes = MESES.find(([re]) => re.test(m[1]))?.[1];
    if (!mes) continue;
    const dia = Number(m[2]);
    if (dia < 1 || dia > 31) continue;
    out.push(`${m[3]}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`);
  }
  return out;
}

/** Canal pelo começo do nº do Hotel Link (mesmos nomes da planilha, para o painel mostrar "Direta", "Airbnb"…). */
function origemDe(ref: string, assunto: string) {
  const p = ref.slice(0, 2);
  if (p === "AI" || /airbnb/i.test(assunto)) return "Airbnb";
  if (p === "BO" || /booking\.com/i.test(assunto)) return "Booking.com";
  if (p === "EX" || /expedia/i.test(assunto)) return "Expedia";
  if (p === "AG" || /agoda/i.test(assunto)) return "Agoda";
  if (p === "BW" || /widget/i.test(assunto)) return "Widget de Reserva";
  return "E-mail (Offline)";
}

const limparNome = (s: string) => s.replace(/\(\s*[A-Za-zÀ-ú ]+\s*\)\s*$/, "").replace(/\s+/g, " ").trim();

export function lerEmailHotelLink(assunto: string, texto: string): EmailHotelLink {
  const a = assunto.replace(/^\s*(fwd?|enc|res|re)\s*:\s*/i, "").trim();
  const t = achatar(texto);
  const tipo = /^altera[çc][ãa]o na reserva|modifica/i.test(a) ? "alterada"
    : /^substitui/i.test(a) ? "alterada"
    : /cancelamento|cancellation|cancelad/i.test(a) ? "cancelada"
    : /^nova reserva|^new booking|confirma[çc][ãa]o de reserva|booking confirmation|reservation confirmation/i.test(a) ? "nova"
    : null;
  if (!tipo) return null;

  const ref = (a.match(REF)?.[1]
    ?? t.match(/(?:Reserva n[úu]mero|Resera n[úu]mero|N[úu]mero da reserva|Refer[êe]ncia da Reserva|N[úu]mero de Refer[êe]ncia|Reference Number|Booking Reference|Booking number)\s*:?\s*([A-Z0-9]{10,})/i)?.[1]
    ?? "").toUpperCase();
  if (!ref) return null;
  if (tipo === "alterada") return { tipo, referencia: ref };

  // datas: as duas primeiras DEPOIS do rótulo "Check-in" (o cabeçalho de um encaminhamento, "Date: Dec 30, 2026", vem antes)
  const ini = t.search(/check-?in/i);
  if (ini < 0) return null;
  const [checkIn, checkOut] = datas(t.slice(ini));
  if (!checkIn || !checkOut || checkOut <= checkIn) return null;

  // nome: "Hóspede: NOME (Brazil)", "Guest: NOME" (aviso para a pousada) ou "Obrigado NOME" / "Prezado(a) NOME" (cópia do e-mail do hóspede)
  const bloco = t.match(/(?:H[óo]spede|Guest)\s*:\s*(.+?)\s+(?:Check-in|Detalhes)/i)?.[1] ?? "";
  let titular = limparNome(bloco.split(/\s+\S+@\S+|\s+\+?\d[\d ()-]{8,}/)[0] ?? "");
  if (!titular) titular = limparNome(t.match(/(?:Obrigado|Prezado\(a\)|Prezado|Dear|Thank you)\s*,?\s+(.+?)\s+(?:Sua reserva|Your booking|Your reservation)/i)?.[1] ?? "");
  if (!titular) titular = limparNome(t.match(/H[óo]spede\s+(.+?)\s+Data d[ae] [Rr]eserva/i)?.[1] ?? "");
  const telefone = bloco.match(/\+?\d[\d ()-]{8,}\d/)?.[0]?.trim() ?? "";

  // pessoas: "2 adultos", "2 adultos, 1 criança", "2 adults, 1 child" — a primeira vez que aparece (as políticas falam de crianças depois)
  const pessoas = t.match(/(\d+)\s+(?:adultos?|adults?)(?:\s*(?:,|e|and)\s*(\d+)\s+(?:crian[çc]as?|children|child|kids?))?/i);
  const adultos = Math.max(1, Number(pessoas?.[1] ?? 1));
  const criancas = Number(pessoas?.[2] ?? 0);

  const ota = a.match(/\(\s*([A-Z0-9]{6,})\s*\)/)?.[1] ?? "";
  const origem = origemDe(ref, a);

  return {
    tipo,
    reserva: {
      referencia: ref, otaReferencia: ota, titular, telefone, origem,
      checkIn, checkOut, status: tipo === "cancelada" ? "Cancelada" : "Confirmado",
      quarto: "", adultos, criancas,
    },
  };
}
