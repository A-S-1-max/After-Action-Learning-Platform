import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const configured = Boolean(url && key);

// Read sign-in results from the address before the client tidies it up, so a
// failed sign-in link can be explained instead of silently showing the form.
const params = new URLSearchParams(window.location.search);
const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
export const arrivedWithAuthCode = params.has("code");
export const authUrlError = params.get("error_code") || hash.get("error_code") || params.get("error") || hash.get("error");

export function signInProblem(err: { code?: string; message?: string } | null, urlError: string | null): string {
  const code = (err?.code ?? urlError ?? "").toLowerCase();
  const msg = (err?.message ?? "").toLowerCase();
  if (code.includes("verifier") || msg.includes("code verifier")) {
    return "That sign-in link has to be opened in the same browser you asked for it from. Ask for a new link below, then open the email in this same browser.";
  }
  if (code.includes("expired") || code.includes("flow_state") || code.includes("access_denied") || msg.includes("expired")) {
    return "That sign-in link has expired or was already used. Ask for a new one below.";
  }
  return "Sign-in didn't finish. Ask for a new link below and open it in this browser.";
}

// The browser only ever holds the publishable key. Everything it can do is
// limited by row-level security in the database.
export const supabase = createClient(url ?? "https://example.invalid", key ?? "missing", {
  db: { schema: "aalp" },
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" },
});

export const BUCKET = "aalp-media";

export function errorText(e: unknown): string {
  if (!e) return "Something went wrong.";
  if (typeof e === "string") return e;
  const m = (e as { message?: string }).message;
  if (m && /permission denied|row-level security/i.test(m)) return "You don't have permission to do that.";
  if (m && /JWT|token/i.test(m)) return "Your sign-in has expired. Sign in again.";
  return m || "Something went wrong.";
}

// Calls the aalp-ai service and turns its error body into a readable message.
export async function callAi<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("aalp-ai", { body });
  if (error) {
    let msg = "The AI service could not be reached.";
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try {
        const j = await ctx.json();
        if (j?.error) msg = j.error;
      } catch {
        /* keep default */
      }
    }
    throw new Error(msg);
  }
  return data as T;
}
