// Rule-based sensitive-information checks. These run on every screen, with or
// without AI, so a department that turns AI off still gets a safety net.
// A match is never a verdict: it raises a flag the Battalion Chief must fix or
// dismiss with a written reason, and the Deputy Chief sees that reason.

export interface Finding {
  location: string;
  excerpt: string;
  reason: string;
}

interface Rule {
  pattern: RegExp;
  reason: string;
}

const RULES: Rule[] = [
  { pattern: /\b\d{3}-\d{2}-\d{4}\b/g, reason: "Looks like a Social Security number." },
  { pattern: /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, reason: "Looks like a phone number." },
  { pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, reason: "Looks like an email address." },
  { pattern: /\b(?:DOB|D\.O\.B\.|date of birth|born on)\b/gi, reason: "Mentions a date of birth." },
  { pattern: /\b\d{1,3}\s?(?:y\/o|yo|yoa|year[- ]old|years old|month[- ]old)\b/gi, reason: "Gives a person's age. Ages alongside other details can identify someone." },
  { pattern: /\b(?:patient|pt\.?|victim|occupant|resident|homeowner|tenant|driver|passenger)s?\b[^.\n]{0,80}\b(?:named|name is|identified as)\b/gi, reason: "Seems to name a member of the public." },
  { pattern: /\b(?:Mr|Mrs|Ms|Miss)\.?\s+[A-Z][a-z]+/g, reason: "Seems to name a person." },
  {
    pattern: /\b(?:GCS|SpO2|sp02|blood pressure|BP\s*\d|pulse\s*(?:of|was)?\s*\d|vitals?|intubat\w*|narcan|naloxone|overdos\w*|diagnos\w*|medical history|medications?|allerg\w*|cardiac arrest|stroke|seizure|diabet\w*|pregnan\w*|psych\w*|baker act|suicid\w*|ETOH|intoxicat\w*)\b/gi,
    reason: "Medical detail. Keep patient care out of the review.",
  },
  { pattern: /\b(?:transported|taken|flown)\s+(?:to|by)\b[^.\n]{0,60}/gi, reason: "Describes patient transport. Leave out where and how patients went." },
  { pattern: /\b[\w'.-]+\s+(?:Hospital|Medical Center|Regional Medical|Trauma Center|ER)\b/g, reason: "Names a hospital. That can identify a patient." },
  { pattern: /\b(?:deceased|DOA|died|fatal(?:ity|ities)?|pronounced)\b/gi, reason: "Mentions a death. Check that nothing identifies the person." },
  {
    pattern: /\b\d{2,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Z][a-z]+\s){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Blvd|Boulevard|Way|Hwy|Highway|Cir|Circle|Pl|Place|Ter|Terrace|Trl|Trail|Pkwy|Parkway)\b\.?/g,
    reason: "A full street address. Use a block, area or occupancy type instead.",
  },
  { pattern: /\b(?:plate|tag)\s*(?:number|#|no\.?)?\s*(?=[A-Z]*\d)[A-Z0-9]{5,8}\b/gi, reason: "Looks like a vehicle plate." },
];

const MAX_FINDINGS = 40;

export function ruleFindings(items: { location: string; text: string }[]): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.text) continue;
    for (const rule of RULES) {
      rule.pattern.lastIndex = 0;
      for (const m of item.text.matchAll(rule.pattern)) {
        const excerpt = m[0].trim().slice(0, 200);
        const key = `${item.location}|${excerpt.toLowerCase()}`;
        if (!excerpt || seen.has(key)) continue;
        seen.add(key);
        out.push({ location: item.location, excerpt, reason: rule.reason });
        if (out.length >= MAX_FINDINGS) return out;
      }
    }
  }
  return out;
}

// Same normalization as aalp.norm() in the database.
export function norm(t: string | null | undefined): string {
  return (t ?? "").replace(/[“”‘’"']/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}
