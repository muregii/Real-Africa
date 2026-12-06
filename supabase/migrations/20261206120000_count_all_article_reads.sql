-- Count reads for every article, not only the six that existed when
-- article_view_counts was created. The old check constraint rejected any other
-- slug, so "f1-in-rwanda" and writer-portal articles were never counted.
--
-- A slug is accepted if it is an article bundled with the site (listed below)
-- or an article published from the writer portal (in published_articles).
-- When an article is added to client/src/data/articles.js, add its slug here.

alter table public.article_view_counts
  drop constraint if exists article_view_counts_slug_check;

create or replace function public.record_article_read(article_slug text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_count bigint;
begin
  if not (
    article_slug = any (array[
      'what-bigs-1-5-million-raise-means-for-africa',
      'scale-leadership-peter-nduati',
      'climate-innovation-uzoma-ayogu',
      'curiosity-to-inclusion-elly-savatia',
      'navigating-borders-g-o-ouma',
      'the-sleeping-giant-africa-food-imports',
      'f1-in-rwanda'
    ])
    or exists (select 1 from public.published_articles p where p.slug = article_slug)
  ) then
    raise exception 'Unknown article: %', article_slug using errcode = '22023';
  end if;

  insert into public.article_view_counts as counts (slug, view_count)
  values (article_slug, 1)
  on conflict (slug) do update
    set view_count = counts.view_count + 1,
        updated_at = pg_catalog.now()
  returning view_count into new_count;

  return new_count;
end;
$$;

revoke all on function public.record_article_read(text) from public;
revoke all on function public.record_article_read(text) from anon, authenticated;
grant execute on function public.record_article_read(text) to anon, authenticated;
