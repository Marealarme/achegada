export const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export const somenteDigitos = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");

export function cpfValido(valor: string): boolean {
  const n = somenteDigitos(valor);
  if (n.length !== 11 || /^(\d)\1{10}$/.test(n)) return false;
  for (let t = 9; t < 11; t++) {
    let soma = 0;
    for (let i = 0; i < t; i++) soma += Number(n[i]) * (t + 1 - i);
    if (((soma * 10) % 11) % 10 !== Number(n[t])) return false;
  }
  return true;
}

export function cnpjValido(valor: string): boolean {
  const n = somenteDigitos(valor);
  if (n.length !== 14 || /^(\d)\1{13}$/.test(n)) return false;
  const dv = (base: string) => {
    const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = pesos.reduce((s, p, i) => s + p * Number(base[i]), 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(n.slice(0, 12)) === Number(n[12]) && dv(n.slice(0, 13)) === Number(n[13]);
}

export function cpfFormatar(valor: string): string {
  const n = somenteDigitos(valor).slice(0, 11);
  return n
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/(\d{3})\.(\d{3})\.(\d{3})(\d)/, "$1.$2.$3-$4");
}

/** Mostra só o miolo do CPF no painel: ***.456.789-** */
export function cpfMascarado(valor: string): string {
  const n = somenteDigitos(valor);
  return n.length === 11 ? `***.${n.slice(3, 6)}.${n.slice(6, 9)}-**` : "—";
}

/** "2026-10-09" → "9 out" (sem fuso horário, para não voltar um dia) */
export function dataCurta(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${Number(d)} ${MESES[Number(m) - 1]}`;
}

export function partesData(iso: string) {
  const [, m, d] = iso.split("-");
  return { dia: Number(d), mes: MESES[Number(m) - 1] };
}

export function noites(checkIn: string, checkOut: string): number {
  return Math.max(1, Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 864e5));
}

/** Nome que o sistema de reservas mostra mascarado (ex.: Hotel Link fora da janela de 14 dias: "S**** M*****"). */
export function nomeMascarado(nome: string): boolean {
  return /\*/.test(nome);
}

export function primeiroNome(titular: string): string {
  if (nomeMascarado(titular)) return "hóspede";
  return titular.startsWith("Família") ? titular : titular.split(" ")[0];
}

export function mensagemWhatsApp(r: { titular: string; unidade: string; check_in: string; check_out: string; link: string }, pousada: string) {
  return `Olá, ${primeiroNome(r.titular)}! Sua reserva na ${pousada} está confirmada: ${r.unidade}, de ${dataCurta(r.check_in)} a ${dataCurta(r.check_out)}.

Para chegar sem fila, faça seu check-in online (leva uns 3 minutos):
${r.link}

Salve este número nos seus contatos para receber nossas informações da estadia. Qualquer dúvida, é só responder por aqui.`;
}

export const FNRH_HOSPEDE_URL = "https://fnrh.turismo.serpro.gov.br/FNRH_Hospede";

/** Nome amigável do canal da reserva (vem do sistema de reservas: "Airbnb", "Booking.com", "Widget de Reserva", "E-mail (Offline)"…). */
export function canalLegivel(origem: string | null | undefined): string {
  const o = (origem ?? "").trim();
  if (!o) return "";
  const t = o.toLowerCase();
  if (t.includes("airbnb")) return "Airbnb";
  if (t.includes("booking")) return "Booking.com";
  if (t.includes("expedia")) return "Expedia";
  if (t.includes("decolar")) return "Decolar";
  if (t.includes("trip")) return "Trip.com";
  if (t.includes("widget") || t.includes("site") || t.includes("motor")) return "Direta · site";
  if (t.includes("whats")) return "Direta · WhatsApp";
  if (t.includes("offline") || t.includes("e-mail") || t.includes("email") || t.includes("balc")) return "Direta";
  return o;
}
