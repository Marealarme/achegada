-- Lembrete do check-in online pelo WhatsApp (número único do A Chegada, API oficial da Meta) — adicional pago.
-- pousadas.adicional_whatsapp: contratou o adicional (gravado só pelo webhook do Stripe, ou à mão para isenta).
-- pousadas.lembrete_whatsapp: a pousada ligou o envio em Configurações.
-- reservas.lembretes_whatsapp / lembrete_whatsapp_em: quantas mensagens saíram (máx. 3) e quando foi a última.
alter table public.pousadas add column if not exists adicional_whatsapp boolean not null default false;
alter table public.pousadas add column if not exists lembrete_whatsapp boolean not null default false;
alter table public.reservas add column if not exists lembretes_whatsapp integer not null default 0;
alter table public.reservas add column if not exists lembrete_whatsapp_em timestamptz;
-- Resposta automática do número do A Chegada: guarda quando cada telefone recebeu a última (no máx. 1 a cada 6 h).
-- Só o servidor (chave de serviço) lê e grava: RLS ligado e nenhuma regra para a equipe.
create table if not exists public.whatsapp_respostas (
  numero text primary key,
  pousada_id uuid references public.pousadas(id) on delete set null,
  respondido_em timestamptz not null default now()
);
alter table public.whatsapp_respostas enable row level security;
