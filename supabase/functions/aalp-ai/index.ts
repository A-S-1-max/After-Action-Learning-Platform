// aalp-ai: the only place the platform talks to an AI model.
//
// Actions (POST JSON { action, incident_id }):
//   status     which AI provider is selected and whether it is set up
//   organize   sort the BC's answers under the standard headings; list missing info
//   screen     check the whole review for sensitive information (rules always, AI when on)
//   interpret  interpretations, plus training suggestions cited from the reference library
//
// Security notes
// - The caller's own sign-in is used for every read and every content write, so
//   row-level security applies exactly as it does in the app. The service key is
//   used only for three things users must not do themselves: recording AI usage,
//   raising system flags, and stamping the time a review was screened.
// - Only the BC who wrote a review, while it is a draft or returned, can run
//   organize, screen or interpret on it.
// - AI output is checked here before anything is saved, and saved as pending
//   suggestions or editable sections, never as published content.
// - Incident text is never written to logs.
// - Demo accounts (the "Try it" sign-in) never reach an AI provider: for them AI
//   is off, and the sensitive-information check runs its rule-based checks only.

import { createClient } from "@supabase/supabase-js";

// A client pointed at the aalp schema.
// deno-lint-ignore no-explicit-any
type SupabaseClient = ReturnType<typeof createClient<any, "public", "aalp">>;
import { AiError, callTool, type Provider, providerStatus } from "./providers.ts";
import {
  boundary,
  type Heading,
  interpretPrompt,
  interpretTool,
  organizePrompt,
  organizeTool,
  screenPrompt,
  screenTool,
  trainingPrompt,
  trainingTool,
  wrap,
} from "./prompts.ts";
import { type Finding, norm, ruleFindings } from "./patterns.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const HOURLY_LIMIT = Number(Deno.env.get("AALP_AI_HOURLY_LIMIT_PER_USER") ?? 30);
const DAILY_LIMIT = Number(Deno.env.get("AALP_AI_DAILY_LIMIT") ?? 300);
// Optional monthly AI budget in US dollars. When estimated spend this calendar
// month (UTC) reaches it, AI pauses until the next month. The prices default to
// Claude Sonnet 5.5 list prices; set them to 0 for a free local model.
const MONTHLY_BUDGET = Number(Deno.env.get("AALP_AI_MONTHLY_BUDGET_USD") ?? 0);
const PRICE_IN = Number(Deno.env.get("AALP_AI_PRICE_INPUT_PER_MTOK") ?? 2);
const PRICE_OUT = Number(Deno.env.get("AALP_AI_PRICE_OUTPUT_PER_MTOK") ?? 10);
const NON_TEXT_HEADINGS = new Set(["timeline", "training", "resources"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class HttpError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

function corsHeaders(req: Request): Record<string, string> {
  const allowed = (Deno.env.get("AALP_ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get("origin") ?? "";
  const allow = allowed.length === 0 ? "*" : allowed.includes(origin) ? origin : allowed[0];
  return {
    "access-control-allow-origin": allow,
    "access-control-allow-headers": "authorization, content-type, apikey, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
    "vary": "origin",
  };
}

function reply(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "content-type": "application/json", "cache-control": "no-store" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Use POST." });
  try {
    return reply(req, 200, await handle(req));
  } catch (e) {
    if (e instanceof HttpError || e instanceof AiError) return reply(req, e.status, { error: e.message });
    console.error("aalp-ai unexpected error", e instanceof Error ? e.name : "unknown");
    return reply(req, 500, { error: "Something went wrong. Try again." });
  }
});

async function handle(req: Request): Promise<unknown> {
  const raw = await req.text();
  if (raw.length > 4096) throw new HttpError("Request too large.", 413);
  let body: { action?: string; incident_id?: string; overwrite_edited?: boolean };
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    throw new HttpError("Send JSON.", 400);
  }

  const auth = req.headers.get("authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError("Sign in first.", 401);

  const db = createClient(SUPABASE_URL, ANON_KEY, {
    db: { schema: "aalp" },
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    db: { schema: "aalp" },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await db.auth.getUser(token);
  if (userError || !userData?.user) throw new HttpError("Your sign-in has expired. Sign in again.", 401);
  const userId = userData.user.id;

  // "*" so this keeps working on installs from before demo accounts existed.
  const { data: member } = await admin.from("members").select("*").eq("user_id", userId).maybeSingle();
  if (!member?.active) throw new HttpError("You are not a member of this department's platform.", 403);

  const { data: settings, error: settingsError } = await admin.from("department_settings")
    .select("ai_provider, headings, questions").eq("id", 1).single();
  if (settingsError || !settings) throw new HttpError("Department settings are missing.", 500);
  const isDemo = member.is_demo === true;
  const provider = (isDemo ? "off" : settings.ai_provider) as Provider;

  if (body.action === "status") {
    const spent = provider === "off" ? 0 : await monthSpend(admin);
    return {
      provider,
      ...providerStatus(provider),
      monthly_budget_usd: MONTHLY_BUDGET > 0 ? MONTHLY_BUDGET : null,
      spent_this_month_usd: Math.round(spent * 100) / 100,
      hourly_limit_per_user: HOURLY_LIMIT,
    };
  }

  if (!["organize", "screen", "interpret"].includes(body.action ?? "")) throw new HttpError("Unknown action.", 400);
  const iid = body.incident_id ?? "";
  if (!UUID.test(iid)) throw new HttpError("Missing review id.", 400);

  const { data: canEdit } = await db.rpc("can_edit_incident", { iid });
  if (canEdit !== true) throw new HttpError("Only the Battalion Chief who wrote this review can do that while it is a draft or returned.", 403);

  const usesAi = provider !== "off";
  if (body.action !== "screen" && !usesAi) {
    throw new HttpError(isDemo ? "AI is off for demo accounts. Write these sections yourself." : "AI is turned off for this department. Write these sections yourself.", 409);
  }
  if (usesAi) await checkLimits(admin, userId);

  const ctx: Ctx = {
    db,
    admin,
    userId,
    iid,
    provider,
    headings: (settings.headings as Heading[]) ?? [],
    questions: (settings.questions as Question[]) ?? [],
  };
  if (body.action === "organize") return await organize(ctx, body.overwrite_edited === true);
  if (body.action === "screen") return await screen(ctx);
  return await interpret(ctx);
}

interface Question {
  id: string;
  heading: string;
  text: string;
}

interface Ctx {
  db: SupabaseClient;
  admin: SupabaseClient;
  userId: string;
  iid: string;
  provider: Provider;
  headings: Heading[];
  questions: Question[];
}

// ------------------------------------------------------------------ limits & usage

async function checkLimits(admin: SupabaseClient, userId: string) {
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const dayAgo = new Date(Date.now() - 86400_000).toISOString();
  const [mine, all] = await Promise.all([
    admin.from("ai_usage").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", hourAgo),
    admin.from("ai_usage").select("id", { count: "exact", head: true }).gte("created_at", dayAgo),
  ]);
  if ((mine.count ?? 0) >= HOURLY_LIMIT) throw new HttpError("You've reached the hourly AI limit. Try again later.", 429);
  if ((all.count ?? 0) >= DAILY_LIMIT) throw new HttpError("The department has reached today's AI limit. Ask an admin.", 429);
  if (MONTHLY_BUDGET > 0 && (await monthSpend(admin)) >= MONTHLY_BUDGET) {
    throw new HttpError(`This month's AI budget ($${MONTHLY_BUDGET}) is used up, so AI is paused until next month. Everything else still works.`, 402);
  }
}

// Estimated AI spend since the first of this month (UTC), from recorded token counts.
async function monthSpend(admin: SupabaseClient): Promise<number> {
  const now = new Date();
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const { data, error } = await admin.rpc("ai_tokens_since", { since });
  if (error) throw new HttpError("Could not check the AI budget.", 500);
  const row = (Array.isArray(data) ? data[0] : data) as { input_tokens?: number; output_tokens?: number } | null;
  return ((Number(row?.input_tokens ?? 0) * PRICE_IN) + (Number(row?.output_tokens ?? 0) * PRICE_OUT)) / 1_000_000;
}

async function ai<T>(ctx: Ctx, action: string, system: string, user: string, tool: Parameters<typeof callTool>[3], maxTokens: number): Promise<T> {
  try {
    const r = await callTool(ctx.provider, system, user, tool, maxTokens);
    await record(ctx, action, r.model, r.inputTokens, r.outputTokens, true);
    return r.data as T;
  } catch (e) {
    await record(ctx, action, null, null, null, false);
    throw e;
  }
}

async function record(ctx: Ctx, action: string, model: string | null, input: number | null, output: number | null, ok: boolean) {
  await ctx.admin.from("ai_usage").insert({
    user_id: ctx.userId,
    incident_id: ctx.iid,
    action,
    provider: ctx.provider,
    model,
    input_tokens: input,
    output_tokens: output,
    ok,
  });
}

// ------------------------------------------------------------------ loading the review

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error || data === null || data === undefined) throw new HttpError("Could not load the review.", 500);
  return data as NonNullable<T>;
}

async function loadReview(ctx: Ctx) {
  // Read the incident first: its content_updated_at marks the version this run covers.
  const incident = await must(ctx.db.from("incidents")
    .select("title, summary_line, incident_type, units, answers, key_lesson, content_updated_at")
    .eq("id", ctx.iid).single());
  const [missing, timeline, sections, photos, interpretations, suggestions] = await Promise.all([
    must(ctx.db.from("missing_items").select("id, heading_key, question, answer, status").eq("incident_id", ctx.iid).order("created_at")),
    must(ctx.db.from("timeline_events").select("source, time_kind, event_time, unit, event_type, description").eq("incident_id", ctx.iid).order("event_time", { nullsFirst: false })),
    must(ctx.db.from("sections").select("heading_key, body, source").eq("incident_id", ctx.iid)),
    must(ctx.db.from("photos").select("caption, sort_order").eq("incident_id", ctx.iid).order("sort_order")),
    must(ctx.db.from("interpretations").select("body, evidence, status").eq("incident_id", ctx.iid).order("created_at")),
    must(ctx.db.from("training_suggestions").select("title, body, observation, status").eq("incident_id", ctx.iid).order("created_at")),
  ]);
  return { incident, missing, timeline, sections, photos, interpretations, suggestions };
}

type Review = Awaited<ReturnType<typeof loadReview>>;

function clock(t: string | null): string {
  if (!t) return "time not recorded";
  const m = t.match(/T?(\d{2}:\d{2}(?::\d{2})?)/);
  return m ? m[1] : t;
}

// The text the AI sees. Leaves out the incident number, date and anything not needed.
function packet(ctx: Ctx, r: Review): string {
  const answers = (r.incident.answers ?? {}) as Record<string, string>;
  const lines: string[] = [];
  lines.push(`Incident type: ${r.incident.incident_type}`);
  lines.push(`Title: ${r.incident.title}`);
  if (r.incident.units) lines.push(`Units: ${r.incident.units}`);
  lines.push("", "Battalion Chief's answers:");
  for (const q of ctx.questions) {
    const a = (answers[q.id] ?? "").trim();
    if (a) lines.push(`Q: ${q.text}`, `A: ${a}`, "");
  }
  const followUps = r.missing.filter((m) => m.status !== "open" && (m.answer || m.status === "unknown"));
  if (followUps.length) {
    lines.push("Answers to follow-up questions:");
    for (const m of followUps) lines.push(`Q: ${m.question}`, `A: ${m.status === "unknown" ? "Not known." : m.answer}`, "");
  }
  if (r.timeline.length) {
    lines.push("Event timeline (from CAD and the Battalion Chief):");
    for (const t of r.timeline) {
      const when = t.time_kind === "estimate" ? `about ${clock(t.event_time)}` : clock(t.event_time);
      lines.push(`- ${[when, t.unit, t.event_type, t.description].filter(Boolean).join(" · ")}`);
    }
  }
  return lines.join("\n").slice(0, 60_000);
}

function textHeadings(ctx: Ctx): Heading[] {
  return ctx.headings.filter((h) => !NON_TEXT_HEADINGS.has(h.key));
}

function clean(s: unknown, max: number): string {
  return typeof s === "string" ? s.replaceAll("\u0000", "").trim().slice(0, max) : "";
}

// ------------------------------------------------------------------ organize

async function organize(ctx: Ctx, overwriteEdited: boolean) {
  const r = await loadReview(ctx);
  const answers = (r.incident.answers ?? {}) as Record<string, string>;
  if (!Object.values(answers).some((a) => typeof a === "string" && a.trim())) {
    throw new HttpError("Answer at least one question first.", 400);
  }
  const headings = textHeadings(ctx);
  const keys = headings.map((h) => h.key);
  if (!keys.length) throw new HttpError("No headings are set up. Ask an admin.", 400);

  const tag = boundary();
  const out = await ai<{ sections?: unknown[]; missing?: unknown[] }>(
    ctx, "organize", organizePrompt(tag, headings), wrap(tag, packet(ctx, r)), organizeTool(keys), 6000,
  );

  const existing = new Map(r.sections.map((s) => [s.heading_key, s]));
  let written = 0, kept = 0;
  const seenKeys = new Set<string>();
  for (const s of (Array.isArray(out.sections) ? out.sections : []) as { heading_key?: string; body?: string }[]) {
    const key = s.heading_key ?? "";
    const text = clean(s.body, 6000);
    if (!keys.includes(key) || !text || seenKeys.has(key)) continue;
    seenKeys.add(key);
    const prior = existing.get(key);
    if (prior && prior.source === "bc" && !overwriteEdited) {
      kept++;
      continue;
    }
    const res = prior
      ? await ctx.db.from("sections").update({ body: text, source: "ai" }).eq("incident_id", ctx.iid).eq("heading_key", key)
      : await ctx.db.from("sections").insert({ incident_id: ctx.iid, heading_key: key, body: text, source: "ai" });
    if (res.error) throw new HttpError("Could not save the organized sections.", 500);
    written++;
  }

  // Replace unanswered questions; keep anything the BC has already answered.
  const del = await ctx.db.from("missing_items").delete().eq("incident_id", ctx.iid).eq("status", "open");
  if (del.error) throw new HttpError("Could not update missing information.", 500);
  const answered = new Set(r.missing.filter((m) => m.status !== "open").map((m) => norm(m.question)));
  const rows: { incident_id: string; heading_key: string; question: string }[] = [];
  for (const m of (Array.isArray(out.missing) ? out.missing : []) as { heading_key?: string; question?: string }[]) {
    const q = clean(m.question, 500);
    const key = m.heading_key ?? "";
    if (!q || !ctx.headings.some((h) => h.key === key) || answered.has(norm(q))) continue;
    answered.add(norm(q));
    rows.push({ incident_id: ctx.iid, heading_key: key, question: q });
  }
  if (rows.length) {
    const ins = await ctx.db.from("missing_items").insert(rows);
    if (ins.error) throw new HttpError("Could not save missing information.", 500);
  }
  return { sections_written: written, sections_kept: kept, missing_added: rows.length };
}

// ------------------------------------------------------------------ screen

function screenItems(ctx: Ctx, r: Review): { location: string; text: string }[] {
  const items: { location: string; text: string }[] = [];
  const used = new Map<string, number>();
  const add = (label: string, text: string | null | undefined) => {
    if (!text || !text.trim()) return;
    let loc = label.replace(/\s+/g, " ").trim().slice(0, 100);
    const n = (used.get(loc) ?? 0) + 1;
    used.set(loc, n);
    if (n > 1) loc = `${loc} (${n})`;
    items.push({ location: loc, text: text.slice(0, 20_000) });
  };
  const answers = (r.incident.answers ?? {}) as Record<string, string>;
  add("Title", r.incident.title);
  add("One-line description", r.incident.summary_line);
  add("Units", r.incident.units);
  add("Key lesson", r.incident.key_lesson);
  for (const q of ctx.questions) add(`Answer: ${q.text}`, answers[q.id]);
  for (const [k, v] of Object.entries(answers)) {
    if (!ctx.questions.some((q) => q.id === k)) add(`Answer: ${k}`, v);
  }
  const title = (key: string) => ctx.headings.find((h) => h.key === key)?.title ?? key;
  for (const s of r.sections) add(`Section: ${title(s.heading_key)}`, s.body);
  for (const m of r.missing) add(`Follow-up: ${m.question}`, m.answer);
  r.timeline.forEach((t, i) => add(`Timeline event ${i + 1}`, [t.unit, t.event_type, t.description].filter(Boolean).join(" · ")));
  r.photos.forEach((p, i) => add(`Photo caption ${i + 1}`, p.caption));
  r.interpretations.forEach((x, i) => add(`Interpretation ${i + 1}`, [x.body, x.evidence].filter(Boolean).join("\n")));
  r.suggestions.forEach((x, i) => add(`Training suggestion ${i + 1}`, [x.title, x.body, x.observation].filter(Boolean).join("\n")));
  return items;
}

async function screen(ctx: Ctx) {
  const r = await loadReview(ctx);
  const coversVersion = r.incident.content_updated_at as string;
  const items = screenItems(ctx, r);
  const findings: Finding[] = ruleFindings(items);

  let usedAi = false;
  if (ctx.provider !== "off" && items.length) {
    const tag = boundary();
    const text = items.map((i) => `[${i.location}]\n${i.text}`).join("\n\n").slice(0, 80_000);
    const out = await ai<{ findings?: unknown[] }>(
      ctx, "screen", screenPrompt(tag), wrap(tag, text), screenTool(items.map((i) => i.location)), 3000,
    );
    usedAi = true;
    for (const f of (Array.isArray(out.findings) ? out.findings : []) as Partial<Finding>[]) {
      const item = items.find((i) => i.location === f.location);
      const excerpt = clean(f.excerpt, 500);
      // Keep only findings that quote text really in that part of the review.
      if (!item || excerpt.length < 2 || !norm(item.text).includes(norm(excerpt))) continue;
      findings.push({ location: item.location, excerpt, reason: clean(f.reason, 300) || "Possible sensitive information." });
    }
  }

  const { data: prior } = await ctx.admin.from("flags").select("location, excerpt, status").eq("incident_id", ctx.iid);
  const known = new Set((prior ?? []).filter((f) => f.status !== "fixed").map((f) => `${f.location}|${norm(f.excerpt)}`));
  const rows = [];
  for (const f of findings) {
    const key = `${f.location}|${norm(f.excerpt)}`;
    if (known.has(key)) continue;
    known.add(key);
    rows.push({
      incident_id: ctx.iid,
      location: f.location.slice(0, 120),
      excerpt: f.excerpt.slice(0, 500),
      reason: f.reason.slice(0, 500),
      raised_by_system: true,
    });
  }
  if (rows.length) {
    const ins = await ctx.admin.from("flags").insert(rows);
    if (ins.error) throw new HttpError("Could not save the flags.", 500);
  }
  // Stamp the version this check covered. Any later change makes the review need a new check.
  const upd = await ctx.admin.from("incidents").update({ screened_at: coversVersion }).eq("id", ctx.iid);
  if (upd.error) throw new HttpError("Could not record the check.", 500);

  const { count } = await ctx.admin.from("flags").select("id", { count: "exact", head: true })
    .eq("incident_id", ctx.iid).eq("status", "open");
  return { flags_added: rows.length, open_flags: count ?? 0, used_ai: usedAi };
}

// ------------------------------------------------------------------ interpret + training

interface Passage {
  id: string;
  locator: string;
  content: string;
  title: string;
  edition: string | null;
  rank: number;
}

async function interpret(ctx: Ctx) {
  const r = await loadReview(ctx);
  const answers = (r.incident.answers ?? {}) as Record<string, string>;
  if (!Object.values(answers).some((a) => typeof a === "string" && a.trim())) {
    throw new HttpError("Answer at least one question first.", 400);
  }
  const tag = boundary();
  const facts = wrap(tag, packet(ctx, r));
  const out = await ai<{ interpretations?: unknown[]; search_phrases?: unknown[] }>(
    ctx, "interpret", interpretPrompt(tag), facts, interpretTool, 3000,
  );

  const interps = ((Array.isArray(out.interpretations) ? out.interpretations : []) as { body?: string; evidence?: string }[])
    .map((i) => ({ body: clean(i.body, 4000), evidence: clean(i.evidence, 1000) }))
    .filter((i) => i.body)
    .slice(0, 6);
  const del = await ctx.db.from("interpretations").delete().eq("incident_id", ctx.iid).eq("status", "pending").eq("from_ai", true);
  if (del.error) throw new HttpError("Could not update interpretations.", 500);
  if (interps.length) {
    const ins = await ctx.db.from("interpretations").insert(interps.map((i) => ({ incident_id: ctx.iid, ...i, from_ai: true })));
    if (ins.error) throw new HttpError("Could not save interpretations.", 500);
  }

  // Find candidate passages in the department's own reference library.
  const phrases = ((Array.isArray(out.search_phrases) ? out.search_phrases : []) as unknown[])
    .map((p) => clean(p, 80)).filter(Boolean).slice(0, 5);
  phrases.push(String(r.incident.incident_type ?? "").slice(0, 60));
  const found = new Map<string, Passage>();
  for (const phrase of phrases) {
    const words = phrase.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 2);
    if (!words.length) continue;
    const { data } = await ctx.db.rpc("search_passages", { q: words.join(" or "), lim: 5 });
    for (const p of (data ?? []) as Passage[]) {
      const prior = found.get(p.id);
      if (!prior || prior.rank < p.rank) found.set(p.id, p);
    }
  }
  const passages = [...found.values()].sort((a, b) => b.rank - a.rank).slice(0, 15);
  if (!passages.length) {
    return {
      interpretations_added: interps.length,
      suggestions_added: 0,
      suggestions_dropped: 0,
      passages_found: 0,
      note: "No matching passages in the reference library. Add SOGs, NFPA standards or NIOSH reports to get cited training suggestions.",
    };
  }

  const ptag = `passages_${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
  const passageText = passages.map((p) =>
    `[${p.id}] ${p.title}${p.edition ? ` (${p.edition})` : ""}, ${p.locator}\n${p.content.slice(0, 2500)}`
  ).join("\n\n");
  const out2 = await ai<{ suggestions?: unknown[] }>(
    ctx, "train", trainingPrompt(tag, ptag), `${facts}\n\n${wrap(ptag, passageText)}`, trainingTool(passages.map((p) => p.id)), 3000,
  );

  let dropped = 0;
  const rows = [];
  for (const s of (Array.isArray(out2.suggestions) ? out2.suggestions : []) as Record<string, string>[]) {
    const p = passages.find((x) => x.id === s.passage_id);
    const quote = clean(s.quote, 1500);
    const title = clean(s.title, 200);
    const text = clean(s.body, 4000);
    // The database checks this again; checking here lets us report what was dropped.
    if (!p || !title || !text || norm(quote).length < 20 || !norm(p.content).includes(norm(quote))) {
      dropped++;
      continue;
    }
    rows.push({ incident_id: ctx.iid, title, body: text, observation: clean(s.observation, 1000) || null, passage_id: p.id, quote, from_ai: true });
  }
  const del2 = await ctx.db.from("training_suggestions").delete().eq("incident_id", ctx.iid).eq("status", "pending").eq("from_ai", true);
  if (del2.error) throw new HttpError("Could not update training suggestions.", 500);
  if (rows.length) {
    const ins = await ctx.db.from("training_suggestions").insert(rows.slice(0, 6));
    if (ins.error) throw new HttpError("Could not save training suggestions.", 500);
  }
  return { interpretations_added: interps.length, suggestions_added: Math.min(rows.length, 6), suggestions_dropped: dropped, passages_found: passages.length };
}
