import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/authContext";
import { articleBodyForDisplay } from "../lib/articleBody";
import "./writer-article.css";

const FIELDS = ["byline", "title", "summary", "body", "hero_image_path", "hero_image_alt", "hero_image_credit", "source_notes"];
const EMPTY = Object.fromEntries(FIELDS.map((field) => [field, ""]));
const OPEN_ASSIGNMENTS = ["approved", "writing", "fact_check", "scheduled"];
const imageUrl = (path) => path ? supabase.storage.from("writer-article-images").getPublicUrl(path).data.publicUrl : "";

function ArticlePreview({ article }) {
  return <div className="article-preview">
    <p className="article-preview__eyebrow">{article.status === "published" ? "PUBLISHED ARTICLE" : "PREVIEW · NOT PUBLIC"}</p>
    <h2>{article.title || "Untitled article"}</h2>
    <p className="article-preview__byline">By {article.byline || "Contributor"}</p>
    <p className="article-preview__summary">{article.summary}</p>
    {article.hero_image_path && <figure><img src={imageUrl(article.hero_image_path)} alt={article.hero_image_alt} /><figcaption>{article.hero_image_credit}</figcaption></figure>}
    <div className="article-preview__body"><ReactMarkdown remarkPlugins={[remarkGfm]}>{articleBodyForDisplay(article.body) || "Your article preview will appear here."}</ReactMarkdown></div>
  </div>;
}

export default function WriterArticle() {
  const { submissionId } = useParams();
  const { user, profile } = useAuth();
  const [assignment, setAssignment] = useState(null);
  const [manuscript, setManuscript] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState("");

  const load = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    const [assignmentResult, draftResult] = await Promise.all([
      supabase.from("writer_story_submissions").select("id,writer_id,writer_name,founder_name,public_status,agreed_fee_kes").eq("id", submissionId).eq("writer_id", user.id).maybeSingle(),
      supabase.from("writer_article_manuscripts").select("*").eq("submission_id", submissionId).maybeSingle(),
    ]);
    if (assignmentResult.error || draftResult.error) setMessage("We couldn’t load this assignment. Please try again.");
    setAssignment(assignmentResult.data);
    setManuscript(draftResult.data);
    setForm(draftResult.data ? Object.fromEntries(FIELDS.map((field) => [field, draftResult.data[field] || ""])) : { ...EMPTY, byline: profile?.full_name || assignmentResult.data?.writer_name || "" });
    setLoading(false);
  }, [user?.id, submissionId, profile?.full_name]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { document.title = "Write article | The Real Africa"; return () => { document.title = "The Real Africa"; }; }, []);

  const editable = !manuscript || ["draft", "changes_requested"].includes(manuscript.status);
  useEffect(() => {
    if (!manuscript || !editable || busy) return undefined;
    const changed = FIELDS.some((field) => (form[field] || "") !== (manuscript[field] || ""));
    if (!changed) return undefined;
    setAutoSaveStatus("Unsaved changes");
    const timeout = window.setTimeout(async () => {
      const values = Object.fromEntries(FIELDS.map((field) => [field, form[field] || ""]));
      values.hero_image_path ||= null;
      const { data, error } = await supabase.from("writer_article_manuscripts")
        .update(values).eq("id", manuscript.id).select("*").single();
      if (error) setAutoSaveStatus("Autosave failed. Use Save draft before leaving.");
      else { setManuscript(data); setAutoSaveStatus("Draft saved"); }
    }, 1500);
    return () => window.clearTimeout(timeout);
  }, [form, manuscript, editable, busy]);
  const save = async () => {
    const values = Object.fromEntries(FIELDS.map((field) => [field, String(form[field] || "").trim()]));
    values.hero_image_path ||= null;
    const query = manuscript
      ? supabase.from("writer_article_manuscripts").update(values).eq("id", manuscript.id)
      : supabase.from("writer_article_manuscripts").insert({ ...values, submission_id: submissionId, writer_id: user.id });
    const { data, error } = await query.select("*").single();
    if (error) throw error;
    setManuscript(data);
    setForm(Object.fromEntries(FIELDS.map((field) => [field, data[field] || ""])));
    return data;
  };

  const handleSave = async (event) => {
    event.preventDefault();
    setBusy(true); setMessage("");
    try { await save(); setMessage("Draft saved to your account."); }
    catch (error) { setMessage(error.message || "Couldn’t save the draft."); }
    finally { setBusy(false); }
  };

  const uploadImage = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setMessage("Choose a JPEG, PNG or WebP image under 5 MB."); return;
    }
    setBusy(true); setMessage("");
    try {
      await save();
      const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file.type];
      const path = `${user.id}/${submissionId}/${crypto.randomUUID()}.${extension}`;
      const { error } = await supabase.storage.from("writer-article-images").upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      setForm((current) => ({ ...current, hero_image_path: path }));
      setMessage("Image uploaded. Add its alt text and credit, then save the draft.");
    } catch (error) { setMessage(error.message || "Couldn’t upload the image."); }
    finally { setBusy(false); event.target.value = ""; }
  };

  const submit = async () => {
    setBusy(true); setMessage("");
    try {
      const saved = await save();
      const { error } = await supabase.rpc("submit_writer_article", { manuscript_id: saved.id });
      if (error) throw error;
      await load();
      const notification = await supabase.functions.invoke("notify-editor", { body: { manuscript_id: saved.id } });
      setMessage(notification.error
        ? "Article submitted for review. The editorial desk has it, but the email notification could not be sent."
        : "Article submitted. The editor has been notified by email.");
    } catch (error) { setMessage(error.message || "Couldn’t submit the article."); }
    finally { setBusy(false); }
  };

  if (loading) return <main className="writer-article-page"><p role="status">Loading assignment…</p></main>;
  if (!assignment) return <main className="writer-article-page"><p>This assignment was not found in your account.</p><Link to="/writer-portal">Back to your stories</Link></main>;
  if (!OPEN_ASSIGNMENTS.includes(assignment.public_status) && !manuscript) return <main className="writer-article-page"><p>This pitch needs editorial approval before you can write an article.</p><Link to="/writer-portal">Back to your stories</Link></main>;

  return <main className="writer-article-page">
    <Link to="/writer-portal">← Your stories</Link>
    <header><p className="writer-kicker">WRITER STUDIO · {assignment.founder_name}</p><h1>Write your article</h1><p>Save your work, preview it, then send the finished version for editorial review.</p></header>
    {message && <p className="article-workflow-message" role="status">{message}</p>}
    {manuscript?.editor_feedback && <aside className="article-feedback"><h2>Editor’s feedback</h2><p>{manuscript.editor_feedback}</p></aside>}
    {manuscript?.status === "submitted" && <p className="article-workflow-message">Submitted for review. Your draft is locked until the editor responds.</p>}
    {manuscript?.status === "published" && <p className="article-workflow-message">Published. <Link to="/articles">View the articles page</Link>.</p>}
    <div className="article-workflow-tabs"><button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Edit</button><button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button></div>
    {autoSaveStatus && <p className="article-field-hint" role="status">{autoSaveStatus}</p>}
    {preview ? <ArticlePreview article={form} /> : <form onSubmit={handleSave} className="article-composer" aria-labelledby="composer-heading">
      <h2 id="composer-heading">Article draft</h2>
      <label htmlFor="article-byline">Byline</label><input id="article-byline" name="byline" maxLength={120} autoComplete="name" value={form.byline} onChange={(event) => setForm({ ...form, byline: event.target.value })} disabled={!editable || busy} />
      <label htmlFor="article-title">Headline</label><input id="article-title" name="title" maxLength={180} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} disabled={!editable || busy} />
      <label htmlFor="article-summary">Summary</label><textarea id="article-summary" name="summary" maxLength={400} rows={3} value={form.summary} onChange={(event) => setForm({ ...form, summary: event.target.value })} disabled={!editable || busy} />
      <label htmlFor="article-body">Article body</label><p className="article-field-hint" id="article-body-hint">Press Enter to start a new paragraph. For a section heading, type ## followed by a space and the heading. Add source links where readers need them.</p><textarea id="article-body" name="body" rows={18} aria-describedby="article-body-hint" value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} disabled={!editable || busy} />
      <label htmlFor="article-image">Hero image (optional)</label><input id="article-image" name="hero_image" type="file" accept="image/jpeg,image/png,image/webp" onChange={uploadImage} disabled={!editable || busy} />
      {form.hero_image_path && <p className="article-field-hint">Image uploaded. <a href={imageUrl(form.hero_image_path)} target="_blank" rel="noopener noreferrer">View image</a></p>}
      <label htmlFor="article-image-alt">Image description</label><input id="article-image-alt" name="hero_image_alt" maxLength={250} value={form.hero_image_alt} onChange={(event) => setForm({ ...form, hero_image_alt: event.target.value })} disabled={!editable || busy} />
      <label htmlFor="article-image-credit">Image credit and rights</label><input id="article-image-credit" name="hero_image_credit" maxLength={250} value={form.hero_image_credit} onChange={(event) => setForm({ ...form, hero_image_credit: event.target.value })} disabled={!editable || busy} />
      <label htmlFor="article-sources">Notes for the editor (private)</label><textarea id="article-sources" name="source_notes" rows={4} value={form.source_notes} onChange={(event) => setForm({ ...form, source_notes: event.target.value })} disabled={!editable || busy} />
      {editable && <div className="article-composer-actions"><button type="submit" disabled={busy}>Save draft</button><button type="button" onClick={submit} disabled={busy}>Submit for review</button></div>}
    </form>}
  </main>;
}

export function ArticleReview() {
  const { manuscriptId } = useParams();
  const [manuscript, setManuscript] = useState(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.from("writer_article_manuscripts").select("*").eq("id", manuscriptId).maybeSingle();
    setManuscript(data);
    if (error) setMessage("Couldn’t load the manuscript.");
    setLoading(false);
  }, [manuscriptId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { document.title = "Review article | The Real Africa"; return () => { document.title = "The Real Africa"; }; }, []);

  const decide = async (decision) => {
    if (decision === "publish" && !window.confirm("Publish this article on the public website now?")) return;
    setBusy(true); setMessage("");
    const { data, error } = await supabase.rpc("review_writer_article", { manuscript_id: manuscriptId, decision, feedback });
    if (error) setMessage(error.message || "Couldn’t save the editorial decision.");
    else { setMessage(decision === "publish" ? `Published at /articles/${data}` : "Changes requested. The writer can revise the article."); await load(); }
    setBusy(false);
  };

  return <div className="article-review-page"><Link to="/admin/writers">← Editorial desk</Link>
    <header><p className="writer-kicker">EDITORIAL REVIEW</p><h1>Review article</h1></header>
    {message && <p role="status" className="article-workflow-message">{message}</p>}
    {loading ? <p>Loading manuscript…</p> : !manuscript ? <p>Manuscript not found.</p> : <>
      <p>Status: <strong>{manuscript.status.replaceAll("_", " ")}</strong> · Submission {manuscript.version}</p>
      <ArticlePreview article={manuscript} />
      <section className="article-review-notes"><h2>Writer’s private source notes</h2><p>{manuscript.source_notes || "None supplied."}</p></section>
      {manuscript.status === "submitted" && <div className="article-review-actions">
        <label htmlFor="editor-feedback">Revision notes for the writer</label><textarea id="editor-feedback" rows={4} value={feedback} onChange={(event) => setFeedback(event.target.value)} />
        <div><button type="button" onClick={() => decide("request_changes")} disabled={busy || feedback.trim().length < 5}>Request changes</button><button type="button" onClick={() => decide("publish")} disabled={busy}>Approve and publish</button></div>
      </div>}
    </>}
  </div>;
}
