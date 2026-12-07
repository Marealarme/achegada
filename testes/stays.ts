import { listarReservas, normalizarDominio, ErroStays } from "../src/lib/stays/cliente";
import { paraReserva } from "../src/lib/stays/sincronizar";
let falhas = 0; const ok = (c: boolean, m: string) => { console.log((c ? "OK   " : "FALHA ") + m); if (!c) falhas++; };
const cred = { dominio: "teste.stays.com.br", clientId: "id", secret: "seg" };
// 45 reservas fake → 3 páginas (20, 20, 5)
const todas = Array.from({ length: 45 }, (_, i) => ({ _id: "x" + i, id: "R" + i, type: i % 9 === 0 ? "canceled" : i % 7 === 0 ? "reserved" : "booked", checkInDate: "2026-12-10", checkOutDate: "2026-12-12" }));
const urls: string[] = [];
globalThis.fetch = (async (u: string, init: RequestInit) => {
  urls.push(u);
  const h = (init.headers as Record<string, string>).Authorization;
  if (h !== "Basic " + Buffer.from("id:seg").toString("base64")) return new Response("", { status: 401 });
  const q = new URL(u).searchParams; const skip = +q.get("skip")!, lim = +q.get("limit")!;
  return new Response(JSON.stringify(todas.slice(skip, skip + lim)), { status: 200 });
}) as typeof fetch;
(async () => {
  const l = await listarReservas(cred, new Date("2026-12-06"), new Date("2027-02-04"));
  ok(l.length === 45, `paginação trouxe as 45 reservas em ${urls.length} chamadas`);
  ok(urls[0].startsWith("https://teste.stays.com.br/external/v1/booking/reservations?from=2026-12-06&to=2027-02-04&dateType=included"), "endereço e datas certos");
  ok(["reserved","booked","contract","canceled"].every((t) => urls[0].includes("type=" + t)), "pede os 4 tipos");
  try { await listarReservas({ ...cred, secret: "errado" }, new Date(), new Date()); ok(false, "401 deveria dar erro"); }
  catch (e) { ok(e instanceof ErroStays && /recusou o acesso/.test(e.message), "senha errada vira mensagem clara"); }
  ok(normalizarDominio("https://Minha.stays.com.br/painel/x") === "minha.stays.com.br", "limpa o endereço colado");
  ok(normalizarDominio("javascript:alert(1)") === null && normalizarDominio("a b.com") === null, "recusa endereço inválido");
  const base = { _id: "1", id: "CJ01G", checkInDate: "2026-12-10T00:00:00", checkOutDate: "2026-12-13", partnerCode: "HMABC", partner: { name: "Airbnb" },
    price: { _f_total: 1500 }, stats: { _f_totalPaid: 500 }, guestsDetails: { adults: 2, children: 1, infants: 1, list: [{ name: "Ana Hóspede", primary: true, phones: [{ iso: "+5511988887777" }] }] } };
  const r = paraReserva({ ...base, type: "booked" }, { _id: "c", fName: "Maria", lName: "Silva", email: " m@x.com ", phones: [{ num: "123" }, { num: "+55 12 99672-3096" }] }, "Suíte 2");
  ok(r.titular === "Maria Silva" && r.telefone === "+55 12 99672-3096" && r.email === "m@x.com", "nome/telefone/e-mail do cliente");
  ok(r.checkIn === "2026-12-10" && r.checkOut === "2026-12-13" && r.adultos === 2 && r.criancas === 2, "datas e pessoas");
  ok(r.valorTotal === 1500 && r.valorPago === 500 && r.origem === "Airbnb" && r.otaReferencia === "HMABC" && r.quarto === "Suíte 2", "valor, canal e chalé");
  ok(r.status === "Confirmada", "booked = Confirmada");
  ok(paraReserva({ ...base, type: "contract" }, null, "").status === "Confirmada", "contract = Confirmada");
  ok(paraReserva({ ...base, type: "reserved" }, null, "").status === "Pré-reserva", "reserved = Pré-reserva (não vira ficha)");
  ok(paraReserva({ ...base, type: "canceled" }, null, "").status === "Cancelada", "canceled = Cancelada");
  const semCli = paraReserva({ ...base, type: "booked" }, null, "");
  ok(semCli.titular === "Ana Hóspede" && semCli.telefone === "+5511988887777", "sem cliente usa o hóspede principal");
  const nada = paraReserva({ _id: "2", id: "X", type: "booked", checkInDate: "2026-12-10", checkOutDate: "2026-12-11" }, null, "");
  ok(nada.titular === "" && nada.origem === "Direta (Stays)" && nada.adultos === 1 && nada.valorTotal === null, "reserva quase vazia não quebra (nome vazio mantém o do card)");
  console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo"); process.exit(falhas ? 1 : 0);
})();
