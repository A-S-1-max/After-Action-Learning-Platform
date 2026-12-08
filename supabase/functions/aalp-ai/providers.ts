// AI providers. Every call asks the model to fill in one tool (a JSON schema),
// so the platform only ever receives structured data it can check before saving.
//
// Provider keys and addresses live in Supabase secrets, never in the database
// and never in the browser:
//   anthropic  ANTHROPIC_API_KEY, optional AALP_ANTHROPIC_MODEL
//   approved   AALP_AI_BASE_URL, AALP_AI_MODEL, optional AALP_AI_API_KEY
//   local      same as approved (an OpenAI-compatible server the department runs)

export type Provider = "off" | "anthropic" | "approved" | "local";

export interface ToolSpec {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}

export interface AiResult {
  data: unknown;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

export class AiError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";
const TIMEOUT_MS = 90_000;

export function providerStatus(provider: Provider): { configured: boolean; model: string | null; problem: string | null } {
  if (provider === "off") return { configured: true, model: null, problem: null };
  if (provider === "anthropic") {
    const key = Deno.env.get("ANTHROPIC_API_KEY");
    return {
      configured: !!key,
      model: Deno.env.get("AALP_ANTHROPIC_MODEL") || DEFAULT_ANTHROPIC_MODEL,
      problem: key ? null : "The ANTHROPIC_API_KEY secret is not set in Supabase.",
    };
  }
  const base = Deno.env.get("AALP_AI_BASE_URL");
  const model = Deno.env.get("AALP_AI_MODEL");
  if (!base || !model) {
    return { configured: false, model: model ?? null, problem: "The AALP_AI_BASE_URL and AALP_AI_MODEL secrets are not set in Supabase." };
  }
  const urlProblem = checkBaseUrl(base);
  return { configured: !urlProblem, model, problem: urlProblem };
}

function checkBaseUrl(base: string): string | null {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return "AALP_AI_BASE_URL is not a valid address.";
  }
  if (url.protocol === "https:") return null;
  if (url.protocol === "http:" && Deno.env.get("AALP_AI_ALLOW_HTTP") === "true") return null;
  return "AALP_AI_BASE_URL must start with https:// so incident text is encrypted in transit.";
}

export async function callTool(provider: Provider, system: string, user: string, tool: ToolSpec, maxTokens: number): Promise<AiResult> {
  const status = providerStatus(provider);
  if (provider === "off") throw new AiError("AI is turned off for this department.", 409);
  if (!status.configured) throw new AiError(status.problem ?? "The AI provider is not set up.", 503);
  return provider === "anthropic"
    ? await callAnthropic(status.model!, system, user, tool, maxTokens)
    : await callOpenAiCompatible(status.model!, system, user, tool, maxTokens);
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: "error",
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw new AiError("The AI provider took too long to answer. Try again.", 504);
    throw new AiError("Could not reach the AI provider.", 502);
  } finally {
    clearTimeout(timer);
  }
}

async function callAnthropic(model: string, system: string, user: string, tool: ToolSpec, maxTokens: number): Promise<AiResult> {
  const res = await post("https://api.anthropic.com/v1/messages", {
    "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
    "anthropic-version": "2023-06-01",
  }, {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
    tools: [{ name: tool.name, description: tool.description, input_schema: tool.schema }],
    tool_choice: { type: "tool", name: tool.name },
  });
  if (!res.ok) {
    // The provider's error body is not passed to the browser; it can contain account details.
    console.error(`anthropic error ${res.status}`);
    const detail = await res.text().catch(() => "");
    if (/credit balance|billing|spend limit|usage limit/i.test(detail)) {
      throw new AiError("The department's AI credit is used up, so AI is paused. An admin can add credit with the AI provider.", 402);
    }
    throw new AiError(res.status === 429 ? "The AI provider is busy. Try again in a minute." : "The AI provider returned an error.", 502);
  }
  const json = await res.json();
  const block = (json.content ?? []).find((b: { type: string; name?: string }) => b.type === "tool_use" && b.name === tool.name);
  if (!block) throw new AiError("The AI answer was not in the expected format.", 502);
  return {
    data: block.input,
    model: json.model ?? model,
    inputTokens: json.usage?.input_tokens ?? null,
    outputTokens: json.usage?.output_tokens ?? null,
  };
}

async function callOpenAiCompatible(model: string, system: string, user: string, tool: ToolSpec, maxTokens: number): Promise<AiResult> {
  const base = Deno.env.get("AALP_AI_BASE_URL")!.replace(/\/+$/, "");
  const key = Deno.env.get("AALP_AI_API_KEY");
  const res = await post(`${base}/chat/completions`, key ? { authorization: `Bearer ${key}` } : {}, {
    model,
    max_tokens: maxTokens,
    temperature: 0.2,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    tools: [{ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.schema } }],
    tool_choice: { type: "function", function: { name: tool.name } },
  });
  if (!res.ok) {
    console.error(`openai-compatible error ${res.status}`);
    throw new AiError("The AI provider returned an error.", 502);
  }
  const json = await res.json();
  const message = json.choices?.[0]?.message ?? {};
  let raw: string | undefined = message.tool_calls?.[0]?.function?.arguments;
  // Some local servers ignore tool_choice and answer with plain JSON instead.
  if (!raw && typeof message.content === "string") {
    const match = message.content.match(/\{[\s\S]*\}/);
    raw = match?.[0];
  }
  if (!raw) throw new AiError("The AI answer was not in the expected format.", 502);
  let data: unknown;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    throw new AiError("The AI answer was not in the expected format.", 502);
  }
  return {
    data,
    model: json.model ?? model,
    inputTokens: json.usage?.prompt_tokens ?? null,
    outputTokens: json.usage?.completion_tokens ?? null,
  };
}
