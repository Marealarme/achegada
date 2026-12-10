-- Lembretes automáticos por e-mail com o link da ficha (check-in online).
-- reservas.email: e-mail do hóspede que vem do sistema de reservas (planilha/Stays); antes era usado só para ligar a ficha.
-- reservas.lembretes_email / lembrete_email_em: quantos e-mails o app já mandou e quando foi o último (máx. 3).
-- pousadas.lembrete_email: cada pousada liga ou desliga nas Configurações (começa desligado).
alter table public.reservas add column if not exists email text;
alter table public.reservas add column if not exists lembretes_email integer not null default 0;
alter table public.reservas add column if not exists lembrete_email_em timestamptz;
alter table public.pousadas add column if not exists lembrete_email boolean not null default false;
