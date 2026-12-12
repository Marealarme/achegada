-- A Chegada · migração 0023 — chegada e saída automáticas no horário da pousada
-- Rode uma vez no Supabase (projeto Achegada): SQL Editor → New query → colar → Run.

-- Horário oficial de check-in e check-out de cada pousada. A rotina das 23h30 registra no governo
-- quem a equipe não marcou: chegada no dia da entrada (neste horário) e saída no dia da saída (neste horário).
alter table public.pousadas add column if not exists hora_checkin time not null default '15:00';
alter table public.pousadas add column if not exists hora_checkout time not null default '12:00';

-- Situação da reserva no sistema de reservas (Hotel Link, Stays…), copiada a cada importação.
-- Serve para não registrar chegada automática de quem ficou como "No-show".
alter table public.reservas add column if not exists status_sistema text;
