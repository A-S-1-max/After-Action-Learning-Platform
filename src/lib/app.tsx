import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { arrivedWithAuthCode, authUrlError, errorText, signInProblem, supabase } from "./supabase";
import { signedUrls } from "./media";
import { darken } from "./util";
import type { Attention, Member, Role, Settings } from "./types";

type Theme = "dark" | "light";
type Layout = "tiles" | "list";

interface AppState {
  session: Session | null;
  ready: boolean;
  member: Member | null;
  notInvited: boolean;
  loadError: string | null;
  settings: Settings | null;
  members: Member[];
  attention: Attention;
  theme: Theme;
  setTheme: (t: Theme) => void;
  layout: Layout;
  setLayout: (l: Layout) => void;
  headerUrl: string | null;
  logoUrl: string | null;
  reloadSettings: () => Promise<void>;
  reloadAttention: () => Promise<void>;
  reloadMembers: () => Promise<void>;
  signOut: () => Promise<void>;
  toast: (msg: string) => void;
  signInNotice: string | null;
  startDemo: (role: Role) => Promise<void>;
  switchDemoRole: (role: Role) => Promise<void>;
  refreshAccount: () => Promise<void>;
}

const MEMBER_COLUMNS = "user_id, email, display_name, role, is_admin, active, is_demo";

// The role a visitor picked on the sign-in page, used once their demo sign-in lands.
let pendingDemoRole: Role | null = null;

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside provider");
  return v;
}

function stored<T extends string>(key: string, fallback: T, allowed: T[]): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable; the choice lasts for this visit */
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [member, setMember] = useState<Member | null>(null);
  const [notInvited, setNotInvited] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [attention, setAttention] = useState<Attention>({});
  const [theme, setThemeState] = useState<Theme>(() => stored("aalp-theme", "dark", ["dark", "light"]));
  const [layout, setLayoutState] = useState<Layout>(() => stored("aalp-layout", "tiles", ["tiles", "list"]));
  const [headerUrl, setHeaderUrl] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [signInNotice, setSignInNotice] = useState<string | null>(null);

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    store("aalp-theme", t);
  }, []);
  const setLayout = useCallback((l: Layout) => {
    setLayoutState(l);
    store("aalp-layout", l);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const accent = settings?.accent_color ?? "#F2A93B";
    const root = document.documentElement.style;
    root.setProperty("--accent", accent);
    root.setProperty("--accent-hover", accent);
    if (theme === "light") root.setProperty("--accent-text", darken(accent));
    else root.removeProperty("--accent-text");
    document.title = settings?.name ? `After-Action · ${settings.name}` : "After-Action";
  }, [settings?.accent_color, settings?.name, theme]);

  const reloadSettings = useCallback(async () => {
    const { data } = await supabase.from("department_settings").select("*").eq("id", 1).maybeSingle();
    if (!data) return;
    setSettings(data as Settings);
    const paths = [data.header_photo_path, data.logo_path].filter(Boolean) as string[];
    const urls = paths.length ? await signedUrls(paths) : {};
    setHeaderUrl(data.header_photo_path ? urls[data.header_photo_path] ?? null : null);
    setLogoUrl(data.logo_path ? urls[data.logo_path] ?? null : null);
  }, []);

  const reloadAttention = useCallback(async () => {
    const { data } = await supabase.rpc("my_attention");
    setAttention((data as Attention) ?? {});
  }, []);

  const reloadMembers = useCallback(async () => {
    const { data } = await supabase.from("members").select(MEMBER_COLUMNS).order("display_name");
    setMembers((data as Member[]) ?? []);
  }, []);

  const load = useCallback(async (s: Session | null) => {
    setSession(s);
    setLoadError(null);
    if (!s) {
      setMember(null);
      setNotInvited(false);
      setReady(true);
      return;
    }
    try {
      const invited = await supabase.rpc("accept_invite");
      if (invited.error) throw invited.error;
      let role = invited.data as string | null;
      // A demo visitor (Supabase anonymous sign-in) joins with the role they picked.
      // One whose demo account is gone (demo mode was turned off) is signed out.
      if (!role && s.user.is_anonymous) {
        const wanted = pendingDemoRole;
        pendingDemoRole = null;
        const joined = wanted ? await supabase.rpc("join_demo", { as_role: wanted }) : null;
        if (!joined || joined.error) {
          setSignInNotice(joined?.error ? errorText(joined.error) : "Your demo visit has ended. Choose Try it to start a new one.");
          await supabase.auth.signOut();
          return;
        }
        role = joined.data as string;
      }
      if (!role) {
        setMember(null);
        setNotInvited(true);
        setReady(true);
        return;
      }
      const { data: me, error: meErr } = await supabase.from("members")
        .select(MEMBER_COLUMNS).eq("user_id", s.user.id).single();
      if (meErr) throw meErr;
      const mine = me as Member;
      // A demo account's admin rights lapse once the copy has real members.
      if (mine.is_demo && mine.is_admin) {
        const { data: admin } = await supabase.rpc("is_admin");
        mine.is_admin = admin === true;
      }
      setMember(mine);
      setNotInvited(false);
      await Promise.all([reloadSettings(), reloadAttention(), reloadMembers()]);
    } catch (e) {
      setLoadError((e as Error).message || "Could not load your account.");
    } finally {
      setReady(true);
    }
  }, [reloadSettings, reloadAttention, reloadMembers]);

  useEffect(() => {
    let lastUser: string | null | undefined;
    supabase.auth.initialize().then(async ({ error }) => {
      const { data } = await supabase.auth.getSession();
      if (!data.session && (error || arrivedWithAuthCode || authUrlError)) {
        setSignInNotice(signInProblem(error as { code?: string; message?: string } | null, authUrlError));
      }
      if (arrivedWithAuthCode || authUrlError) window.history.replaceState(null, "", window.location.pathname);
      lastUser = data.session?.user.id ?? null;
      load(data.session);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      const uid = s?.user.id ?? null;
      if (uid !== lastUser) {
        lastUser = uid;
        load(s);
      } else setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, [load]);

  useEffect(() => {
    if (!member) return;
    const t = setInterval(reloadAttention, 60_000);
    return () => clearInterval(t);
  }, [member, reloadAttention]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setMember(null);
    setSettings(null);
  }, []);

  const startDemo = useCallback(async (role: Role) => {
    pendingDemoRole = role;
    setSignInNotice(null);
    const { error } = await supabase.auth.signInAnonymously();
    if (error) {
      pendingDemoRole = null;
      throw error;
    }
  }, []);

  const refreshAccount = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    await load(data.session);
  }, [load]);

  const switchDemoRole = useCallback(async (role: Role) => {
    const { error } = await supabase.rpc("join_demo", { as_role: role });
    if (error) throw error;
    await refreshAccount();
  }, [refreshAccount]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((m) => (m === msg ? null : m)), 4000);
  }, []);

  const value = useMemo<AppState>(() => ({
    session, ready, member, notInvited, loadError, settings, members, attention, theme, setTheme, layout, setLayout,
    headerUrl, logoUrl, reloadSettings, reloadAttention, reloadMembers, signOut, toast, signInNotice,
    startDemo, switchDemoRole, refreshAccount,
  }), [session, ready, member, notInvited, loadError, settings, members, attention, theme, setTheme, layout, setLayout,
    headerUrl, logoUrl, reloadSettings, reloadAttention, reloadMembers, signOut, toast, signInNotice,
    startDemo, switchDemoRole, refreshAccount]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </Ctx.Provider>
  );
}
