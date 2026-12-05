-- Manuscripts stay private until an editor publishes an immutable public copy.
create table public.writer_article_manuscripts (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique references public.writer_story_submissions(id) on delete cascade,
  writer_id uuid not null references auth.users(id) on delete cascade,
  byline text not null default '',
  title text not null default '',
  summary text not null default '',
  body text not null default '',
  hero_image_path text,
  hero_image_alt text not null default '',
  hero_image_credit text not null default '',
  source_notes text not null default '',
  status text not null default 'draft' check (status in ('draft', 'submitted', 'changes_requested', 'published')),
  editor_feedback text not null default '',
  version integer not null default 0 check (version >= 0),
  submitted_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint manuscript_title_length check (char_length(title) <= 180),
  constraint manuscript_summary_length check (char_length(summary) <= 400),
  constraint manuscript_body_length check (char_length(body) <= 100000),
  constraint manuscript_credit_length check (char_length(hero_image_credit) <= 250),
  constraint manuscript_image_owner check (
    hero_image_path is null or hero_image_path like writer_id::text || '/' || submission_id::text || '/%'
  )
);
create index writer_article_manuscripts_writer_idx on public.writer_article_manuscripts (writer_id, updated_at desc);
create index writer_article_manuscripts_review_idx on public.writer_article_manuscripts (status, submitted_at desc);
alter table public.writer_article_manuscripts enable row level security;
revoke all on public.writer_article_manuscripts from public, anon, authenticated;
grant select on public.writer_article_manuscripts to authenticated;
grant insert (submission_id, writer_id, byline, title, summary, body, hero_image_path, hero_image_alt, hero_image_credit, source_notes)
  on public.writer_article_manuscripts to authenticated;
grant update (byline, title, summary, body, hero_image_path, hero_image_alt, hero_image_credit, source_notes)
  on public.writer_article_manuscripts to authenticated;

create policy "Writers see own manuscripts and editors see all"
  on public.writer_article_manuscripts for select to authenticated
  using (writer_id = (select auth.uid()) or (select private.is_real_africa_admin()));
create policy "Assigned writers create manuscripts"
  on public.writer_article_manuscripts for insert to authenticated
  with check (
    writer_id = (select auth.uid()) and status = 'draft'
    and exists (
      select 1 from public.writer_story_submissions s
      where s.id = submission_id and s.writer_id = (select auth.uid())
        and s.public_status in ('approved', 'writing', 'fact_check', 'scheduled')
    )
  );
create policy "Writers edit only open manuscripts"
  on public.writer_article_manuscripts for update to authenticated
  using (writer_id = (select auth.uid()) and status in ('draft', 'changes_requested'))
  with check (writer_id = (select auth.uid()) and status in ('draft', 'changes_requested'));

create table public.published_articles (
  id uuid primary key references public.writer_article_manuscripts(id),
  slug text not null unique,
  title text not null,
  author text not null,
  summary text not null,
  body text not null,
  hero_image text,
  hero_image_alt text not null default '',
  hero_image_credit text not null default '',
  published_at timestamptz not null default now()
);
create index published_articles_date_idx on public.published_articles (published_at desc);
alter table public.published_articles enable row level security;
revoke all on public.published_articles from public, anon, authenticated;
grant select on public.published_articles to anon, authenticated;
create policy "Everyone reads approved articles" on public.published_articles
  for select to anon, authenticated using (true);

create or replace function private.touch_writer_article_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
revoke all on function private.touch_writer_article_updated_at() from public, anon, authenticated;
create trigger writer_article_touch_updated_at before update on public.writer_article_manuscripts
  for each row execute function private.touch_writer_article_updated_at();

-- The status transition and public copy happen in one database transaction.
create or replace function public.submit_writer_article(manuscript_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare m public.writer_article_manuscripts;
begin
  if (select auth.uid()) is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into m from public.writer_article_manuscripts where id = manuscript_id for update;
  if not found or m.writer_id <> (select auth.uid()) or m.status not in ('draft', 'changes_requested') then
    raise exception 'This manuscript cannot be submitted' using errcode = '42501';
  end if;
  if char_length(trim(m.title)) < 5 or char_length(trim(m.summary)) < 20
    or char_length(trim(m.body)) < 100 or char_length(trim(m.byline)) < 2 then
    raise exception 'Add a title, byline, summary and complete article before submitting' using errcode = '23514';
  end if;
  if m.hero_image_path is not null and (trim(m.hero_image_alt) = '' or trim(m.hero_image_credit) = '') then
    raise exception 'Add image alt text and credit before submitting' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.writer_story_submissions s where s.id = m.submission_id
      and s.writer_id = m.writer_id and s.public_status in ('approved', 'writing', 'fact_check', 'scheduled')
  ) then raise exception 'The assignment is not open for writing' using errcode = '42501'; end if;
  update public.writer_article_manuscripts set status = 'submitted', version = version + 1,
    submitted_at = now(), editor_feedback = '' where id = manuscript_id returning version into m.version;
  return m.version;
end;
$$;
revoke all on function public.submit_writer_article(uuid) from public, anon;
grant execute on function public.submit_writer_article(uuid) to authenticated;

create or replace function public.review_writer_article(manuscript_id uuid, decision text, feedback text default '')
returns text language plpgsql security definer set search_path = '' as $$
declare m public.writer_article_manuscripts; new_slug text;
begin
  if not (select private.is_real_africa_admin()) then
    raise exception 'Editorial access required' using errcode = '42501';
  end if;
  select * into m from public.writer_article_manuscripts where id = manuscript_id for update;
  if not found or m.status <> 'submitted' then
    raise exception 'Only submitted manuscripts can be reviewed' using errcode = '23514';
  end if;
  if decision = 'request_changes' then
    if char_length(trim(feedback)) < 5 then raise exception 'Give the writer actionable feedback' using errcode = '23514'; end if;
    update public.writer_article_manuscripts set status = 'changes_requested', editor_feedback = trim(feedback)
      where id = manuscript_id;
    update public.writer_story_submissions set public_status = 'writing' where id = m.submission_id;
    return 'changes_requested';
  elsif decision = 'publish' then
    new_slug := trim(both '-' from lower(regexp_replace(trim(m.title), '[^a-zA-Z0-9]+', '-', 'g')))
      || '-' || substr(replace(m.id::text, '-', ''), 1, 8);
    insert into public.published_articles
      (id, slug, title, author, summary, body, hero_image, hero_image_alt, hero_image_credit)
    values (m.id, new_slug, trim(m.title), trim(m.byline), trim(m.summary), m.body,
      case when m.hero_image_path is null then null
        else 'https://vwihwajqmppjeynhsjgj.supabase.co/storage/v1/object/public/writer-article-images/' || m.hero_image_path end,
      m.hero_image_alt, m.hero_image_credit);
    update public.writer_article_manuscripts set status = 'published', published_at = now() where id = manuscript_id;
    update public.writer_story_submissions set public_status = 'published' where id = m.submission_id;
    return new_slug;
  end if;
  raise exception 'Unknown editorial decision' using errcode = '23514';
end;
$$;
revoke all on function public.review_writer_article(uuid, text, text) from public, anon;
grant execute on function public.review_writer_article(uuid, text, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('writer-article-images', 'writer-article-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy "Writers upload images for their assignments" on storage.objects for insert to authenticated
with check (
  bucket_id = 'writer-article-images'
  and split_part(name, '/', 1) = (select auth.uid())::text
  and exists (
    select 1 from public.writer_story_submissions s
    where s.id::text = split_part(name, '/', 2)
      and s.writer_id = (select auth.uid())
      and s.public_status in ('approved', 'writing', 'fact_check', 'scheduled')
  )
);
