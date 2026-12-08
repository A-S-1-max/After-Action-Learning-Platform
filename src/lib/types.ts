export type Role = "bc" | "deputy" | "crew";
export type Status = "draft" | "submitted" | "returned" | "published";
export type Provider = "off" | "anthropic" | "approved" | "local";

export interface Heading {
  key: string;
  title: string;
}

export interface Question {
  id: string;
  heading: string;
  text: string;
}

export interface Settings {
  name: string;
  timezone: string;
  accent_color: string;
  logo_path: string | null;
  header_photo_path: string | null;
  role_titles: Record<string, string>;
  headings: Heading[];
  questions: Question[];
  incident_types: string[];
  cad_mapping: { time: string; unit: string; status: string; event_type: string };
  sign_in: { microsoft?: boolean; google?: boolean; email?: boolean };
  ai_provider: Provider;
  demo_mode?: boolean;
}

export interface Member {
  user_id: string;
  email: string | null; // demo accounts have none
  display_name: string | null;
  role: Role;
  is_admin: boolean;
  active: boolean;
  is_demo?: boolean;
}

export interface Attention {
  unread?: number;
  returned?: number;
  waiting?: number;
}

export interface Incident {
  id: string;
  title: string;
  summary_line: string | null;
  incident_number: string | null;
  incident_type: string;
  occurred_on: string | null;
  units: string | null;
  answers: Record<string, string>;
  key_lesson: string | null;
  cover_photo_id: string | null;
  no_phi_confirmed: boolean;
  status: Status;
  created_by: string;
  content_updated_at: string;
  screened_at: string | null;
  submitted_at: string | null;
  return_comment: string | null;
  approved_by: string | null;
  approved_at: string | null;
  published_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Section {
  incident_id: string;
  heading_key: string;
  body: string;
  source: "ai" | "bc";
}

export interface MissingItem {
  id: string;
  incident_id: string;
  heading_key: string;
  question: string;
  answer: string | null;
  status: "open" | "answered" | "unknown";
}

export interface TimelineEvent {
  id: string;
  incident_id: string;
  source: "cad" | "bc";
  time_kind: "exact" | "estimate" | "unknown";
  event_time: string | null;
  unit: string | null;
  event_type: string | null;
  description: string | null;
  needs_review: boolean;
}

export interface Photo {
  id: string;
  incident_id: string;
  storage_path: string;
  caption: string | null;
  no_people_confirmed: boolean;
  sort_order: number;
}

export interface Interpretation {
  id: string;
  incident_id: string;
  body: string;
  evidence: string | null;
  status: "pending" | "accepted" | "rejected";
  from_ai: boolean;
}

export interface TrainingSuggestion {
  id: string;
  incident_id: string;
  title: string;
  body: string;
  observation: string | null;
  passage_id: string | null;
  quote: string | null;
  reference_id: string | null;
  locator: string | null;
  validated: boolean;
  status: "pending" | "accepted" | "rejected";
  from_ai: boolean;
}

export interface Flag {
  id: string;
  incident_id: string;
  location: string;
  excerpt: string | null;
  reason: string;
  status: "open" | "fixed" | "dismissed";
  resolution_note: string | null;
  raised_by_system: boolean;
  created_at: string;
}

export interface ReferenceDoc {
  id: string;
  title: string;
  publisher: string | null;
  edition: string | null;
  ref_type: "requirement" | "guidance" | "lodd" | "close_call" | "policy" | "other";
  source_url: string | null;
  archived_at: string | null;
  created_at: string;
}

export interface Passage {
  id: string;
  reference_id: string;
  locator: string;
  content: string;
}

export interface LibraryRow {
  id: string;
  title: string;
  summary_line: string | null;
  incident_number: string | null;
  incident_type: string;
  occurred_on: string | null;
  units: string | null;
  published_at: string | null;
  cover_photo_id: string | null;
  photo_count: number;
  drill_count: number;
  key_lesson: string | null;
  is_read: boolean;
}

export interface AiStatus {
  provider: Provider;
  configured: boolean;
  model: string | null;
  problem: string | null;
  monthly_budget_usd?: number | null;
  spent_this_month_usd?: number;
  hourly_limit_per_user?: number;
}
