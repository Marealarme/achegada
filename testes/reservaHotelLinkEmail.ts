import { lerEmailHotelLink } from "../src/lib/reservaHotelLinkEmail";
let falhas = 0;
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.log("FALHOU:", m); } };

// Modelos reais do Hotel Link (nomes e contatos trocados)
const airbnb = "| Pousada Lua Chalés |\n\n| *PARABÉNS! Você recebeu uma nova reserva.* | |\n| *Reserva número:* AI1C121798654188 |\n| [VER A RESERVA](https://extranet.hotellinksolutions.com/#/front-desk/booking-details/AI1C121798654188) |\n\n| *SUA RESERVA* |\n| *Hóspede:* | Maria Teste |\n| *Check-in:* | Saturday, January 2, 2027 from 15:00 |\n| *Check-out:* | Monday, January 4, 2027 until 12:00 |\n| *Quartos reservados:* | 1 Suite · Maresias Rustic Retreat: Pool, BBQ | chalet |\n| *Reservado em:* | Wednesday, December 30, 2026 |\n| *Origem:* | Airbnb |\n| *Valor total:* | *R$ 1.692,17 * |\n| *Número de hóspedes:* | 2 adultos |";
let r = lerEmailHotelLink("Nova Reserva Airbnb | AI1C121798654188 (HM5RWWTWDW)", airbnb);
ok(r?.tipo === "nova", "airbnb: nova");
if (r && r.tipo !== "alterada") {
  ok(r.reserva.referencia === "AI1C121798654188", "airbnb: nº");
  ok(r.reserva.otaReferencia === "HM5RWWTWDW", "airbnb: código Airbnb");
  ok(r.reserva.checkIn === "2027-01-02" && r.reserva.checkOut === "2027-01-04", "airbnb: datas");
  ok(r.reserva.titular === "Maria Teste", "airbnb: nome");
  ok(r.reserva.adultos === 2 && r.reserva.criancas === 0, "airbnb: pessoas");
  ok(r.reserva.origem === "Airbnb" && r.reserva.quarto === "", "airbnb: canal, sem chalé");
}

// encaminhada à mão: o cabeçalho do Gmail tem a data do e-mail antes das datas da reserva
r = lerEmailHotelLink("Fwd: Nova Reserva Airbnb | AI1C121798654188 (HM5RWWTWDW)", "---------- Forwarded message ---------\nFrom: no-reply <do-not-reply@hotellinksolutions.com>\nDate: Wed, Dec 30, 2026 at 3:09 PM\nSubject: Nova Reserva Airbnb\nTo: <contato@luachales.com.br>\n" + airbnb);
ok(r?.tipo === "nova" && r.reserva.checkIn === "2027-01-02" && r.reserva.checkOut === "2027-01-04", "encaminhada: datas da reserva, não do e-mail");

const booking = "| *SUA RESERVA* |\n| *Hóspede:* | JULIA TESTE (Brazil) |\n| | jt.1@guest.booking.com |\n| *Check-in:* | Tuesday, January 12, 2027 from 15:00 |\n| *Check-out:* | Friday, January 15, 2027 until 12:00 |\n| *Número de hóspedes:* | 2 adultos |\n| *Reservado em:* | Tuesday, December 29, 2026 |\n| *Condições de Reserva:* | 1 criança (até e incluindo 4 anos) se hospeda de graça |";
r = lerEmailHotelLink("Nova Reserva Booking.com | BO3EB21798566591N3203 (6256746527)", booking);
ok(r?.tipo === "nova" && r.reserva.titular === "JULIA TESTE", "booking: nome sem país");
ok(r?.tipo === "nova" && r.reserva.criancas === 0 && r.reserva.adultos === 2, "booking: política de criança não conta como criança");
ok(r?.tipo === "nova" && r.reserva.origem === "Booking.com" && r.reserva.otaReferencia === "6256746527", "booking: canal e código");

const cancel = "| *Esta reserva foi cancelada.* | |\n| *Resera número:* BO66091798566241N3203 |\n| *Hóspede:* | JULIA TESTE |\n| | jt.2@guest.booking.com |\n| *Detalhes:* | |\n| 1 MEZANINO [Tarifa Crédito]Café da manhã incluído, 2 adultos incluído na diária | R$ 1.839,84 |\n| *Check-in:* | Terça, Janeiro 12, 2027 a partir das 15:00 |\n| *Check-out:* | Sexta, Janeiro 15, 2027 até as 12:00 |\n| *Status:* | Cancelled |";
r = lerEmailHotelLink("Cancelamento de Reserva Booking.com | BO66091798566241N3203 (6221818517)", cancel);
ok(r?.tipo === "cancelada" && r.reserva.status === "Cancelada", "cancelamento");
ok(r?.tipo === "cancelada" && r.reserva.checkIn === "2027-01-12" && r.reserva.checkOut === "2027-01-15", "cancelamento: datas em português");

const direta = "| Obrigado *Ana Teste* ------------------------------ *Sua reserva está confirmada em Pousada Lua Chalés* Número de Referência: *OF929C1798570233* |\n| Check-in | Check-out |\n| Qua, Jan 6, 2027 | Dom, Jan 10, 2027 |\n| Hóspede | *Ana Teste* |\n| Data da Reserva | *Ter, Dez 29, 2026* |\n| para | *4 noites, 1 chalet, 2 adultos* |";
r = lerEmailHotelLink("Confirmação de Reserva | Pousada Lua Chalés | OF929C1798570233", direta);
ok(r?.tipo === "nova" && r.reserva.referencia === "OF929C1798570233", "direta: nº");
ok(r?.tipo === "nova" && r.reserva.checkIn === "2027-01-06" && r.reserva.checkOut === "2027-01-10", "direta: datas abreviadas");
ok(r?.tipo === "nova" && r.reserva.titular === "Ana Teste" && r.reserva.origem === "E-mail (Offline)", "direta: nome e canal");
r = lerEmailHotelLink("Fwd: Confirmação de Reserva | Pousada Lua Chalés | OF929C1798570233", direta);
ok(r?.tipo === "nova", "encaminhada à mão");

const cancDireta = "| Prezado(a) *Ana Teste* ------------------------------ *Sua reserva no(a) Pousada Lua Chalés em foi cancelada.* Referência da Reserva: *OF929C1798570233* |\n| Check-in | Check-out |\n| Sab, Fev 6, 2027 | Qua, Fev 10, 2027 |";
r = lerEmailHotelLink("Cancelamento de reserva | Pousada Lua Chalés  | OF929C1798570233", cancDireta);
ok(r?.tipo === "cancelada" && r.reserva.titular === "Ana Teste" && r.reserva.checkIn === "2027-02-06", "cancelamento de direta");

const widget = "| *YOUR BOOKING* |\n| *Guest:* | Lucas Teste (Brazil) |\n| | contato+site@luachales.com.br |\n| | +55 11 90000-0000 |\n| *Check-in:* | Quinta, Janeiro 14, 2027 from 15:00 |\n| *Check-out:* | Domingo, Janeiro 17, 2027 until 12:00 |\n| *Número de hóspedes:* | 2 adultos, 1 criança |";
r = lerEmailHotelLink("Nova reserva de Widget | BW760C1798559539", widget);
ok(r?.tipo === "nova" && r.reserva.titular === "Lucas Teste" && r.reserva.telefone.replace(/\D/g, "") === "5511900000000", "widget: nome e telefone");
ok(r?.tipo === "nova" && r.reserva.criancas === 1 && r.reserva.origem === "Widget de Reserva", "widget: criança e canal");

r = lerEmailHotelLink("Alteração na Reserva | EX89E61796669445N3301", "a reserva EX89E61796669445N3301 foi modificada");
ok(r?.tipo === "alterada" && r.referencia === "EX89E61796669445N3301", "alteração: só o nº");
ok(lerEmailHotelLink("Obrigado por se Hospedar Conosco | Pousada Lua Chalés", "obrigado") === null, "outros e-mails: nada");
ok(lerEmailHotelLink("Nova Reserva Airbnb | AI1C121798654188", "sem datas") === null, "sem datas: nada");

console.log(falhas ? `${falhas} falha(s)` : "Tudo certo");
process.exit(falhas ? 1 : 0);
