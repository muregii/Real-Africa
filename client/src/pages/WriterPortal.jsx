import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/authContext";
import {
  BookOpen, Check, ChevronDown, CircleDollarSign, Clock3,
  FileText, LogOut, Plus, Search, Send, ShieldCheck, Sparkles,
} from "lucide-react";
import "./writer-portal.css";

const STATUS_LABELS = {
  proposal_received: "Proposal received",
  editorial_review: "Editorial review",
  approved: "Approved to report",
  writing: "Reporting & writing",
  fact_check: "Fact check",
  scheduled: "Ready to publish",
  published: "Published",
  payout_processing: "Payout processing",
  paid: "Paid",
  declined: "Not moving forward",
};

const PUBLIC_STAGES = Object.keys(STATUS_LABELS);
const EMPTY_FORM = {
  writer_name: "",
  founder_name: "",
  business_size_band: "",
  evidence_type: "",
  evidence_note: "",
  pitch_proposal: "",
  additional_comments: "",
};

const BUSINESS_SIZE_OPTIONS = [
  ["below_10000", "Below $10,000"],
  ["around_10000", "Around $10,000"],
  ["around_100000", "Around $100,000"],
  ["around_500000", "Around $500,000"],
  ["above_1000000", "Above $1,000,000"],
];

const BUSINESS_SIZE_LABELS = Object.fromEntries(BUSINESS_SIZE_OPTIONS);

const PITCH_STEPS = [
  { key: "writer_name", title: "What is your full name?", hint: "We’ll attach this name to your pitch.", type: "text", required: true },
  { key: "founder_name", title: "Who is the founder or entrepreneur whose story you want to tell?", hint: "Use the name readers would recognize.", type: "text", required: true },
  { key: "business_size_band", title: "How big is their business?", hint: "Estimates are fine. Choose the closest range.", type: "choice", required: true, options: BUSINESS_SIZE_OPTIONS },
  { key: "evidence_type", title: "Is that figure yearly revenue or estimated valuation?", hint: "Choose what the estimate represents.", type: "choice", required: true, options: [["revenue", "Revenue"], ["valuation", "Valuation"]] },
  { key: "evidence_note", title: "How did you arrive at the estimate?", hint: "Share reliable sources or briefly explain how you worked it out. Optional, but helpful.", type: "textarea", required: false, placeholder: "Add a source link or explain your estimate…" },
  { key: "pitch_proposal", title: "Why should we cover them?", hint: "Describe the untold angle, why readers may be inspired, and why the story matters now. Keep it to 150 words.", type: "textarea", required: true, maxWords: 150, placeholder: "What makes this founder’s story worth telling now?" },
  { key: "additional_comments", title: "Any other comments?", hint: "Optional.", type: "textarea", required: false, placeholder: "Anything else the editorial team should know?" },
];

function wordCount(value) {
  return value.trim() ? value.trim().split(/\s+/).length : 0;
}

async function fetchEditorialDeskRequest(query) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    return await query.abortSignal(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

function formatMoney(amount) {
  return new Intl.NumberFormat("en-KE", {
    style: "currency", currency: "KES", maximumFractionDigits: 0,
  }).format(Number(amount || 0));
}

function localDateTimeValue(value) {
  if (!value) return "";
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function addBusinessDays(value, days) {
  if (!value) return "";
  const date = new Date(value);
  let added = 0;
  while (added < days) {
    date.setDate(date.getDate() + 1);
    if (date.getDay() !== 0 && date.getDay() !== 6) added += 1;
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function StatusPill({ status }) {
  return <span className={`writer-status writer-status--${status || "proposal_received"}`}>
    <span />{STATUS_LABELS[status] || "Proposal received"}
  </span>;
}

function StoryProgress({ status }) {
  if (status === "declined") return <p className="writer-declined-note">This idea won’t move forward as an assignment.</p>;
  const progress = {
    proposal_received: 0, editorial_review: 0, approved: 1, writing: 2,
    fact_check: 3, scheduled: 4, published: 4, payout_processing: 4, paid: 5,
  }[status] ?? 0;
  const steps = ["Proposal", "Approved", "Writing", "Fact check", "Published", "Paid"];
  return <div className="writer-progress" aria-label={`Story progress: ${steps[progress]}`}>
    {steps.map((step, index) => <div className={`writer-progress-step${index <= progress ? " is-complete" : ""}${index === progress ? " is-current" : ""}`} key={step}>
      {index > 0 && <span className="writer-progress-line" />}
      <i>{index < progress ? <Check size={10} /> : index + 1}</i><small>{step}</small>
    </div>)}
  </div>;
}

function WriterPortal() {
  const { user, profile } = useAuth();
  const [stories, setStories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(() => ({
    ...EMPTY_FORM,
    writer_name: profile?.full_name || profile?.display_name || user?.user_metadata?.name || "",
  }));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [currentStep, setCurrentStep] = useState(0);
  const [draftReady, setDraftReady] = useState(false);
  const [draftCloudAvailable, setDraftCloudAvailable] = useState(true);
  const [draftExists, setDraftExists] = useState(false);
  const [draftStatus, setDraftStatus] = useState("loading");
  const [draftError, setDraftError] = useState("");
  const [manuscriptsBySubmission, setManuscriptsBySubmission] = useState({});

  useEffect(() => {
    const accountName = profile?.full_name || profile?.display_name || user?.user_metadata?.full_name || user?.user_metadata?.name;
    if (accountName) setForm((current) => current.writer_name ? current : { ...current, writer_name: accountName });
  }, [profile?.full_name, profile?.display_name, user?.user_metadata?.full_name, user?.user_metadata?.name]);

  const loadDraft = useCallback(async () => {
    if (!user?.id) return;
    const { data, error } = await supabase
      .from("writer_story_drafts")
      .select("draft_data")
      .eq("writer_id", user.id)
      .maybeSingle();

    if (error) {
      setDraftCloudAvailable(false);
      setDraftStatus("unavailable");
      setDraftError("Draft saving is temporarily unavailable. You can still submit a pitch.");
    } else if (data?.draft_data) {
      const { _current_step, ...savedAnswers } = data.draft_data;
      setForm((current) => ({ ...current, ...savedAnswers }));
      if (Number.isInteger(_current_step) && _current_step >= 0 && _current_step < PITCH_STEPS.length) {
        setCurrentStep(_current_step);
      }
      setDraftExists(true);
      setDraftStatus("saved");
      setDraftError("");
    } else {
      setDraftStatus("empty");
    }
    setDraftReady(true);
  }, [user?.id]);

  const loadStories = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    setLoadError("");
    const { data, error } = await supabase
      .from("writer_story_submissions")
      .select("id, founder_name, company_name, story_angle, pitch_proposal, public_status, agreed_fee_kes, is_qualified, payout_paid_at, created_at, updated_at")
      .eq("writer_id", user.id)
      .order("created_at", { ascending: false });
    if (error) {
      setLoadError(error.code === "42P01" || error.code === "PGRST205"
        ? "Your contributor account is ready. Story submissions are being connected; please try again shortly."
        : "We couldn’t load your stories. Check your connection and try again.");
      setStories([]);
    } else {
      setStories(data || []);
    }
    setLoading(false);
  }, [user?.id]);

  useEffect(() => { loadStories(); }, [loadStories]);
  useEffect(() => { loadDraft(); }, [loadDraft]);
  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    supabase.from("writer_article_manuscripts").select("id,submission_id,status").eq("writer_id", user.id)
      .then(({ data }) => { if (active) setManuscriptsBySubmission(Object.fromEntries((data || []).map((item) => [item.submission_id, item]))); });
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    if (!draftReady || !draftCloudAvailable || !user?.id) return undefined;
    const hasAnswers = Object.entries(form).some(([key, value]) => key !== "writer_name" && String(value || "").trim());
    if (!hasAnswers) return undefined;

    setDraftStatus("saving");
    const timeout = window.setTimeout(async () => {
      const { error } = await supabase.from("writer_story_drafts").upsert({
        writer_id: user.id,
        draft_data: { ...form, _current_step: currentStep },
      }, { onConflict: "writer_id" });

      if (error) {
        setDraftCloudAvailable(false);
        setDraftStatus("error");
        setDraftError("We couldn’t save this draft. Please try again before leaving the page.");
      } else {
        setDraftExists(true);
        setDraftStatus("saved");
        setDraftError("");
      }
    }, 650);

    return () => window.clearTimeout(timeout);
  }, [form, currentStep, draftReady, draftCloudAvailable, user?.id]);

  const stats = useMemo(() => {
    const paid = stories.filter((story) => story.payout_paid_at);
    const published = stories.filter((story) => ["published", "payout_processing", "paid"].includes(story.public_status));
    const due = published.filter((story) => !story.payout_paid_at);
    return {
      inProgress: stories.filter((story) => !["published", "payout_processing", "paid", "declined"].includes(story.public_status)).length,
      earned: paid.reduce((sum, story) => sum + Number(story.agreed_fee_kes || 0), 0),
      due: due.reduce((sum, story) => sum + Number(story.agreed_fee_kes || 0), 0),
    };
  }, [stories]);

  const updateField = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));

  const persistDraft = async () => {
    if (!draftCloudAvailable || !user?.id) return false;
    setDraftStatus("saving");
    const { error } = await supabase.from("writer_story_drafts").upsert({
      writer_id: user.id,
      draft_data: { ...form, _current_step: currentStep },
    }, { onConflict: "writer_id" });
    if (error) {
      setDraftStatus("error");
      setDraftError("We couldn’t save this draft. Please try again before leaving the page.");
      return false;
    }
    setDraftExists(true);
    setDraftStatus("saved");
    setDraftError("");
    return true;
  };

  const handleStepSubmit = (event) => {
    event.preventDefault();
    const step = PITCH_STEPS[currentStep];
    const answer = String(form[step.key] || "").trim();
    if (step.required && !answer) {
      setNotice("Please answer this question to continue.");
      return;
    }
    if (step.maxWords && wordCount(answer) > step.maxWords) {
      setNotice(`Keep this answer to ${step.maxWords} words or fewer.`);
      return;
    }
    setNotice("");
    if (currentStep < PITCH_STEPS.length - 1) setCurrentStep((stepIndex) => stepIndex + 1);
    else submitStory();
  };

  const submitStory = async () => {
    setSaving(true);
    setNotice("");
    const { error } = await supabase.from("writer_story_submissions").insert({
      writer_name: form.writer_name.trim() || profile?.full_name || profile?.display_name || user.email || "Contributor",
      writer_id: user.id,
      founder_name: form.founder_name.trim(),
      founder_role: "Founder / entrepreneur",
      company_name: "",
      business_size_band: form.business_size_band,
      company_country: "",
      story_angle: form.pitch_proposal.trim(),
      why_now: form.pitch_proposal.trim(),
      pitch_proposal: form.pitch_proposal.trim(),
      additional_comments: form.additional_comments.trim() || null,
      evidence_type: form.evidence_type,
      evidence_amount_usd: null,
      evidence_url: null,
      evidence_note: form.evidence_note.trim() || null,
      interview_preference: "email_questions",
    });
    setSaving(false);
    if (error) {
      setNotice(error.code === "42P01" || error.code === "PGRST205"
        ? "The submissions database is not connected yet. Your proposal hasn’t been sent."
        : error.message || "We couldn’t submit this story. Please try again.");
      return;
    }
    if (draftCloudAvailable) await supabase.from("writer_story_drafts").delete().eq("writer_id", user.id);
    setForm({ ...EMPTY_FORM, writer_name: form.writer_name });
    setDraftExists(false);
    setDraftStatus("empty");
    setCurrentStep(0);
    setShowForm(false);
    setNotice("Story submitted. The Real Africa editorial team will review your idea.");
    await loadStories();
  };

  return <main className="writer-portal">
    <div className="writer-shell">
      <header className="writer-topbar">
        <Link to="/" className="writer-brand" aria-label="The Real Africa home">
          <span className="writer-brand-mark">R</span><span>THE REAL AFRICA<small>WRITER STUDIO</small></span>
        </Link>
        <nav aria-label="Writer portal navigation">
          <a href="#stories">My stories</a>
          <a href="#earnings">Earnings</a>
          {profile?.role?.toLowerCase() === "admin" && <Link to="/admin/writers">Editorial desk</Link>}
          <button className="writer-signout" onClick={() => supabase.auth.signOut()}><LogOut size={16} /> Sign out</button>
        </nav>
      </header>

      <section className="writer-welcome">
        <div>
          <p className="writer-kicker"><Sparkles size={15} /> YOUR CONTRIBUTOR DESK</p>
          <h1>Good stories start<br /><em>with a good question.</em></h1>
          <p className="writer-lede">Pitch the African founder story you think the world should know. Follow its progress and see your earnings, all in one place.</p>
        </div>
        <div className="writer-welcome-card">
          <span className="welcome-card-icon"><BookOpen size={19} /></span>
          <div><strong>Your next story starts here</strong><p>Research the hook before you reach out. We handle founder outreach after your pitch is approved.</p></div>
          <button onClick={() => { if (!draftExists) setCurrentStep(0); setShowForm(true); document.getElementById("stories")?.scrollIntoView({ behavior: "smooth" }); }} aria-label="Recommend someone to get covered"><Plus size={18} /></button>
        </div>
      </section>

      <section className="writer-stats" id="earnings" aria-label="Your account summary">
        <article><span className="stat-icon stat-icon--lavender"><FileText size={18} /></span><div><small>IN THE PIPELINE</small><strong>{loading ? "—" : stats.inProgress}</strong><span>stories in progress</span></div></article>
        <article><span className="stat-icon stat-icon--green"><CircleDollarSign size={19} /></span><div><small>EARNED</small><strong>{loading ? "—" : formatMoney(stats.earned)}</strong><span>paid for published work</span></div></article>
        <article><span className="stat-icon stat-icon--peach"><Clock3 size={18} /></span><div><small>AWAITING PAYOUT</small><strong>{loading ? "—" : formatMoney(stats.due)}</strong><span>paid after publication</span></div></article>
      </section>

      <section className="writer-content" id="stories">
        <div className="writer-section-heading">
          <div><p className="writer-kicker">YOUR WORK</p><h2>Story ideas & assignments</h2><p>From first pitch to publication, you’ll always know where things stand.</p></div>
          <button className="writer-primary" onClick={() => { if (!draftExists) setCurrentStep(0); setShowForm(true); }}><Plus size={17} /> {draftExists ? "Continue your draft" : "Recommend someone"}</button>
        </div>

        {notice && <div className="writer-notice" role="status"><Check size={17} />{notice}</div>}
          {showForm && (() => {
          const step = PITCH_STEPS[currentStep];
          const answer = String(form[step.key] || "");
          const canContinue = !step.required || Boolean(answer.trim());
          const tooManyWords = Boolean(step.maxWords && wordCount(answer) > step.maxWords);
          const progress = ((currentStep + 1) / PITCH_STEPS.length) * 100;
          return <div className="writer-pitch-overlay">
            <form className="writer-pitch-form" role="dialog" aria-modal="true" aria-labelledby="pitch-question" onSubmit={handleStepSubmit}>
              <div className="pitch-progress-head"><span>THE REAL AFRICA · STORY RECOMMENDATION</span><span>{currentStep + 1} / {PITCH_STEPS.length}</span></div>
              <div className="pitch-progress-track"><span style={{ width: `${progress}%` }} /></div>
              <div className="pitch-question-area">
                <p className="writer-kicker">QUESTION {String(currentStep + 1).padStart(2, "0")}</p>
                <h2 id="pitch-question">{step.title}</h2>
                <p className="pitch-question-hint">{step.hint}</p>
                {step.type === "choice" ? <div className="pitch-choice-list" role="group" aria-label={step.title}>
                  {step.options.map(([value, label], index) => <button
                    type="button"
                    className={`pitch-choice${form[step.key] === value ? " is-selected" : ""}`}
                    key={value}
                    onClick={() => { setForm((current) => ({ ...current, [step.key]: value })); setNotice(""); }}
                  ><kbd>{index + 1}</kbd><span>{label}</span><i>{form[step.key] === value ? <Check size={17} /> : "↵"}</i></button>)}
                </div> : step.type === "textarea" ? <div className="pitch-answer-wrap">
                  <textarea
                    autoFocus
                    name={step.key}
                    value={answer}
                    onChange={updateField}
                    rows={step.key === "pitch_proposal" ? 6 : 4}
                    placeholder={step.placeholder}
                    aria-describedby={step.maxWords ? "pitch-word-count" : undefined}
                  />
                  {step.maxWords && <small id="pitch-word-count" className={tooManyWords ? "is-over-limit" : ""}>{wordCount(answer)} / {step.maxWords} words</small>}
                </div> : <input
                  autoFocus
                  className="pitch-text-answer"
                  name={step.key}
                  value={answer}
                  onChange={updateField}
                  placeholder={step.key === "writer_name" ? "Your full name" : "Founder or entrepreneur’s name"}
                  autoComplete={step.key === "writer_name" ? "name" : "off"}
                />}
              <div className="pitch-saved-status" role="status">
                {draftStatus === "loading" ? "Checking for a saved draft…" : draftStatus === "saving" ? "Saving your draft…" : draftStatus === "saved" ? "Your draft is saved to your account" : draftStatus === "unavailable" || draftStatus === "error" ? draftError : "Your answers save as you go"}
                </div>
                {notice && <p className="pitch-validation" role="alert">{notice}</p>}
              </div>
              <div className="writer-form-footer pitch-form-footer">
                <button type="button" className="writer-secondary" onClick={() => { setNotice(""); setCurrentStep((stepIndex) => Math.max(0, stepIndex - 1)); }} disabled={currentStep === 0}><span aria-hidden="true">←</span> Back</button>
                <div>
                  <button type="button" className="pitch-save-exit" onClick={async () => { const saved = await persistDraft(); if (saved) setShowForm(false); }}>Save and come back later</button>
                  <button type="submit" className="writer-primary" disabled={saving || !canContinue || tooManyWords}>
                    {saving ? "Sending…" : currentStep === PITCH_STEPS.length - 1 ? <><Send size={16} /> Submit recommendation</> : <>Continue <span aria-hidden="true">→</span></>}
                  </button>
                </div>
              </div>
              <p className="pitch-form-footnote">You can return to a saved draft from your account menu. We’ll confirm any assignment and fee before reporting begins. We only contact contributors from therealafrica.co or therealafrica.co@gmail.com.</p>
            </form>
          </div>;
        })()}

        {loadError && <div className="writer-empty"><div className="empty-icon"><Clock3 size={22} /></div><h3>We’re getting your desk ready</h3><p>{loadError}</p><button className="writer-secondary" onClick={loadStories}>Try again</button></div>}
        {!loadError && loading && <div className="writer-empty"><div className="empty-icon"><Clock3 size={22} /></div><p>Loading your stories…</p></div>}
        {!loadError && !loading && stories.length === 0 && !showForm && !draftExists && <div className="writer-empty"><div className="empty-icon"><Search size={22} /></div><h3>Your next great story is out there</h3><p>Start with a founder and a hook worth investigating. We’ll take it from there together.</p><button className="writer-secondary" onClick={() => { setCurrentStep(0); setShowForm(true); }}><Plus size={16} /> Recommend someone to get covered</button></div>}
        {!loading && stories.length > 0 && <div className="writer-story-list">{stories.map((story) => <article className="writer-story" key={story.id}>
          <span className="story-avatar">{(story.company_name || story.founder_name)?.[0]?.toUpperCase() || "R"}</span>
          <div className="story-main"><div className="story-title-row"><h3>{story.company_name || story.founder_name || "Founder recommendation"}</h3><StatusPill status={story.public_status} /></div><p>{story.company_name && `${story.founder_name} · `}{story.pitch_proposal || story.story_angle}</p><span className="story-updated">Updated {new Date(story.updated_at || story.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span><StoryProgress status={story.public_status} />{(["approved", "writing", "fact_check", "scheduled"].includes(story.public_status) || manuscriptsBySubmission[story.id]) && <Link className="writer-article-link" to={`/writer-portal/articles/${story.id}`}>{manuscriptsBySubmission[story.id]?.status === "submitted" ? "View submitted article" : manuscriptsBySubmission[story.id]?.status === "published" ? "View article record" : manuscriptsBySubmission[story.id] ? "Continue article" : "Write article"}</Link>}</div>
          <div className="story-fee"><small>ASSIGNMENT FEE</small><strong>{story.agreed_fee_kes ? formatMoney(story.agreed_fee_kes) : "Set after approval"}</strong><span>{story.payout_paid_at ? "Paid" : ["published", "payout_processing"].includes(story.public_status) ? "Due after publication" : story.is_qualified ? "Qualified company" : "Confirmed on approval"}</span></div>
        </article>)}</div>}
      </section>

      <section className="writer-process">
        <div><p className="writer-kicker">A CLEAR, COLLABORATIVE PROCESS</p><h2>Pitch. Report. Get published.</h2><p>We work with you at every editorial milestone.</p><div className="writer-pay-note"><CircleDollarSign size={17} /><span><strong>KES 1,000</strong> for qualified companies (over $1M valuation, $100K+ annual revenue, or $100K+ raised). <strong>KES 500</strong> otherwise. Paid after publication.</span></div></div>
        <div className="process-steps"><span><i>01</i> Pitch & research</span><b></b><span><i>02</i> Approval & outreach</span><b></b><span><i>03</i> Write & fact-check</span><b></b><span><i>04</i> Publish & get paid</span></div>
      </section>

      <footer className="writer-footer"><span>THE REAL AFRICA <i>·</i> Stories shaping the continent</span><a href="mailto:therealafrica.co@gmail.com">Questions? Reach our editorial team</a></footer>
    </div>
  </main>;
}

const ADMIN_STATUSES = PUBLIC_STAGES.map((status) => [status, STATUS_LABELS[status]]);

export function WriterEditorialDesk() {
  const [stories, setStories] = useState([]);
  const [manuscriptsBySubmission, setManuscriptsBySubmission] = useState({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [savingId, setSavingId] = useState("");
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setMessage("");
    setLoadError(false);

    let submissions;
    try {
      const { data, error } = await fetchEditorialDeskRequest(
        supabase.from("writer_story_submissions").select("*").order("created_at", { ascending: false }),
      );
      if (error) throw error;
      submissions = data || [];
      setStories(submissions.map((story) => ({ ...story, internal: {} })));
    } catch (error) {
      console.error("Editorial desk submissions failed to load:", error);
      setStories([]);
      setMessage("Couldn’t load submissions. Check your connection, then try again.");
      setLoadError(true);
      return;
    } finally {
      setLoading(false);
    }

    if (!submissions.length) return;

    try {
      const ids = submissions.map((story) => story.id);
      const { data: internal, error } = await fetchEditorialDeskRequest(
        supabase.from("writer_story_internal").select("*").in("submission_id", ids),
      );
      if (error) throw error;
      const internalById = new Map((internal || []).map((item) => [item.submission_id, item]));
      setStories((current) => current.map((story) => ({ ...story, internal: internalById.get(story.id) || {} })));
    } catch (error) {
      console.error("Editorial desk team follow-up details failed to load:", error);
      setMessage("Submissions loaded, but team follow-up details are unavailable. Retry to sync them.");
      setLoadError(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let active = true;
    supabase.from("writer_article_manuscripts").select("id,submission_id,status,version,title")
      .then(({ data }) => { if (active) setManuscriptsBySubmission(Object.fromEntries((data || []).map((item) => [item.submission_id, item]))); });
    return () => { active = false; };
  }, []);
  const visible = stories.filter((story) => (filter === "all" || story.public_status === filter) &&
    `${story.company_name} ${story.founder_name} ${story.profiles?.full_name || ""}`.toLowerCase().includes(search.toLowerCase()));
  const reviewQueue = Object.values(manuscriptsBySubmission).filter((item) => item.status === "submitted");

  const changeStatus = async (story, public_status) => {
    setSavingId(story.id);
    const is_qualified = story.is_qualified;
    const agreed_fee_kes = public_status === "approved" ? (is_qualified === true ? 1000 : 500) : story.agreed_fee_kes;
    const payout_paid_at = public_status === "paid" ? (story.payout_paid_at || new Date().toISOString()) : story.payout_paid_at;
    const patch = { public_status, is_qualified, agreed_fee_kes, payout_paid_at };
    const { error } = await supabase.from("writer_story_submissions").update(patch).eq("id", story.id);
    if (error) setMessage(error.message || "Couldn’t update this story.");
    else { setStories((items) => items.map((item) => item.id === story.id ? { ...item, ...patch } : item)); setMessage("Story updated."); }
    setSavingId("");
  };

  const updateOps = async (story, changes) => {
    const { error } = await supabase.from("writer_story_internal").upsert({ submission_id: story.id, ...changes }, { onConflict: "submission_id" });
    setMessage(error ? "Couldn’t save the internal follow-up details." : "Internal follow-up saved.");
    if (!error) load();
  };

  return <main className="editorial-desk"><div className="desk-shell">
    <header className="desk-top"><Link to="/writer-portal" className="desk-brand"><span className="writer-brand-mark">R</span> EDITORIAL DESK</Link><Link to="/writer-portal">Back to writer view</Link></header>
    <div className="desk-heading"><p className="writer-kicker"><ShieldCheck size={15} /> INTERNAL · THE REAL AFRICA TEAM</p><h1>Editorial desk</h1><p>Review pitches, move assignments through the shared editorial stages, and record team-only follow-up.</p></div>
    {reviewQueue.length > 0 && <section className="desk-review-queue"><h2>Articles awaiting your approval</h2>{reviewQueue.map((item) => <p key={item.id}><Link to={`/admin/writers/articles/${item.id}`}>{item.title || "Untitled article"} · submission {item.version}</Link></p>)}</section>}
    <div className="desk-toolbar"><div className="desk-search"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search founder, company, writer" /></div><select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All stages</option>{ADMIN_STATUSES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></div>
    {message && <div className="desk-message" role="status"><span>{message}</span>{loadError && <button type="button" className="desk-retry" onClick={load}>Retry</button>}</div>}
    {loading ? <p className="desk-loading">Loading submissions…</p> : <div className="desk-list">{visible.map((story) => <article className="desk-card" key={story.id}>
      <div className="desk-card-head"><div><span className="writer-kicker">{story.writer_name || "Contributor"}</span><h2>{story.company_name || "Founder recommendation"} <small>· {story.founder_name}</small></h2></div><StatusPill status={story.public_status} /></div>
      <p className="desk-angle">{story.pitch_proposal || story.story_angle}</p>{manuscriptsBySubmission[story.id] && <p><Link className="writer-article-link" to={`/admin/writers/articles/${manuscriptsBySubmission[story.id].id}`}>{manuscriptsBySubmission[story.id].status === "submitted" ? "Review submitted article" : `View article · ${manuscriptsBySubmission[story.id].status.replaceAll("_", " ")}`}</Link></p>}{story.evidence_note && <p className="desk-angle"><strong>Estimate source:</strong> {story.evidence_note}</p>}{story.additional_comments && <p className="desk-angle"><strong>Additional comments:</strong> {story.additional_comments}</p>}<div className="desk-evidence"><span>{BUSINESS_SIZE_LABELS[story.business_size_band] || story.evidence_type}{story.evidence_type ? ` · ${story.evidence_type}` : ""}{!story.business_size_band && story.evidence_amount_usd ? ` · $${Number(story.evidence_amount_usd).toLocaleString("en-US")}` : ""}</span>{story.evidence_url && <a href={story.evidence_url} target="_blank" rel="noreferrer">Evidence source</a>}<span>Fee: {story.agreed_fee_kes ? formatMoney(story.agreed_fee_kes) : "Not set"}</span></div>
      <div className="desk-controls"><label>Writer-visible status<select value={story.public_status} onChange={(event) => changeStatus(story, event.target.value)} disabled={savingId === story.id}>{ADMIN_STATUSES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label><label>Confirmed qualification<select value={story.is_qualified == null ? "pending" : story.is_qualified ? "yes" : "no"} onChange={(event) => { const value = event.target.value; const is_qualified = value === "pending" ? null : value === "yes"; const agreed_fee_kes = story.public_status === "approved" && value !== "pending" ? (is_qualified ? 1000 : 500) : story.agreed_fee_kes; supabase.from("writer_story_submissions").update({ is_qualified, agreed_fee_kes }).eq("id", story.id).then(({ error }) => { setMessage(error ? "Couldn’t update company qualification." : "Company qualification saved."); if (!error) load(); }); }}><option value="pending">Needs confirmation</option><option value="yes">Qualified · KES 1,000</option><option value="no">Not qualified · KES 500</option></select></label></div>
      <details className="desk-internal"><summary><ChevronDown size={15} /> Team follow-up log <span>Hidden from writer</span></summary><InternalLog story={story} onSave={updateOps} /></details>
    </article>)}{!visible.length && <div className="desk-empty"><h2>No pitches in this view</h2><p>New writer submissions will appear here.</p></div>}</div>}
  </div></main>;
}

function InternalLog({ story, onSave }) {
  const [ops, setOps] = useState(story.internal || {});
  const set = (key, value) => setOps((current) => ({ ...current, [key]: value }));
  return <div className="internal-form">
    <p>Team-only notes for outreach and post-publication follow-up. Writers see the shared article status only.</p>
    <label>Founder response<select value={ops.founder_response || "pending"} onChange={(event) => set("founder_response", event.target.value)}><option value="pending">Awaiting reply</option><option value="replied">Replied</option><option value="no_reply">No reply</option></select></label>
    <label>Participation format<select value={ops.interview_format || story.interview_preference || "email_questions"} onChange={(event) => set("interview_format", event.target.value)}><option value="email_questions">Short email questions</option><option value="written_interview">Written interview</option><option value="video_interview">Remote video interview</option></select></label>
    <label>Founder repost<select value={ops.founder_repost || "pending"} onChange={(event) => set("founder_repost", event.target.value)}><option value="pending">Not yet</option><option value="yes">Reposted</option><option value="no">Did not repost</option></select></label>
    <label>Outreach sent<input type="datetime-local" value={localDateTimeValue(ops.outreach_sent_at)} onChange={(event) => { const timestamp = event.target.value ? new Date(event.target.value).toISOString() : null; set("outreach_sent_at", timestamp); if (timestamp) set("planned_publish_at", addBusinessDays(event.target.value, 7)); }} /></label>
    <label>Planned publish date<input type="date" value={ops.planned_publish_at || ""} onChange={(event) => set("planned_publish_at", event.target.value || null)} /></label>
    <label className="internal-wide">Outreach email draft<textarea rows={4} value={ops.outreach_email_draft || ""} onChange={(event) => set("outreach_email_draft", event.target.value)} placeholder="Draft the story angle, publish date, and interview options before the Real Africa team sends it." /></label>
    <label>Published article link<input type="url" value={ops.published_url || ""} onChange={(event) => set("published_url", event.target.value)} placeholder="Blog article URL" /></label>
    <label>LinkedIn post link<input type="url" value={ops.linkedin_post_url || ""} onChange={(event) => set("linkedin_post_url", event.target.value)} placeholder="Company or founder post" /></label>
    <label>Tracked company link<input type="url" value={ops.tracked_company_link || ""} onChange={(event) => set("tracked_company_link", event.target.value)} placeholder="UTM or affiliate URL" /></label>
    <label>Seven-day follow-up<input type="datetime-local" value={localDateTimeValue(ops.follow_up_at)} onChange={(event) => set("follow_up_at", event.target.value ? new Date(event.target.value).toISOString() : null)} /></label>
    <label>Commercial follow-up<select value={ops.commercial_follow_up || "pending"} onChange={(event) => set("commercial_follow_up", event.target.value)}><option value="pending">Not discussed</option><option value="affiliate">Affiliate link</option><option value="pr_package">PR package</option><option value="not_applicable">Not applicable</option></select></label>
    <label>Quote graphics sent<select value={ops.quote_graphics_sent ? "yes" : "no"} onChange={(event) => set("quote_graphics_sent", event.target.value === "yes")}><option value="no">Not yet</option><option value="yes">Two graphics sent</option></select></label>
    <label>Impressions<input type="number" min="0" value={ops.impressions ?? ""} onChange={(event) => set("impressions", event.target.value === "" ? null : Number(event.target.value))} /></label>
    <label>Followers gained<input type="number" min="0" value={ops.followers_gained ?? ""} onChange={(event) => set("followers_gained", event.target.value === "" ? null : Number(event.target.value))} /></label>
    <label>Tracked link clicks<input type="number" min="0" value={ops.link_clicks ?? ""} onChange={(event) => set("link_clicks", event.target.value === "" ? null : Number(event.target.value))} /></label>
    <label className="internal-wide">Suggested repost caption<textarea rows={2} value={ops.repost_caption || ""} onChange={(event) => set("repost_caption", event.target.value)} placeholder="Caption to share with the founder." /></label>
    <label className="internal-wide">Outreach and follow-up notes<textarea rows={2} value={ops.team_notes || ""} onChange={(event) => set("team_notes", event.target.value)} placeholder="Outreach date, founder materials, seven-day results, PR or affiliate follow-up." /></label>
    <button className="writer-primary" onClick={() => onSave(story, ops)}>Save team log</button>
  </div>;
}

export default WriterPortal;
