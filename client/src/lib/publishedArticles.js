import { supabase } from "./supabase";

export function formatPublishedArticle(row) {
  return {
    ...row,
    author: row.author,
    date: new Date(row.published_at).toLocaleDateString("en-US", {
      year: "numeric", month: "long", day: "numeric",
    }),
    heroImage: row.hero_image,
    heroImageAlt: row.hero_image_alt,
    heroImageCredit: row.hero_image_credit,
    heroShape: "banner",
  };
}

export async function getPublishedArticles() {
  const { data, error } = await supabase.from("published_articles")
    .select("slug,title,author,summary,hero_image,hero_image_alt,hero_image_credit,published_at")
    .order("published_at", { ascending: false });
  if (error) throw error;
  return (data || []).map(formatPublishedArticle);
}

export async function getPublishedArticle(slug) {
  const { data, error } = await supabase.from("published_articles")
    .select("slug,title,author,summary,body,hero_image,hero_image_alt,hero_image_credit,published_at")
    .eq("slug", slug).maybeSingle();
  if (error) throw error;
  return data ? formatPublishedArticle(data) : null;
}
