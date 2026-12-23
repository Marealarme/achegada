import "server-only";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supabaseServico } from "@/lib/supabase";
import { ehOta, type ReservaHL } from "@/lib/hotellink";
import { lerPlanilhaReservas, type Indices, type MapaSalvo, type PedidoMapeamento } from "@/lib/importacao";
import { atualizarDatasReserva, cancelarReserva, ErroFnrh } from "@/lib/fnrh/cliente";
import { numeroReserva } from "@/lib/fnrh/envio";
import { paresUnicos, pessoaDoCard } from "@/lib/vinculo";
import { nomeMascarado } from "@/lib/util";

/** Reserva ativa do painel que não veio na planilha, dentro do período que a planilha cobre (pode ter sido cancelada). */
export type FaltouNaPlanilha = { id: string; titular: string; checkIn: string; checkOut: string };
export type ResultadoImportacao = { ok: boolean; mensagem: string; detalhes?: string[]; mapear?: PedidoMapeamento; ligacaoSalva?: boolean; faltando?: FaltouNaPlanilha[] };

const jaCanceladaNoGoverno = (e: unknown) => e instanceof ErroFnrh && /situa[cç][aã]o:\s*cancelad/i.test(e.message);
/** Cancela no governo; se já estava cancelada lá, conta como sucesso. */
async function cancelarNoGoverno(pousadaId: string, fnrhReservaId: string) {
  try { await cancelarReserva(pousadaId, fnrhReservaId); }
  catch (e) { if (!jaCanceladaNoGoverno(e)) throw e; }
}

/**
 * Lê a planilha e grava as reservas na pousada. Usada pela tela (Importar reservas) e pelo e-mail de importação.
 * Só chame depois de confirmar de qual pousada é o envio. autorId = quem enviou (null quando veio por e-mail).
 */
export async function aplicarImportacao(pousadaId: string, autorId: string | null, bytes: Uint8Array, opcoes: { manual?: Indices; refazer?: boolean; passadas?: boolean } = {}): Promise<ResultadoImportacao> {
  const db = supabaseServico();

  // ligações de colunas já salvas desta pousada (migração 0008; sem ela, a ligação vale só para este envio)
  const { data: pousadaMapas, error: semMapas } = await db.from("pousadas").select("mapas_planilha").eq("id", pousadaId).maybeSingle();
  const mapas = (semMapas ? [] : (pousadaMapas?.mapas_planilha as MapaSalvo[] | null) ?? []);
  const leitura = lerPlanilhaReservas(bytes, { mapas, manual: opcoes.manual, refazer: opcoes.refazer });
  if (leitura.mapear)
    return { ok: false, mensagem: leitura.erro ?? "Primeira vez com esta planilha: diga em qual coluna está cada informação. Na próxima vez, o A Chegada já reconhece sozinho.", mapear: leitura.mapear };
  if (leitura.erro) return { ok: false, mensagem: leitura.erro };
  const { reservas, avisos } = leitura;
  if (leitura.mapaNovo && !semMapas) {
    const outros = mapas.filter((m) => m.assinatura !== leitura.mapaNovo!.assinatura);
    await db.from("pousadas").update({ mapas_planilha: [leitura.mapaNovo, ...outros].slice(0, 10) }).eq("id", pousadaId);
  }
  return aplicarReservas(pousadaId, autorId, reservas, { passadas: opcoes.passadas }, {
    avisos, ligacaoSalva: leitura.fonte === "ligacao",
    aviso: leitura.mapaNovo && semMapas ? " (ligação de colunas não ficou salva: rode a migração 0008 no Supabase)" : "",
  });
}

/**
 * Grava uma lista de reservas na pousada (mesma regra para a planilha, o e-mail e a Stays): não duplica (nº da reserva),
 * atualiza o que mudou, cancela o que foi cancelado, não mexe em quem já fez o check-in online.
 */
export async function aplicarReservas(
  pousadaId: string, autorId: string | null, reservas: ReservaHL[], opcoes: { passadas?: boolean } = {},
  extra: { avisos?: string[]; aviso?: string; ligacaoSalva?: boolean; fonte?: string } = {},
): Promise<ResultadoImportacao> {
  const db = supabaseServico();
  const { avisos } = extra;
  const usouLigacao = !!extra.ligacaoSalva;
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

  // chalés: casa pelo nome; cria os que ainda não existem (nomes como vieram na planilha)
  const { data: unidadesAtuais } = await db.from("unidades").select("id, nome").eq("pousada_id", pousadaId);
  const chave = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const unidades = new Map((unidadesAtuais ?? []).map((u) => [chave(u.nome), u.id as string]));
  async function idUnidade(nome: string) {
    if (!nome) return null;
    const k = chave(nome);
    if (unidades.has(k)) return unidades.get(k)!;
    const categoria = /^su[ií]te/i.test(nome) ? "Suíte" : /^villa/i.test(nome) ? "Villa" : /^mezanino/i.test(nome) ? "Mezanino" : null;
    const { data } = await db.from("unidades").insert({ pousada_id: pousadaId, nome, categoria, ordem: 100 + unidades.size }).select("id").single();
    if (data) unidades.set(k, data.id);
    return data?.id ?? null;
  }

  // reserva de OTA que mudou de data no sistema de reservas pode voltar com OUTRO nº (o Hotel Link cria uma reserva nova
  // com o mesmo código do Booking/Airbnb). Antes de comparar, liga o card antigo ao nº novo pelo código da OTA — assim
  // as datas se atualizam no mesmo card, em vez de nascer um card repetido. Só quando o casamento é único dos dois lados.
  {
    const ativa = (s: string) => /confirm|check.?in|hospedad|in.?house|checked.?in/i.test(s) && !/check.?out|cancel/i.test(s);
    const porOtaArq = new Map<string, string[]>();
    for (const r of reservas) {
      const ota = ehOta(r.origem) ? (r.otaReferencia || "").trim() : "";
      if (ota && ativa(r.status) && r.checkOut >= hoje) porOtaArq.set(ota, [...(porOtaArq.get(ota) ?? []), r.referencia]);
    }
    const otas = [...porOtaArq.keys()];
    if (otas.length) {
      const { data: cards } = await db.from("reservas").select("id, referencia_externa, ota_referencia")
        .eq("pousada_id", pousadaId).in("ota_referencia", otas).is("cancelada_em", null).is("descartada_em", null);
      const cardsPorOta = new Map<string, { id: string; referencia_externa: string | null }[]>();
      for (const c of cards ?? []) cardsPorOta.set(c.ota_referencia as string, [...(cardsPorOta.get(c.ota_referencia as string) ?? []), c as { id: string; referencia_externa: string | null }]);
      for (const [ota, refsDaOta] of porOtaArq) {
        const cs = cardsPorOta.get(ota) ?? [];
        if (refsDaOta.length !== 1 || cs.length !== 1) continue;
        const [novaRef] = refsDaOta, card = cs[0];
        if (!card.referencia_externa || card.referencia_externa === novaRef) continue;
        await db.from("reservas").update({ referencia_externa: novaRef }).eq("id", card.id);
      }
    }
  }

  const refs = reservas.map((r) => r.referencia);
  // e-mail do hóspede lido da "Confirmação de Reserva" do Hotel Link (a planilha vai deixar de trazer e-mail e telefone)
  const contatos = new Map<string, string>();
  {
    const { data: cs } = await db.from("contatos_reserva").select("referencia, email").eq("pousada_id", pousadaId).in("referencia", refs.length ? refs : ["-"]);
    for (const c of cs ?? []) if (c.email) contatos.set(c.referencia as string, c.email as string);
  }
  const { data: existentes, error: errExist } = await db.from("reservas")
    .select("id, referencia_externa, titular, telefone, cancelada_em, checkin_em, fnrh_reserva_id, check_in, check_out, adultos, criancas, ota_referencia, pre_chegadas(id)").eq("pousada_id", pousadaId).in("referencia_externa", refs.length ? refs : ["-"]);
  if (errExist) return { ok: false, mensagem: "O banco ainda não está pronto para a importação. Rode as migrações 0005 e 0007 no Supabase." };
  type Existente = {
    id: string; titular: string | null; telefone: string | null; pre_chegadas: unknown; cancelada_em: string | null; checkin_em: string | null; fnrh_reserva_id: string | null;
    check_in: string; check_out: string; adultos: number; criancas: number; ota_referencia: string | null;
  };
  const porRef = new Map((existentes ?? []).map((r) => [r.referencia_externa as string, r as unknown as Existente]));
  // valor da reserva (migração 0011); sem a coluna, importa normalmente sem o valor
  const { error: semValor } = await db.from("reservas").select("valor_total").limit(1);
  // situação no sistema de reservas (migração 0023): usada para não dar chegada automática a quem foi "No-show"
  const { error: semStatus } = await db.from("reservas").select("status_sistema").limit(1);
  const status = (r: (typeof reservas)[number]) => (semStatus ? {} : { status_sistema: (r.status || "").slice(0, 40) || null });
  const valores = (r: (typeof reservas)[number]) => {
    if (semValor) return {};
    const v: { valor_total?: number; valor_pago?: number } = {};
    if (r.valorTotal != null) v.valor_total = r.valorTotal;
    if (r.valorPago != null) v.valor_pago = r.valorPago;
    return v;
  };

  let criadas = 0, atualizadas = 0, canceladas = 0, valoresPassados = 0, vinculadas = 0, passadasCriadas = 0;

  // vínculo automático: reserva nova da planilha × card criado à mão (sem nº) com a mesma data de check-in.
  // Só liga quando o casamento é único dos dois lados (nome compatível, telefone ou e-mail); senão vira card novo.
  const statusValido = (s: string) => /confirm|check.?in|hospedad|in.?house|checked.?in/i.test(s) && !/check.?out/i.test(s);
  const novas = reservas.filter((r) => !porRef.has(r.referencia) && statusValido(r.status) && r.checkOut >= hoje && r.checkOut > r.checkIn);
  const fichaDaReserva = new Map<string, { id: string; unidade_id: string | null; telefone: string | null }>();
  if (novas.length) {
    const dias = [...new Set(novas.map((r) => r.checkIn))];
    const { data: soltas, error: semVinculo } = await db.from("reservas")
      .select("id, titular, telefone, check_in, unidade_id, hospedes_reserva(papel, hospedes(nome, telefone, email))")
      .eq("pousada_id", pousadaId).is("referencia_externa", null).is("cancelada_em", null).is("descartada_em", null).in("check_in", dias);
    if (!semVinculo && soltas?.length) {
      type Solta = { id: string; titular: string; telefone: string | null; check_in: string; unidade_id: string | null; hospedes_reserva: { papel: string; hospedes: { nome: string | null; telefone: string | null; email: string | null } | null }[] };
      const fichas = (soltas as unknown as Solta[]).map((c) => ({ id: c.id, dia: c.check_in, p: pessoaDoCard(c), card: c }));
      const daPlanilha = novas.map((r) => ({ id: r.referencia, dia: r.checkIn, p: { nomes: [r.titular], telefones: [r.telefone], emails: [r.email] } }));
      for (const par of paresUnicos(fichas, daPlanilha))
        fichaDaReserva.set(par.reserva.id, { id: par.ficha.card.id, unidade_id: par.ficha.card.unidade_id, telefone: par.ficha.card.telefone });
    }
  }
  const ignoradas: string[] = [...(avisos ?? [])];
  const datasAtualizadas: string[] = [];
  for (const r of reservas) {
    const quem = r.titular || r.referencia;
    const atualCard = porRef.get(r.referencia);
    if (atualCard?.cancelada_em) {
      // card cancelado no painel: continua cancelado, mas guarda o valor (se for vinculado depois, o valor vai junto)
      const v = valores(r);
      if (Object.keys(v).length) await db.from("reservas").update(v).eq("id", atualCard.id);
      ignoradas.push(`${quem}: card cancelado no painel (mantido cancelado)`); continue;
    }
    if (/cancel/i.test(r.status) && atualCard && !atualCard.checkin_em) {
      // cancelada na planilha: cancela o card (e a ficha no governo, se já tinha ido)
      if (atualCard.fnrh_reserva_id) {
        try { await cancelarNoGoverno(pousadaId, atualCard.fnrh_reserva_id); }
        catch { ignoradas.push(`${quem}: cancelada na planilha, mas a ficha do governo não pôde ser cancelada (cancele pelo card)`); continue; }
      }
      const { error } = await db.from("reservas").update({
        cancelada_em: new Date().toISOString(), cancelada_por: autorId,
        ...(atualCard.fnrh_reserva_id ? { fnrh_status: "nao_enviado", fnrh_reserva_id: null, fnrh_concluida: false } : {}),
      }).eq("id", atualCard.id);
      if (!error) { canceladas++; await db.from("fnrh_envios").delete().eq("reserva_id", atualCard.id); }
      continue;
    }
    // confirmada ou já hospedada no sistema (status "Check-in"/"Hospedado"): entra no painel — quem já chegou também precisa da ficha
    const valida = statusValido(r.status);
    if (r.checkOut < hoje || !valida) {
      // estadia que já terminou (no sistema fica "Check-out") ou fora do fluxo: não cria nem muda card,
      // só completa o valor de quem já está no painel (relatório de notas fiscais)
      const v = valores(r);
      if (atualCard && !/cancel/i.test(r.status) && Object.keys(v).length) { await db.from("reservas").update(v).eq("id", atualCard.id); valoresPassados++; }
      else if (!atualCard && valida && opcoes.passadas && r.checkOut > r.checkIn) {
        // pediu para trazer estadias que já terminaram (para emitir nota fiscal atrasada): o card já nasce
        // como "Saiu" — não entra na fila do WhatsApp, não recebe link e não vai para a FNRH
        const { error } = await db.from("reservas").insert({
          titular: r.titular || "Hóspede", telefone: r.telefone.replace(/\D/g, "") || null,
          check_in: r.checkIn, check_out: r.checkOut,
          adultos: Math.min(200, Math.max(1, r.adultos)), criancas: Math.min(200, Math.max(0, r.criancas)),
          unidade_id: await idUnidade(r.quarto), origem: r.origem || null,
          ota_referencia: ehOta(r.origem) ? r.otaReferencia || r.referencia : null, ...v,
          checkout_em: `${r.checkOut}T12:00:00-03:00`,
          pousada_id: pousadaId, referencia_externa: r.referencia, token: randomBytes(12).toString("hex"), criado_por: autorId,
        });
        if (error) ignoradas.push(`${quem}: não foi possível criar (estadia já terminou)`); else passadasCriadas++;
      }
      else ignoradas.push(`${quem}: ${!valida ? `status "${r.status || "sem status"}"` : "estadia já terminou"}`);
      continue;
    }
    if (r.checkOut <= r.checkIn) { ignoradas.push(`${quem}: datas inválidas`); continue; }
    const dados = {
      titular: r.titular || "Hóspede",
      // estrangeiro (+1, +351…) fica com "+" para o WhatsApp não colocar 55 na frente
      telefone: r.telefone.replace(/\D/g, "") ? (r.telefone.trim().startsWith("+") && !r.telefone.replace(/\D/g, "").startsWith("55") ? "+" : "") + r.telefone.replace(/\D/g, "") : null,
      check_in: r.checkIn,
      check_out: r.checkOut,
      adultos: Math.min(200, Math.max(1, r.adultos)),
      criancas: Math.min(200, Math.max(0, r.criancas)),
      unidade_id: await idUnidade(r.quarto),
      origem: r.origem || null,
      ota_referencia: ehOta(r.origem) ? r.otaReferencia || r.referencia : null,
      ...valores(r), ...status(r),
      // e-mail do hóspede (para o lembrete automático do check-in online); sem e-mail válido, não apaga o que já tinha
      ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((r.email ?? "").trim()) ? { email: (r.email ?? "").trim().toLowerCase() }
        : contatos.has(r.referencia) ? { email: contatos.get(r.referencia)! } : {}),
    };
    const atual = porRef.get(r.referencia);
    if (atual) {
      const jaFez = Array.isArray(atual.pre_chegadas) ? atual.pre_chegadas.length > 0 : !!atual.pre_chegadas;
      if (jaFez) {
        // já fez o check-in online: não mexe nos dados da estadia, só atualiza o valor (pode ter mudado no sistema)
        // e as datas de entrada e saída, se mudaram no sistema de reservas (também na ficha do governo, se já foi enviada)
        const v = valores(r);
        const mudouDatas = r.checkIn !== atual.check_in || r.checkOut !== atual.check_out;
        let datas: { check_in?: string; check_out?: string } = {};
        if (mudouDatas) {
          const de = `${atual.check_in.slice(8, 10)}/${atual.check_in.slice(5, 7)}–${atual.check_out.slice(8, 10)}/${atual.check_out.slice(5, 7)}`;
          const para = `${r.checkIn.slice(8, 10)}/${r.checkIn.slice(5, 7)}–${r.checkOut.slice(8, 10)}/${r.checkOut.slice(5, 7)}`;
          if (atual.fnrh_reserva_id) {
            try {
              await atualizarDatasReserva(pousadaId, atual.fnrh_reserva_id, {
                numero: numeroReserva(atual.id), ota: atual.ota_referencia ?? "", adultos: atual.adultos, menores: atual.criancas,
                entrada: r.checkIn, saida: r.checkOut,
              });
              datas = { check_in: r.checkIn, check_out: r.checkOut };
              datasAtualizadas.push(`${quem}: ${de} → ${para} (também na ficha do governo)`);
            } catch (e) {
              const motivo = e instanceof ErroFnrh ? e.message.slice(0, 160) : "sem resposta";
              ignoradas.push(`${quem}: datas mudaram (${de} → ${para}), mas o governo não aceitou a mudança na ficha — ajuste no portal FNRH (${motivo})`);
            }
          } else {
            datas = { check_in: r.checkIn, check_out: r.checkOut };
            datasAtualizadas.push(`${quem}: ${de} → ${para}`);
          }
        }
        await db.from("reservas").update({ ...v, ...datas, ...status(r) }).eq("id", atual.id);
        if (!Object.keys(datas).length) ignoradas.push(`${quem}: já fez o check-in online (mantida como está)`);
        continue;
      }
      // telefone já válido no card (pode ter sido corrigido à mão no painel): a planilha não sobrescreve
      const foneCard = (atual.telefone ?? "").replace(/\D/g, "");
      const { telefone, titular, unidade_id, ...semQuarto } = dados;
      // sem quarto na planilha ("Unallocated" ou vazio): mantém o chalé que o card já tinha
      const resto = unidade_id ? { ...semQuarto, unidade_id } : semQuarto;
      // sem nome na origem (ex.: Stays sem consultar o cliente de novo): mantém o nome que já está no card
      // nome mascarado (Hotel Link esconde o nome fora da janela de 14 dias, "S**** M*****"): mantém o nome completo do card
      const base = r.titular.trim() && !(nomeMascarado(r.titular) && !nomeMascarado(atual.titular ?? "*")) ? { ...resto, titular } : resto;
      const { error } = await db.from("reservas").update(foneCard.length >= 10 ? base : { ...base, telefone }).eq("id", atual.id);
      if (error) ignoradas.push(`${quem}: não foi possível atualizar`); else atualizadas++;
    } else if (fichaDaReserva.has(r.referencia)) {
      // card criado à mão para este hóspede: recebe nº, canal e valor (datas e nome digitados pela equipe ficam)
      const f = fichaDaReserva.get(r.referencia)!;
      const { error } = await db.from("reservas").update({
        referencia_externa: r.referencia, ota_referencia: dados.ota_referencia, origem: dados.origem, ...valores(r),
        unidade_id: f.unidade_id ?? dados.unidade_id, telefone: f.telefone ?? dados.telefone, vinculada_em: new Date().toISOString(),
      }).eq("id", f.id);
      if (error) ignoradas.push(`${quem}: não foi possível ligar ao card já existente`); else vinculadas++;
    } else {
      const { error } = await db.from("reservas").insert({
        ...dados, pousada_id: pousadaId, referencia_externa: r.referencia, token: randomBytes(12).toString("hex"), criado_por: autorId,
      });
      if (error) ignoradas.push(`${quem}: não foi possível criar`); else criadas++;
    }
  }

  // reservas do painel que sumiram da planilha (planilha ou e-mail; a Stays tem regra própria): o sistema de reservas pode
  // ter cancelado sem a planilha trazer a linha "Cancelada". Só AVISA — quem cancela é a equipe, pelo botão.
  let faltando: FaltouNaPlanilha[] = [];
  let planilhaParcial = false;
  if (!extra.fonte && reservas.length) {
    const entradasArq = reservas.map((r) => r.checkIn).sort();
    const { data: ativas } = await db.from("reservas")
      .select("id, titular, check_in, check_out, referencia_externa")
      .eq("pousada_id", pousadaId).not("referencia_externa", "is", null)
      .is("cancelada_em", null).is("descartada_em", null).is("checkin_em", null).is("checkout_em", null)
      .gte("check_in", entradasArq[0]).lte("check_in", entradasArq[entradasArq.length - 1]).gte("check_out", hoje);
    const naPlanilha = new Set(refs);
    const lista = ativas ?? [];
    const ausentes = lista.filter((a) => !naPlanilha.has(a.referencia_externa as string));
    // planilha parcial (ex.: exportada pela DATA DA RESERVA, não pela data de chegada): a maioria das reservas do
    // período não vem nela e não dá para saber quem foi cancelado. Só lista quando a planilha cobre o período (≥ 80%).
    planilhaParcial = lista.length > 0 && (lista.length - ausentes.length) / lista.length < 0.8;
    if (!planilhaParcial)
      faltando = ausentes
        .map((a) => ({ id: a.id as string, titular: (a.titular as string) || "Hóspede", checkIn: a.check_in as string, checkOut: a.check_out as string }))
        .sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  }

  revalidatePath("/painel");
  const partes = [`${criadas} nova(s)`, `${atualizadas} atualizada(s)`];
  if (datasAtualizadas.length) partes.push(`${datasAtualizadas.length} com datas novas (já tinham feito o check-in online)`);
  if (canceladas) partes.push(`${canceladas} cancelada(s) na planilha`);
  if (vinculadas) partes.push(`${vinculadas} ligada(s) a card já existente`);
  if (passadasCriadas) partes.push(`${passadasCriadas} estadia(s) já encerrada(s) trazida(s) para as notas fiscais`);
  if (valoresPassados) partes.push(`valor completado em ${valoresPassados} estadia(s) que já terminaram`);
  if (ignoradas.length) partes.push(`${ignoradas.length} ignorada(s)`);
  const aviso = extra.aviso ?? "";
  // período coberto pela planilha: ajuda a perceber quando o arquivo veio filtrado (ex.: só check-outs de um mês)
  const br = (d: string) => d.split("-").reverse().join("/");
  const entradas = reservas.map((r) => r.checkIn).sort(), saidas = reservas.map((r) => r.checkOut).sort();
  const periodo = reservas.length ? ` ${extra.fonte ?? "A planilha"} tinha ${reservas.length} reserva(s), com check-in de ${br(entradas[0])} a ${br(entradas[entradas.length - 1])} e check-out até ${br(saidas[saidas.length - 1])}.${extra.fonte ? "" : " Se faltou alguém, confira o filtro de datas usado ao exportar do sistema de reservas."}` : "";
  const sumiram = faltando.length
    ? ` Atenção: ${faltando.length} reserva(s) do painel não vieram nesta planilha e podem ter sido canceladas no sistema de reservas: ${faltando.map((f) => `${f.titular} (${br(f.checkIn).slice(0, 5)})`).join(", ")}. Se foram canceladas, cancele no painel.`
    : planilhaParcial
      ? " A planilha não trouxe todas as reservas do período (parece exportada pela data em que a reserva foi feita). Para o app achar as canceladas, exporte pela data de chegada e com as canceladas incluídas."
      : "";
  return { ok: true, mensagem: `Importação concluída: ${partes.join(", ")}.${aviso}${periodo}${sumiram}`, detalhes: [...datasAtualizadas.map((d) => `Datas atualizadas — ${d}`), ...ignoradas], ligacaoSalva: usouLigacao, faltando };
}
