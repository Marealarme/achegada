import { Fragment } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import type { Metadata } from "next";
import { podeConfigurar, sessaoEquipe } from "@/lib/sessao";
import Cabecalho from "./Cabecalho";
import { canalLegivel, cpfMascarado, dataCurta, mensagemWhatsApp, noites, partesData, primeiroNome } from "@/lib/util";
import { cancelarCard, cancelarFicha, definirCafe, marcarFnrh, reenviarFnrh, registrarChegada, registrarSaida } from "./actions";
import { fnrhLigada } from "@/lib/fnrh/cliente";
import { enderecoImportacao } from "@/lib/emailImportacao";
import { BaixarHospedes, BotoesMensagem, CopiarMensagemCurta, EditarWhatsApp, FalarWhatsApp, FilaWhatsApp, ImportarReservas, NovaReserva, type ItemFila } from "./Componentes";
import BotaoAcao from "./BotaoAcao";
import FiltroLista from "./FiltroLista";
import CompletarTomador from "./ficha/[id]/CompletarTomador";
import ValorNota from "./ValorNota";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Painel" };

type Reserva = {
  id: string; titular: string; telefone: string | null; check_in: string; check_out: string;
  adultos: number; criancas: number; token: string; fnrh_concluida: boolean; link_enviado_em?: string | null; email?: string | null; lembretes_email?: number; lembrete_email_em?: string | null; lembretes_whatsapp?: number; lembrete_whatsapp_em?: string | null;
  fnrh_status?: string; fnrh_erro?: string | null; fnrh_reserva_id?: string | null; checkin_em?: string | null; checkout_em?: string | null;
  origem?: string | null;
  unidades: { nome: string } | null;
  pre_chegadas: { horario_chegada: string | null; placa: string | null; pet_tem: boolean; pet_nome: string | null; pet_especie: string | null; pet_porte: string | null; late_checkout: boolean }[] | { horario_chegada: string | null } | null;
  hospedes_reserva: { papel: string; hospedes: { nome: string; cpf: string | null; passaporte?: string | null; consentimento_marketing_em: string | null } | null }[];
};

function status(r: { fnrh_concluida: boolean; pre: unknown; link_enviado_em?: string | null; fnrh_status?: string; checkin_em?: string | null; checkout_em?: string | null }) {
  if (r.checkout_em) return { cls: "ok", txt: "Saiu" };
  if (r.checkin_em) return { cls: "ok", txt: "Hospedado" };
  if (r.fnrh_status === "erro" || r.fnrh_status === "enviando") return { cls: "bad", txt: "Erro na ficha" };
  if (r.fnrh_status === "enviado") return { cls: "ok", txt: "Ficha enviada" };
  if (r.fnrh_concluida) return { cls: "ok", txt: "Pronto" };
  if (r.pre) return { cls: "pre", txt: "Pré-chegada feita" };
  if (r.link_enviado_em) return { cls: "wait", txt: "Aguardando hóspede" };
  return { cls: "link", txt: "Link a enviar" };
}

/** Etapa da reserva na lista: ficha não enviada / ficha enviada / hospedado. */
function etapa(r: { pre: unknown; checkin_em?: string | null; checkout_em?: string | null; link_enviado_em?: string | null }) {
  if (r.checkout_em) return { cls: "ok", txt: "Saiu" };
  if (r.checkin_em) return { cls: "ok", txt: "Hospedado" };
  if (r.pre) return { cls: "pre", txt: "Ficha enviada" };
  // o hóspede ainda não preencheu; mostra se a recepção já mandou o link
  return r.link_enviado_em ? { cls: "wait", txt: "Ficha não enviada · link enviado" } : { cls: "link", txt: "Ficha não enviada · enviar link" };
}

function quando(iso: string) {
  const d = new Date(Date.parse(iso) - 3 * 3600e3); // horário de Brasília
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1} às ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

const CAMPOS = "id, titular, telefone, check_in, check_out, adultos, criancas, token, fnrh_concluida, unidades(nome), pre_chegadas(horario_chegada, placa, pet_tem, pet_nome, pet_especie, pet_porte, late_checkout), hospedes_reserva(papel, hospedes(nome, cpf, consentimento_marketing_em))";

export default async function Painel({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const { r: selecionada } = await searchParams;
  const sessao = await sessaoEquipe({ exigirAssinatura: true });
  const { db, perfil } = sessao;
  const pousadaNome = sessao.pousada.nome;

  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // horário de Brasília
  const buscar = (campos: string, semCanceladas = false) => {
    const q = db.from("reservas").select(campos).gte("check_out", hoje).order("check_in", { ascending: true }).limit(200);
    return semCanceladas ? q.is("cancelada_em", null).is("descartada_em", null) : q;
  };
  const COMPLETO = `${CAMPOS}, referencia_externa, origem, link_enviado_em, fnrh_status, fnrh_erro, fnrh_reserva_id, checkin_em, checkout_em, email, lembretes_email, lembrete_email_em, lembretes_whatsapp, lembrete_whatsapp_em`;
  const [comFiltro, { data: unidades }] = await Promise.all([
    buscar(COMPLETO, true),
    db.from("unidades").select("id, nome").order("nome"),
  ]);
  // migração 0007 ainda não rodou: busca sem esconder as canceladas
  const primeira = comFiltro.error ? await buscar(COMPLETO) : comFiltro;
  let lista = primeira.data;
  if (primeira.error) {
    // migrações 0002/0004 ainda não rodaram: busca só o que existe
    const segunda = await buscar(`${CAMPOS}, link_enviado_em`);
    lista = segunda.error ? (await buscar(CAMPOS)).data : segunda.data;
  }
  const desde120 = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
  const [integracao, porEmail, semReserva] = await Promise.all([
    fnrhLigada(sessao.pousada.id), enderecoImportacao(sessao.pousada.id),
    db.from("reservas").select("id", { count: "exact", head: true }).is("referencia_externa", null).is("cancelada_em", null).is("descartada_em", null).gte("check_out", desde120),
  ]);

  const reservas = ((lista ?? []) as unknown as Reserva[]).map((r) => ({
    ...r,
    pre: Array.isArray(r.pre_chegadas) ? r.pre_chegadas[0] ?? null : (r.pre_chegadas as Reserva["pre_chegadas"] & object) ?? null,
  }));
  let atual = reservas.find((x) => x.id === selecionada);
  // reserva já encerrada (ex.: aberta pela tela de Notas): não está na lista de próximas, então busca só ela
  if (selecionada && !atual) {
    const r0 = await db.from("reservas").select(COMPLETO).eq("id", selecionada).maybeSingle();
    const r = (r0.error ? (await db.from("reservas").select(CAMPOS).eq("id", selecionada).maybeSingle()).data : r0.data) as unknown as Reserva | null;
    if (r) {
      atual = { ...r, pre: Array.isArray(r.pre_chegadas) ? r.pre_chegadas[0] ?? null : (r.pre_chegadas as Reserva["pre_chegadas"] & object) ?? null };
      reservas.unshift(atual); // aparece aberta no topo da lista
    }
  }
  // nº e valor da reserva do card aberto (só a equipe vê; migração 0011 traz o valor)
  let extra: { referencia_externa?: string | null; valor_total?: number | null; valor_pago?: number | null; cafe_incluso?: boolean | null } | null = null;
  if (atual) {
    const r1 = await db.from("reservas").select("referencia_externa, valor_total, valor_pago, cafe_incluso").eq("id", atual.id).maybeSingle();
    const r2 = r1.error ? await db.from("reservas").select("referencia_externa, valor_total, valor_pago").eq("id", atual.id).maybeSingle() : r1;
    extra = r2.error ? (await db.from("reservas").select("referencia_externa").eq("id", atual.id).maybeSingle()).data : r2.data;
  }
  // café da manhã: padrão da pousada (Configurações), trocável em cada reserva (migração 0017)
  const { data: pCafe } = await db.from("pousadas").select("cafe_incluso").eq("id", sessao.pousada.id).maybeSingle();
  const cafePadrao = (pCafe as { cafe_incluso?: boolean | null } | null)?.cafe_incluso ?? true;
  // titular com CPF e endereço (para a nota fiscal), do card aberto
  type Tit = { nome: string | null; cpf: string | null; cep: string | null; logradouro: string | null; numero: string | null; complemento: string | null; bairro: string | null; cidade: string | null; uf: string | null; email: string | null; pj?: boolean };
  let tomadorNota: Tit | null = null;
  if (atual) {
    const rt = await db.from("hospedes_reserva").select("hospedes(nome, cpf, cep, logradouro, numero, complemento, bairro, cidade, uf, email)").eq("reserva_id", atual.id).eq("papel", "titular").maybeSingle();
    tomadorNota = ((rt.data as { hospedes: Tit | null } | null)?.hospedes) ?? null;
    // nota para empresa (CNPJ guardado na reserva, migração 0018) tem prioridade
    const rpj = await db.from("reservas").select("tomador_pj").eq("id", atual.id).maybeSingle();
    const pj = rpj.error ? null : (rpj.data as { tomador_pj?: Tit | null } | null)?.tomador_pj;
    if (pj?.cpf) tomadorNota = { ...pj, pj: true };
  }
  // respostas das perguntas da pousada (migração 0016)
  let respostasExtras: { pergunta: string; resposta: string }[] = [];
  if (atual?.pre) {
    const rq = await db.from("pre_chegadas").select("respostas_extras").eq("reserva_id", atual.id).maybeSingle();
    const lista = rq.error ? null : (rq.data as { respostas_extras?: unknown } | null)?.respostas_extras;
    if (Array.isArray(lista)) respostasExtras = lista.filter((x) => x && typeof x === "object" && "pergunta" in x) as typeof respostasExtras;
  }
  const reais = (v: number | string | null | undefined) => (v == null ? null : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));

  const h = await headers();
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? `https://${h.get("host")}`;
  // fila de envio: reservas em "Link a enviar" que chegam nos próximos 7 dias (link mandado cedo demais o hóspede esquece)
  const limiteFila = new Date(Date.parse(`${hoje}T12:00:00Z`) + 7 * 86400e3).toISOString().slice(0, 10);
  const aEnviar = reservas.filter((r) => status(r).txt === "Link a enviar" && r.check_in <= limiteFila);
  // quem não tem WhatsApp no card também entra: a mensagem é copiada para colar no chat do Booking/Airbnb
  const fila: ItemFila[] = aEnviar.map((r) => ({
    id: r.id, titular: r.titular, unidade: r.unidades?.nome ?? "Sem chalé", chegada: dataCurta(r.check_in),
    telefone: (r.telefone ?? "").replace(/\D/g, "").length >= 10 ? r.telefone ?? "" : "", canal: r.origem ?? "",
    mensagem: mensagemWhatsApp({ titular: r.titular, unidade: r.unidades?.nome ?? "seu chalé", check_in: r.check_in, check_out: r.check_out, link: `${base}/c/${r.token}` }, pousadaNome),
  }));
  const feitas = reservas.filter((r) => r.pre).length;
  const prontas = reservas.filter((r) => r.fnrh_concluida).length;

  const detalhe = (atual: (typeof reservas)[number]) => {
    const st = status(atual);
    const p = atual.pre as null | { horario_chegada: string | null; placa: string | null; pet_tem: boolean; pet_nome: string | null; pet_especie: string | null; pet_porte: string | null; late_checkout: boolean };
    const link = `${base}/c/${atual.token}`;
    const msg = mensagemWhatsApp({ titular: atual.titular, unidade: atual.unidades?.nome ?? "seu chalé", check_in: atual.check_in, check_out: atual.check_out, link }, pousadaNome);
    const titular = atual.hospedes_reserva.find((x) => x.papel === "titular")?.hospedes;
    return (
      <section className="detalhe" aria-label="Detalhe da reserva">
        <div className="panel-head"><div><span className="label">{atual.unidades?.nome ?? "Sem chalé"}</span><h2>{atual.titular}</h2></div><span className={`pill ${st.cls}`}>{st.txt}</span></div>
        <dl className="kv">
          <dt>Estadia</dt><dd>{dataCurta(atual.check_in)} a {dataCurta(atual.check_out)} · {noites(atual.check_in, atual.check_out)} noites</dd>
          <dt>Hóspedes</dt><dd>{atual.adultos} adultos{atual.criancas ? ` e ${atual.criancas} criança(s)` : ""}</dd>
          {canalLegivel(atual.origem) && <><dt>Canal</dt><dd>{canalLegivel(atual.origem)}{atual.origem && canalLegivel(atual.origem) !== atual.origem ? <span className="muted small"> ({atual.origem})</span> : null}</dd></>}
          {extra?.referencia_externa && !extra.referencia_externa.startsWith("PL-") && <><dt>Nº da reserva</dt><dd className="mono">{extra.referencia_externa}</dd></>}
          {extra && <><dt>Valor</dt><dd>
            {extra.valor_total != null ? <>{reais(extra.valor_total)}{extra.valor_pago != null ? ` · pago ${reais(extra.valor_pago)}` : ""} </> : <span className="muted">Sem valor </span>}
            <ValorNota reservaId={atual.id} valor={extra.valor_total ?? null} temNumero={!!extra.referencia_externa && !extra.referencia_externa.startsWith("PL-")} />
          </dd></>}
          <dt>WhatsApp</dt><dd><EditarWhatsApp reservaId={atual.id} telefone={atual.telefone} /></dd>
          <dt>E-mail</dt><dd>{atual.email || <span className="muted">— (chega na próxima importação, se o sistema de reservas tiver)</span>}</dd>
          {extra && (() => {
            const comCafe = extra.cafe_incluso ?? cafePadrao;
            return <><dt>Café da manhã</dt><dd>
              <form action={definirCafe} style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <input type="hidden" name="id" value={atual.id} />
                <input type="hidden" name="cafe" value={comCafe ? "nao" : "sim"} />
                <span>{comCafe ? "Com café" : "Sem café"}</span>
                <button className="btn mini ghost" type="submit">{comCafe ? "Mudar para sem café" : "Mudar para com café"}</button>
              </form>
            </dd></>;
          })()}
        </dl>
        <div className="field">
          <span className="label">Mensagem para o hóspede</span>
          <div className="msg">{msg}</div>
          <BotoesMensagem reservaId={atual.id} mensagem={msg} telefone={atual.telefone} />
          {atual.link_enviado_em && <p className="muted small">Link enviado em {quando(atual.link_enviado_em)}.</p>}
          {!!atual.lembretes_email && atual.lembrete_email_em && <p className="muted small">Lembrete por e-mail: {atual.lembretes_email} de 3 enviado{atual.lembretes_email > 1 ? "s" : ""} (último em {quando(atual.lembrete_email_em)}) para {atual.email}.</p>}
          {!!atual.lembretes_whatsapp && atual.lembrete_whatsapp_em && <p className="muted small">Lembrete pelo WhatsApp: {atual.lembretes_whatsapp} de 3 enviado{atual.lembretes_whatsapp > 1 ? "s" : ""} (último em {quando(atual.lembrete_whatsapp_em)}).</p>}
        </div>
        {p ? (
          <>
            <div className="field"><span className="label">Pré-chegada</span>
              <dl className="kv">
                <dt>Chega às</dt><dd>{p.horario_chegada?.slice(0, 5) ?? "—"}</dd>
                <dt>Placa</dt><dd className="mono">{p.placa ?? "—"}</dd>
                <dt>Pet</dt><dd>{p.pet_tem ? `${p.pet_nome} · ${p.pet_especie}, porte ${p.pet_porte} · termo aceito` : "Sem pet"}</dd>
                <dt>Regras e cancelamento</dt><dd>Aceitos</dd>
                <dt>Ofertas</dt><dd>{titular?.consentimento_marketing_em ? "Aceitou receber" : "Não aceitou"}</dd>
              </dl>
            </div>
            {respostasExtras.length > 0 && (
              <div className="field"><span className="label">Respostas às perguntas da pousada</span>
                <dl className="kv">
                  {respostasExtras.map((x, i) => <Fragment key={i}><dt>{x.pergunta}</dt><dd>{x.resposta}</dd></Fragment>)}
                </dl>
              </div>
            )}
            <div className="field"><span className="label">Hóspedes cadastrados</span>
              <div className="people">
                {atual.hospedes_reserva.map((x, i) => (
                  <div className="person" key={i}><span>{x.hospedes?.nome}</span><span className="mono muted">{x.hospedes?.cpf ? `CPF ${cpfMascarado(x.hospedes.cpf)}` : "Passaporte"}</span></div>
                ))}
              </div>
            </div>
            <div className="field"><span className="label">Ficha FNRH</span>
              {atual.fnrh_status === "enviado" ? (
                <>
                  <p>Ficha registrada no governo{atual.checkin_em ? ` · check-in em ${quando(atual.checkin_em)}` : ""}{atual.checkout_em ? ` · check-out em ${quando(atual.checkout_em)}` : ""}.</p>
                  {atual.fnrh_erro && <p className={atual.fnrh_erro.startsWith("Aviso:") ? "muted small" : "err"}>{atual.fnrh_erro}</p>}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {!atual.checkin_em && <form action={registrarChegada}><input type="hidden" name="id" value={atual.id} /><BotaoAcao className="btn primary" aguardando="Registrando no governo…">Hóspede chegou</BotaoAcao></form>}
                    {!atual.checkin_em && <form action={cancelarFicha}><input type="hidden" name="id" value={atual.id} /><BotaoAcao className="btn ghost" aguardando="Cancelando…">Cancelar ficha</BotaoAcao></form>}
                    {atual.checkin_em && !atual.checkout_em && <form action={registrarSaida}><input type="hidden" name="id" value={atual.id} /><BotaoAcao aguardando="Registrando no governo…">Hóspede saiu</BotaoAcao></form>}
                  </div>
                  {!atual.checkin_em && <p className="muted small">Ao clicar, o check-in é registrado na FNRH com o horário de agora.</p>}
                </>
              ) : atual.fnrh_status === "erro" || atual.fnrh_status === "enviando" ? (
                <>
                  <p className="err">{atual.fnrh_status === "enviando" ? "O envio anterior foi interrompido antes de o governo responder." : `O governo recusou ou não respondeu: ${atual.fnrh_erro ?? "erro desconhecido"}`}</p>
                  <form action={reenviarFnrh}><input type="hidden" name="id" value={atual.id} /><BotaoAcao className="btn primary" aguardando="Enviando ao governo… (até 30s)">Tentar de novo</BotaoAcao></form>
                </>
              ) : atual.fnrh_concluida && !atual.fnrh_erro ? (
                <p>Fichas confirmadas no gov.br.</p>
              ) : integracao ? (
                <>
                  <p>Ficha pronta. Ela vai ao governo <b>completa</b> quando você clicar em <b>Hóspede chegou</b>.</p>
                  {atual.fnrh_erro && <p className="muted small">{atual.fnrh_erro}</p>}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <form action={registrarChegada}><input type="hidden" name="id" value={atual.id} /><BotaoAcao className="btn primary" aguardando="Registrando no governo… (até 30s)">Hóspede chegou</BotaoAcao></form>
                    <form action={reenviarFnrh}><input type="hidden" name="id" value={atual.id} /><BotaoAcao className="btn ghost" aguardando="Enviando ao governo… (até 30s)">Enviar agora sem a chegada</BotaoAcao></form>
                  </div>
                  <p className="muted small">Se ninguém marcar a chegada, o app envia sozinho às 23h30 do dia da chegada, como pré-check-in (sem motivo da viagem e transporte, que o governo só aceita com o check-in feito).</p>
                </>
              ) : (
                <>
                  <p className="muted small">Quando as fichas aparecerem no módulo da pousada na FNRH, marque aqui.</p>
                  <form action={marcarFnrh}><input type="hidden" name="id" value={atual.id} /><BotaoAcao>Marcar FNRH concluída</BotaoAcao></form>
                </>
              )}
            </div>
          </>
        ) : (
          <p className="empty">O hóspede ainda não fez a pré-chegada. Envie o link pelo WhatsApp; se precisar, reenvie na véspera.</p>
        )}
        {!p && atual.fnrh_erro && <p className="err">{atual.fnrh_erro}</p>}
        {(() => {
          const t = tomadorNota;
          const falta = !t || !t.cpf || !t.cep || !t.logradouro;
          return (
            <div style={{ marginTop: 12 }}>
              {falta && <p className="muted small" style={{ margin: "0 0 6px" }}>Para a nota fiscal falta {!t?.cpf ? "o CPF" : ""}{!t?.cpf && (!t?.cep || !t?.logradouro) ? " e " : ""}{!t?.cep || !t?.logradouro ? "o endereço" : ""} do titular.</p>}
              <CompletarTomador reservaId={atual.id} aberto={false} rotulo={falta ? "Incluir CPF/CNPJ e endereço para a nota" : t?.pj ? "Editar empresa (CNPJ) da nota" : "Editar CPF e endereço do titular"}
                inicial={{ nome: t?.nome ?? atual.titular, cpf: t?.cpf, cep: t?.cep, logradouro: t?.logradouro, numero: t?.numero, complemento: t?.complemento, bairro: t?.bairro, cidade: t?.cidade, uf: t?.uf, email: t?.email, pj: t?.pj }} />
            </div>
          );
        })()}
        {!atual.checkin_em && (
          <details className="cancelar">
            <summary>Cancelar esta reserva</summary>
            <p className="muted small">
              O card sai da lista e o link do hóspede para de funcionar.
              {atual.fnrh_status === "enviado" ? " A ficha que já foi ao governo também é cancelada." : ""}
              {p ? " O cadastro dos hóspedes continua guardado." : ""}
            </p>
            <form action={cancelarCard}><input type="hidden" name="id" value={atual.id} /><BotaoAcao className="btn perigo" aguardando="Cancelando…">Sim, cancelar a reserva</BotaoAcao></form>
          </details>
        )}
      </section>
    );
  };
  return (
    <main className="wrap">
      <Cabecalho s={sessao} atual="reservas" />

      <section className="kpis" aria-label="Resumo">
        <div className="kpi"><span className="label">Próximas estadias</span><strong>{reservas.length}</strong></div>
        <div className="kpi"><span className="label">Pré-chegada feita</span><strong>{feitas} de {reservas.length}</strong></div>
        <div className="kpi"><span className="label">Fichas FNRH prontas</span><strong>{prontas} de {reservas.length}</strong></div>
      </section>

      {(semReserva.count ?? 0) > 0 && (
        <p className="aviso">{semReserva.count} ficha(s) sem número de reserva do sistema. <Link href="/painel/sem-reserva">Ligar às reservas</Link></p>
      )}
      {!integracao && podeConfigurar(sessao) && (
        <p className="aviso">A ficha do governo (FNRH) ainda não está ligada: hoje o hóspede é levado ao site do governo para preencher. <a href="/painel/config">Ligar a FNRH em 5 minutos</a></p>
      )}
      <div className="desk unica">
        <section className="panel" aria-label="Chegadas">
          <div className="panel-head"><h2>Próximas chegadas</h2><div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><FilaWhatsApp itens={fila} /><Link className="btn ghost" href="/painel/sem-whatsapp">Sem WhatsApp</Link><Link className="btn ghost" href="/painel/sem-cpf">Falta CPF (nota)</Link>{podeConfigurar(sessao) && <BaixarHospedes />}<ImportarReservas porEmail={porEmail} /><NovaReserva unidades={unidades ?? []} cafePadrao={cafePadrao} /></div></div>
          {reservas.length === 0 ? (
            <p className="empty">Nenhuma reserva ainda. Use “Importar reservas” para subir a planilha com as próximas reservas, ou “+ Nova reserva” para criar uma.</p>
          ) : (
            <>
            <FiltroLista alvo="lista-reservas" placeholder="Buscar hóspede, reserva, chalé, telefone ou placa" />
            <div className="list" id="lista-reservas">
              {reservas.map((x) => {
                const st = etapa(x);
                const erroFicha = x.fnrh_status === "erro" || x.fnrh_status === "enviando";
                const curta = `Olá, ${primeiroNome(x.titular)}! Para agilizar sua chegada na ${pousadaNome}, faça seu check-in online aqui: ${base}/c/${x.token}`;
                const dt = partesData(x.check_in);
                const aberta = atual?.id === x.id;
                return (
                  <div key={x.id} id={`r-${x.id}`} className={aberta ? "item aberto" : "item"}
                    data-busca={[x.titular, x.unidades?.nome, x.telefone, (x as { referencia_externa?: string | null }).referencia_externa, x.origem,
                      ...(x.hospedes_reserva ?? []).map((h) => `${h.hospedes?.nome ?? ""} ${h.hospedes?.cpf ?? ""}`),
                      // placa do carro (ficha do check-in online): achar de quem é o carro no estacionamento
                      ...(Array.isArray(x.pre_chegadas) ? x.pre_chegadas : x.pre_chegadas ? [x.pre_chegadas] : []).map((p) => {
                        const placa = (p as { placa?: string | null }).placa ?? "";
                        return placa ? `${placa} ${placa.slice(0, 3)}-${placa.slice(3)}` : "";
                      })].filter(Boolean).join(" ")}>
                    <Link href={aberta ? "/painel" : `/painel?r=${x.id}#r-${x.id}`} className="row" aria-current={aberta} aria-expanded={aberta}>
                      <span className="date"><b>{dt.dia}</b><span>{dt.mes}</span></span>
                      <span className="who"><b>{x.titular}</b><span>{x.unidades?.nome ?? "—"} · {noites(x.check_in, x.check_out)} noites · {x.adultos + x.criancas} hósp.{canalLegivel(x.origem) ? ` · ${canalLegivel(x.origem)}` : ""}</span></span>
                      <span className={`pill ${st.cls}`}>{st.txt}{erroFicha ? " · erro FNRH" : ""}</span>
                    </Link>
                    {!aberta && (!x.pre || x.telefone) && (
                      <div className="item-acoes">
                        {!x.pre && <CopiarMensagemCurta reservaId={x.id} texto={curta} />}
                        <FalarWhatsApp telefone={x.telefone} mini />
                      </div>
                    )}
                    {aberta && detalhe(x)}
                  </div>
                );
              })}
            </div>
            </>
          )}
        </section>


      </div>
    </main>
  );
}
