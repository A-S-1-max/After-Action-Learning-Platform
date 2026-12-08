import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { callAi, errorText, supabase } from "../lib/supabase";
import { useApp } from "../lib/app";
import { cleanImage, removeFiles, upload } from "../lib/media";
import { fmtDateTime, personName, randomName } from "../lib/util";
import { Band, Footer, Loading } from "../components/Shell";
import type { AiStatus, Heading, Member, Provider, Question, Settings as S } from "../lib/types";

const SECTIONS = [
  ["dept", "Department & branding"],
  ["people", "People & invites"],
  ["questions", "Guided questions"],
  ["headings", "Report headings"],
  ["cad", "CAD import"],
  ["ai", "AI"],
  ["signin", "Sign-in"],
  ["audit", "Audit log"],
] as const;
type Tab = (typeof SECTIONS)[number][0];

const ACCENTS = [
  ["#F2A93B", "Amber"],
  ["#E5484D", "Red"],
  ["#4C9AFF", "Blue"],
  ["#3DBE7A", "Green"],
];

const AI_OPTIONS: [Provider, string, string][] = [
  ["off", "Off", "Free. Everything works; BCs write sections and training themselves. Rule-based sensitive-information checks still run."],
  ["anthropic", "Anthropic Claude", "Pay per use. Needs the ANTHROPIC_API_KEY secret in Supabase. Prepay a fixed amount with auto-reload off for a hard spending stop."],
  ["approved", "Your approved AI service", "Any service your county already approved that offers an OpenAI-compatible connection. Needs the AALP_AI_BASE_URL and AALP_AI_MODEL secrets."],
  ["local", "Local model", "Free software on a department server (for example Ollama behind HTTPS). Data stays in-house; drafts are weaker. Same secrets as above."],
];

export function Settings() {
  const { member, settings, reloadSettings, toast } = useApp();
  const { hash } = useLocation();
  const [tab, setTab] = useState<Tab>("dept");
  useEffect(() => {
    const h = hash.replace(/^#/, "");
    if (SECTIONS.some(([k]) => k === h)) setTab(h as Tab);
  }, [hash]);
  const [draft, setDraft] = useState<S | null>(settings);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => setDraft(settings), [settings]);

  if (!member?.is_admin) return <main className="wrap" style={{ padding: 48 }}><div className="empty">Only admins can change settings.</div></main>;
  if (!draft) return <main className="wrap"><Loading /></main>;

  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);
  const saveable = ["dept", "questions", "headings", "cad", "ai", "signin"].includes(tab);

  async function save() {
    if (!draft) return;
    setBusy(true);
    setErr(null);
    const { error } = await supabase.from("department_settings").update({
      name: draft.name.trim(), timezone: draft.timezone, accent_color: draft.accent_color, role_titles: draft.role_titles,
      headings: draft.headings, questions: draft.questions.filter((q) => q.text.trim()), incident_types: draft.incident_types,
      cad_mapping: draft.cad_mapping, sign_in: draft.sign_in, ai_provider: draft.ai_provider,
    }).eq("id", 1);
    setBusy(false);
    if (error) return setErr(errorText(error));
    toast("Settings saved.");
    reloadSettings();
  }

  return (
    <>
      <Band>
        <p className="eyebrow">Admin</p>
        <h1>Settings</h1>
        <p className="band-sub">Everything that makes this copy yours. Keys and passwords are never entered here — they live in your hosting dashboard.</p>
      </Band>
      <main className="wrap" style={{ paddingTop: 28, paddingBottom: 48 }}>
        <div className="cols">
          <nav aria-label="Settings" style={{ flex: "1 1 220px", maxWidth: 260 }}>
            <ul className="side-nav">
              {SECTIONS.map(([k, label]) => (
                <li key={k}><a href={`#${k}`} aria-current={tab === k ? "page" : undefined} onClick={(e) => { e.preventDefault(); setTab(k); setErr(null); }}>{label}</a></li>
              ))}
              <li><Link to="/references" style={{ display: "block", padding: "10px 12px" }}>Reference library →</Link></li>
            </ul>
          </nav>
          <div className="col-main" style={{ gap: 20 }}>
            {err && <p className="error" role="alert">{err}</p>}
            {tab === "dept" && <Department draft={draft} setDraft={setDraft} setErr={setErr} />}
            {tab === "people" && <People setErr={setErr} />}
            {tab === "questions" && <Questions draft={draft} setDraft={setDraft} />}
            {tab === "headings" && <Headings draft={draft} setDraft={setDraft} />}
            {tab === "cad" && <Cad draft={draft} setDraft={setDraft} />}
            {tab === "ai" && <Ai draft={draft} setDraft={setDraft} />}
            {tab === "signin" && <SignInSettings draft={draft} setDraft={setDraft} />}
            {tab === "audit" && <Audit />}
            {saveable && (
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="btn" disabled={!dirty || busy} onClick={() => setDraft(settings)}>Discard</button>
                <button type="button" className="btn primary" disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : "Save settings"}</button>
              </div>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}

interface DraftProps {
  draft: S;
  setDraft: (s: S) => void;
}

function Department({ draft, setDraft, setErr }: DraftProps & { setErr: (e: string | null) => void }) {
  const { member, headerUrl, logoUrl, reloadSettings, toast } = useApp();
  const demo = !!member?.is_demo;
  const [busy, setBusy] = useState<string | null>(null);
  const roles: [string, string][] = [["bc", "Writes reviews"], ["deputy", "Final approval"], ["crew", "Reads reviews"]];

  async function image(kind: "header" | "logo", file: File | undefined) {
    if (!file) return;
    setErr(null);
    setBusy(kind);
    try {
      const png = kind === "logo";
      const blob = await cleanImage(file, png ? "image/png" : "image/jpeg");
      const path = `department/${kind}-${randomName()}.${png ? "png" : "jpg"}`;
      await upload(path, blob);
      const col = kind === "header" ? "header_photo_path" : "logo_path";
      const old = kind === "header" ? draft.header_photo_path : draft.logo_path;
      const { error } = await supabase.from("department_settings").update({ [col]: path }).eq("id", 1);
      if (error) {
        await removeFiles([path]);
        throw error;
      }
      if (old) await removeFiles([old]);
      toast(kind === "header" ? "Header photo updated." : "Logo updated.");
      await reloadSettings();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function clear(kind: "header" | "logo") {
    const col = kind === "header" ? "header_photo_path" : "logo_path";
    const old = kind === "header" ? draft.header_photo_path : draft.logo_path;
    const { error } = await supabase.from("department_settings").update({ [col]: null }).eq("id", 1);
    if (error) return setErr(errorText(error));
    if (old) await removeFiles([old]);
    reloadSettings();
  }

  return (
    <section className="card stack" id="dept">
      <h2>Department</h2>
      <div className="grid2">
        <label className="field">Department name<input type="text" maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="field">Time zone
          <select value={draft.timezone} onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}>
            {["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"].map((z) => <option key={z}>{z}</option>)}
          </select>
        </label>
      </div>
      <div className="row" style={{ gap: 16 }}>
        <span className="small muted">Accent</span>
        {ACCENTS.map(([hex, name]) => (
          <button key={hex} type="button" className="swatch" style={{ background: hex }} aria-pressed={draft.accent_color.toUpperCase() === hex} aria-label={`${name} accent`} onClick={() => setDraft({ ...draft, accent_color: hex })} />
        ))}
        <label className="field" style={{ width: 130 }}>Custom<input type="text" maxLength={7} value={draft.accent_color} onChange={(e) => /^#[0-9a-fA-F]{0,6}$/.test(e.target.value) && setDraft({ ...draft, accent_color: e.target.value })} /></label>
      </div>
      <h3 className="h3" style={{ marginTop: 8 }}>Header photo</h3>
      <p className="small muted">Shown behind page titles across the app. Use a station, apparatus or training photo — no patients or members of the public. Location data is removed on upload.</p>
      <div className="row" style={{ alignItems: "stretch" }}>
        <div style={{ position: "relative", width: 360, maxWidth: "100%", aspectRatio: "16 / 6", borderRadius: 8, overflow: "hidden", background: "#15181c" }}>
          {headerUrl && <img src={headerUrl} alt="Current header photo" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
          <div className="band-fade" aria-hidden="true" style={{ position: "absolute", inset: 0 }} />
          <span className="mono tiny" style={{ position: "absolute", left: 12, bottom: 10, color: "#e8eaed" }}>{headerUrl ? "Preview" : "Plain band"}</span>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          {demo ? <span className="small muted">Photo uploads are off for demo accounts.</span> : (
            <label className="btn">{busy === "header" ? "Uploading…" : "Upload photo"}<input type="file" accept="image/*" className="sr-only" disabled={!!busy} onChange={(e) => { image("header", e.target.files?.[0]); e.target.value = ""; }} /></label>
          )}
          {headerUrl && <button type="button" className="btn" onClick={() => clear("header")}>Use plain band</button>}
        </div>
      </div>
      <h3 className="h3" style={{ marginTop: 8 }}>Logo</h3>
      <div className="row">
        {logoUrl ? <img src={logoUrl} alt="Current logo" style={{ width: 48, height: 48, objectFit: "contain", borderRadius: 6, background: "#111317" }} /> : <span className="small muted">Using the default shield.</span>}
        {!demo && <label className="btn">{busy === "logo" ? "Uploading…" : "Upload logo"}<input type="file" accept="image/*" className="sr-only" disabled={!!busy} onChange={(e) => { image("logo", e.target.files?.[0]); e.target.value = ""; }} /></label>}
        {logoUrl && <button type="button" className="btn" onClick={() => clear("logo")}>Remove</button>}
      </div>
      <h3 className="h3" style={{ marginTop: 8 }}>Role titles</h3>
      <p className="small muted">Rename to match your rank structure. Permissions stay the same.</p>
      <div className="grid2">
        {roles.map(([k, label]) => (
          <label key={k} className="field">{label}<input type="text" maxLength={40} value={draft.role_titles[k] ?? ""} onChange={(e) => setDraft({ ...draft, role_titles: { ...draft.role_titles, [k]: e.target.value } })} /></label>
        ))}
      </div>
      <h3 className="h3" style={{ marginTop: 8 }}>Incident types</h3>
      <label className="field">One per line
        <textarea rows={6} value={draft.incident_types.join("\n")} onChange={(e) => setDraft({ ...draft, incident_types: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 40) })} />
      </label>
    </section>
  );
}

interface Invite { email: string; display_name: string | null; role: string; is_admin: boolean; created_at: string }

function People({ setErr }: { setErr: (e: string | null) => void }) {
  const { member, settings, members, reloadMembers, toast } = useApp();
  const [invites, setInvites] = useState<Invite[]>([]);
  const [inv, setInv] = useState({ email: "", display_name: "", role: "crew", is_admin: false });
  const [edits, setEdits] = useState<Record<string, Partial<Member>>>({});
  const title = (r: string) => settings?.role_titles?.[r] ?? r;

  const demo = !!member?.is_demo;
  const loadInvites = useCallback(async () => {
    const { data } = await supabase.from("invites").select("*").order("created_at", { ascending: false });
    setInvites((data ?? []) as Invite[]);
  }, []);
  useEffect(() => {
    loadInvites();
    reloadMembers();
  }, [loadInvites, reloadMembers]);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const email = inv.email.trim().toLowerCase();
    if (members.some((m) => m.email === email)) return setErr("That person is already a member.");
    const { error } = await supabase.from("invites").insert({ email, display_name: inv.display_name.trim() || null, role: inv.role, is_admin: inv.is_admin, invited_by: member!.user_id });
    if (error) return setErr(errorText(error));
    setInv({ email: "", display_name: "", role: "crew", is_admin: false });
    toast(`Invited ${email}. They join the first time they sign in with that address.`);
    loadInvites();
  }

  async function saveMember(m: Member) {
    const patch = edits[m.user_id];
    if (!patch) return;
    const { error } = await supabase.from("members").update(patch).eq("user_id", m.user_id);
    if (error) return setErr(errorText(error));
    setEdits((e) => {
      const n = { ...e };
      delete n[m.user_id];
      return n;
    });
    toast("Saved.");
    reloadMembers();
  }

  const val = <K extends keyof Member>(m: Member, k: K): Member[K] => ((edits[m.user_id]?.[k] as Member[K] | undefined) ?? m[k]);
  const edit = (m: Member, patch: Partial<Member>) => setEdits((e) => ({ ...e, [m.user_id]: { ...e[m.user_id], ...patch } }));

  return (
    <>
      {demo ? (
      <section className="card stack" id="people">
        <h2>Invite someone</h2>
        <p className="small muted">Invitations are off for demo accounts. A real admin invites people after real sign-in is set up.</p>
      </section>
      ) : (
      <section className="card stack" id="people">
        <h2>Invite someone</h2>
        <p className="small muted">Only invited addresses can get in. Use the address they sign in with (their department Microsoft or Google account). Nothing is emailed: tell them the site address.</p>
        <form className="stack" onSubmit={invite}>
          <div className="grid2">
            <label className="field"><span className="req">Email</span><input type="email" required maxLength={254} value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} /></label>
            <label className="field">Name<input type="text" maxLength={120} value={inv.display_name} onChange={(e) => setInv({ ...inv, display_name: e.target.value })} /></label>
            <label className="field">Role
              <select value={inv.role} onChange={(e) => setInv({ ...inv, role: e.target.value })}>
                {["bc", "deputy", "crew"].map((r) => <option key={r} value={r}>{title(r)}</option>)}
              </select>
            </label>
          </div>
          <label className="check"><input type="checkbox" checked={inv.is_admin} onChange={(e) => setInv({ ...inv, is_admin: e.target.checked })} />Also an admin (can change settings and people)</label>
          <div className="row"><button type="submit" className="btn primary">Invite</button></div>
        </form>
        {invites.length > 0 && (
          <>
            <p className="label">Waiting to sign in</p>
            <table className="data">
              <tbody>
                {invites.map((x) => (
                  <tr key={x.email}>
                    <td>{x.display_name ?? "—"}<div className="tiny muted">{x.email}</div></td>
                    <td>{title(x.role)}{x.is_admin && " · admin"}</td>
                    <td className="muted tiny">{fmtDateTime(x.created_at)}</td>
                    <td><button type="button" className="btn small" onClick={async () => { await supabase.from("invites").delete().eq("email", x.email); loadInvites(); }}>Cancel</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
      )}
      <section className="card stack">
        <h2>Members</h2>
        <div style={{ overflowX: "auto" }}>
          <table className="data">
            <thead><tr><th>Name</th><th>Role</th><th>Admin</th><th>Active</th><th /></tr></thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.user_id}>
                  <td style={{ minWidth: 200 }}>
                    <input type="text" aria-label="Name" maxLength={120} value={val(m, "display_name") ?? ""} onChange={(e) => edit(m, { display_name: e.target.value })} />
                    <div className="tiny muted" style={{ marginTop: 4 }}>{m.email ?? "Demo account"}{m.user_id === member?.user_id && " · you"}</div>
                  </td>
                  <td>
                    <select aria-label="Role" value={val(m, "role")} onChange={(e) => edit(m, { role: e.target.value as Member["role"] })}>
                      {["bc", "deputy", "crew"].map((r) => <option key={r} value={r}>{title(r)}</option>)}
                    </select>
                  </td>
                  <td><input type="checkbox" aria-label="Admin" checked={val(m, "is_admin")} disabled={m.user_id === member?.user_id} onChange={(e) => edit(m, { is_admin: e.target.checked })} /></td>
                  <td><input type="checkbox" aria-label="Active" checked={val(m, "active")} disabled={m.user_id === member?.user_id} onChange={(e) => edit(m, { active: e.target.checked })} /></td>
                  <td><button type="button" className="btn small" disabled={!edits[m.user_id]} onClick={() => saveMember(m)}>Save</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="tiny muted">Turning someone off removes their access at once. Their past work stays. You can't remove your own admin access.</p>
      </section>
    </>
  );
}

function Questions({ draft, setDraft }: DraftProps) {
  const qs = draft.questions;
  const set = (n: number, patch: Partial<Question>) => setDraft({ ...draft, questions: qs.map((q, i) => (i === n ? { ...q, ...patch } : q)) });
  const move = (n: number, d: number) => {
    const next = [...qs];
    const [x] = next.splice(n, 1);
    next.splice(n + d, 0, x);
    setDraft({ ...draft, questions: next });
  };
  return (
    <section className="card stack" id="questions">
      <h2>Guided questions</h2>
      <p className="small muted">What the BC answers for every review. Each question sits under a report heading. Removing a question keeps answers already given in past reviews.</p>
      {qs.map((q, n) => (
        <div key={q.id} className="notice stack" style={{ gap: 8 }}>
          <label className="field">Question {n + 1}<textarea rows={2} maxLength={500} value={q.text} onChange={(e) => set(n, { text: e.target.value })} /></label>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>Heading
              <select value={q.heading} onChange={(e) => set(n, { heading: e.target.value })}>
                {draft.headings.map((h) => <option key={h.key} value={h.key}>{h.title}</option>)}
              </select>
            </label>
            <button type="button" className="btn small" disabled={n === 0} onClick={() => move(n, -1)} aria-label="Move up">↑</button>
            <button type="button" className="btn small" disabled={n === qs.length - 1} onClick={() => move(n, 1)} aria-label="Move down">↓</button>
            <button type="button" className="btn small danger" onClick={() => setDraft({ ...draft, questions: qs.filter((_, i) => i !== n) })}>Remove</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn" style={{ alignSelf: "flex-start" }} onClick={() => setDraft({ ...draft, questions: [...qs, { id: `q${Date.now().toString(36)}`, heading: draft.headings[0]?.key ?? "overview", text: "" }] })}>Add a question</button>
    </section>
  );
}

const FIXED = new Set(["timeline", "training", "resources", "lessons"]);

function Headings({ draft, setDraft }: DraftProps) {
  const hs = draft.headings;
  const set = (n: number, patch: Partial<Heading>) => setDraft({ ...draft, headings: hs.map((h, i) => (i === n ? { ...h, ...patch } : h)) });
  return (
    <section className="card stack" id="headings">
      <h2>Report headings</h2>
      <p className="small muted">The standard structure every review follows. Rename freely. Timeline, BC lessons, interpretation &amp; training and resources are built in and can be renamed but not removed.</p>
      {hs.map((h, n) => (
        <div key={h.key} className="row">
          <span className="mono small muted" style={{ width: 24 }}>{n + 1}</span>
          <input type="text" aria-label={`Heading ${n + 1}`} maxLength={80} value={h.title} onChange={(e) => set(n, { title: e.target.value })} style={{ flex: 1 }} />
          {!FIXED.has(h.key) && !["overview", "conditions", "actions", "outcomes"].includes(h.key) && (
            <button type="button" className="btn small danger" onClick={() => setDraft({ ...draft, headings: hs.filter((_, i) => i !== n), questions: draft.questions.map((q) => (q.heading === h.key ? { ...q, heading: hs[0].key } : q)) })}>Remove</button>
          )}
        </div>
      ))}
      <button type="button" className="btn" style={{ alignSelf: "flex-start" }} onClick={() => {
        const key = `custom_${Date.now().toString(36)}`;
        const at = Math.max(0, hs.findIndex((h) => h.key === "timeline"));
        const next = [...hs];
        next.splice(at, 0, { key, title: "New heading" });
        setDraft({ ...draft, headings: next });
      }}>Add a heading</button>
    </section>
  );
}

function Cad({ draft, setDraft }: DraftProps) {
  const m = draft.cad_mapping;
  const fields: [keyof S["cad_mapping"], string][] = [["time", "Time"], ["unit", "Unit"], ["status", "Status"], ["event_type", "Event type"]];
  return (
    <section className="card stack" id="cad">
      <h2>CAD import</h2>
      <p className="small muted">Column names in your CAD system's CSV export. The import keeps only these four columns; every other column is dropped on the BC's computer and never uploaded. Leave blank and the app guesses; BCs can adjust on import.</p>
      <div className="grid2">
        {fields.map(([k, label]) => (
          <label key={k} className="field">{label} column<input type="text" maxLength={80} value={m[k]} onChange={(e) => setDraft({ ...draft, cad_mapping: { ...m, [k]: e.target.value } })} /></label>
        ))}
      </div>
    </section>
  );
}

function Ai({ draft, setDraft }: DraftProps) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    callAi<AiStatus>({ action: "status" }).then(setStatus).catch((e) => setErr(errorText(e)));
  }, []);
  return (
    <section className="card stack" id="ai">
      <h2>AI</h2>
      <p className="small muted">The same safety checks run whichever option you pick. Keys are entered in your Supabase dashboard (Edge Functions → Secrets), never on this page.</p>
      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="sr-only">AI provider</legend>
        {AI_OPTIONS.map(([k, title, desc]) => (
          <label key={k} className="check notice" style={{ margin: 0 }}>
            <input type="radio" name="ai" checked={draft.ai_provider === k} onChange={() => setDraft({ ...draft, ai_provider: k })} />
            <span><strong>{title}</strong><br /><span className="small muted">{desc}</span></span>
          </label>
        ))}
      </fieldset>
      {err && <p className="small error">Status: {err}</p>}
      {status && (
        <p className="small">
          Saved setting: <strong>{AI_OPTIONS.find(([k]) => k === status.provider)?.[1]}</strong>
          {status.provider !== "off" && <> · {status.configured ? <span style={{ color: "var(--ok)" }}>connected</span> : <span className="error">{status.problem}</span>}</>}
          {status.model && <> · Model: <span className="mono">{status.model}</span></>}
          {status.hourly_limit_per_user ? <> · Limit: {status.hourly_limit_per_user} AI requests per person per hour</> : null}
          {status.monthly_budget_usd ? <> · This month: ${status.spent_this_month_usd?.toFixed(2)} of ${status.monthly_budget_usd} budget (estimated)</> : status.provider !== "off" ? <> · No monthly budget set (AALP_AI_MONTHLY_BUDGET_USD)</> : null}
        </p>
      )}
    </section>
  );
}

function DemoMode() {
  const { member, settings, toast, refreshAccount, reloadSettings } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function turnOff() {
    if (!window.confirm("Turn off demo mode?\n\nThis deletes every demo account and every review a demo account wrote. It can't be undone. Settings and the reference library are kept.")) return;
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase.rpc("end_demo");
    setBusy(false);
    if (error) return setErr(errorText(error));
    const r = (data ?? {}) as { reviews_removed?: number; demo_accounts_removed?: number };
    toast(`Demo mode is off. Removed ${r.reviews_removed ?? 0} demo reviews and ${r.demo_accounts_removed ?? 0} demo accounts.`);
    if (member?.is_demo) await refreshAccount();
    else await reloadSettings();
  }

  return (
    <section className="card stack" id="demo">
      <h2>Demo mode</h2>
      {settings?.demo_mode ? (
        <>
          <p className="small">
            Demo mode is <strong>on</strong>. While "Allow anonymous sign-ins" is also on in Supabase, anyone with this site's address can choose
            Try it and get in without an account. Demo visitors can't upload photos, use AI or invite anyone, and they only see reviews other demo visitors wrote.
          </p>
          <p className="small">
            Turn it off before you load real incidents. That deletes every demo account and every review they wrote. Settings and the
            reference library are kept, so check them afterwards. Then switch off anonymous sign-ins in Supabase too.
          </p>
          {err && <p className="small error" role="alert">{err}</p>}
          <div className="row"><button type="button" className="btn primary" disabled={busy} onClick={turnOff}>{busy ? "Turning off…" : "Turn off demo mode"}</button></div>
        </>
      ) : (
        <p className="small muted">
          Demo mode is off: there's no Try it button. Only the project owner can turn it back on, by running <span className="mono">select aalp.start_demo();</span> in
          the Supabase SQL editor, and only on a copy with no real reviews.
        </p>
      )}
    </section>
  );
}

function SignInSettings({ draft, setDraft }: DraftProps) {
  const s = draft.sign_in ?? {};
  return (
    <>
    <DemoMode />
    <section className="card stack" id="signin">
      <h2>Sign-in</h2>
      <p className="small muted">Use your department's accounts. No separate passwords. Only invited people get in. Providers are switched on in Supabase (Authentication → Sign In / Providers), and the buttons shown on the sign-in page come from the VITE_SIGN_IN_PROVIDERS hosting setting. Record here which ones your department uses.</p>
      <label className="check"><input type="checkbox" checked={!!s.microsoft} onChange={(e) => setDraft({ ...draft, sign_in: { ...s, microsoft: e.target.checked } })} />Microsoft 365</label>
      <label className="check"><input type="checkbox" checked={!!s.google} onChange={(e) => setDraft({ ...draft, sign_in: { ...s, google: e.target.checked } })} />Google Workspace</label>
      <label className="check"><input type="checkbox" checked={!!s.email} onChange={(e) => setDraft({ ...draft, sign_in: { ...s, email: e.target.checked } })} />One-time email link (needs your own email sender in Supabase)</label>
      <p className="small">
        <a href="https://github.com/A-S-1-max/After-Action-Learning-Platform/blob/main/docs/SETUP.md" target="_blank" rel="noopener noreferrer">Setup guide for your IT</a>
        {" · "}
        <a href="https://github.com/A-S-1-max/After-Action-Learning-Platform/blob/main/docs/WHATS-LEFT.md" target="_blank" rel="noopener noreferrer">What's left to set up before real use</a>
      </p>
    </section>
    </>
  );
}

interface AuditRow { id: number; at: string; actor: string | null; actor_role: string | null; table_name: string; row_id: string | null; action: string }

function Audit() {
  const { members } = useApp();
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  useEffect(() => {
    supabase.from("audit_log").select("id, at, actor, actor_role, table_name, row_id, action").order("at", { ascending: false }).limit(200)
      .then(({ data }) => setRows((data ?? []) as AuditRow[]));
  }, []);
  return (
    <section className="card stack" id="audit">
      <h2>Audit log</h2>
      <p className="small muted">Every change, approval and deletion, written by the database. It can't be edited from the app. Showing the latest 200.</p>
      {!rows ? <Loading /> : (
        <div style={{ overflowX: "auto" }}>
          <table className="data">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Record</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="tiny">{fmtDateTime(r.at)}</td>
                  <td className="small">{r.actor ? personName(members.find((m) => m.user_id === r.actor)) : r.actor_role === "service_role" ? "System" : r.actor_role ?? "System"}</td>
                  <td className="small">{r.action.toLowerCase()} · {r.table_name.replace(/_/g, " ")}</td>
                  <td className="mono tiny muted">{r.row_id?.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
