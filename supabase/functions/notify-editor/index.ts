import { createClient } from "npm:@supabase/supabase-js@2.91.1";

Deno.serve(async (request) => {
  const origin = request.headers.get("Origin") || "";
  const allowed = ["https://www.therealafrica.co", "https://therealafrica.co", "http://localhost:5173"].includes(origin);
  const cors = {
    ...(allowed ? { "Access-Control-Allow-Origin": origin } : {}),
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (request.method === "OPTIONS") return new Response(null, { headers: cors });
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers: cors });

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return Response.json({ error: "Sign in required" }, { status: 401, headers: cors });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return Response.json({ error: "Sign in required" }, { status: 401, headers: cors });

  let manuscriptId: string;
  try { manuscriptId = String((await request.json()).manuscript_id || ""); }
  catch { return Response.json({ error: "Invalid request" }, { status: 400, headers: cors }); }

  const { data: article, error } = await supabase.from("writer_article_manuscripts")
    .select("id,writer_id,title,byline,status,version")
    .eq("id", manuscriptId).eq("writer_id", user.id).eq("status", "submitted").maybeSingle();
  if (error || !article) return Response.json({ error: "Submitted article not found" }, { status: 404, headers: cors });

  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EDITOR_REVIEW_FROM");
  const to = Deno.env.get("EDITOR_REVIEW_EMAIL");
  if (!key || !from || !to) return Response.json({ error: "Editorial email is not configured" }, { status: 503, headers: cors });

  const reviewUrl = `https://www.therealafrica.co/admin/writers/articles/${article.id}`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `writer-article-${article.id}-${article.version}`,
    },
    body: JSON.stringify({
      from, to: [to], reply_to: user.email,
      subject: `Article ready for review: ${article.title}`,
      text: `${article.byline} submitted a new article for editorial review.\n\n${article.title}\n\nOpen the private review page: ${reviewUrl}\n\nSign in to approve publication or request changes.`,
    }),
  });
  if (!response.ok) {
    console.error("Editorial email failed", response.status);
    return Response.json({ error: "Could not deliver editorial email" }, { status: 502, headers: cors });
  }
  return Response.json({ ok: true }, { headers: cors });
});
