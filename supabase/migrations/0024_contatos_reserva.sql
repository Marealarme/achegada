-- E-mail do hóspede lido do e-mail "Confirmação de Reserva" do Hotel Link (o Hotel Link vai apagar e-mail e telefone
-- da planilha). Fica guardado pelo nº da reserva até a importação criar o card; só o servidor lê e grava (sem regra de acesso
-- para a equipe: RLS ligada e nenhuma política).
create table if not exists public.contatos_reserva (
  pousada_id uuid not null references public.pousadas(id) on delete cascade,
  referencia text not null,
  email text,
  nome text,
  recebido_em timestamptz not null default now(),
  primary key (pousada_id, referencia)
);
alter table public.contatos_reserva enable row level security;
