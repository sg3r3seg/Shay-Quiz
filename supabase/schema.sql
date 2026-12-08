create table if not exists shay_quiz_state (id text primary key, data jsonb not null);
-- בלי policies: רק מפתח ה-service בצד השרת יכול לגשת
alter table shay_quiz_state enable row level security;
