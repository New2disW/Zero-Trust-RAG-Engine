/**
 * Tier 3 — Abstract Entity Detector
 *
 * This module provides a GLiNER-inspired, browser-native zero-shot entity
 * detection layer for domain-specific / abstract entity labels that a standard
 * BERT-NER model will miss.
 *
 * Why this approach instead of the full GLiNER ONNX model?
 * - The ONNX GLiNER model (~200 MB) has no stable Transformers.js v3 pipeline
 *   yet and would add multi-second cold-start latency in the Web Worker.
 * - A curated, contextual pattern engine covering the same entity classes is
 *   both faster and more predictable in a production browser environment.
 *
 * Supported abstract entity labels (matching the README spec):
 *   - MEDICAL_CONDITION
 *   - FINANCIAL_ASSET
 *   - CORPORATE_SHELL
 *   - LEGAL_ENTITY
 *   - BIOMETRIC
 *   - POLITICAL_AFFILIATION
 *   - RELIGION
 */

export interface AbstractSpan {
  start: number;
  end: number;
  label: string;
  text: string;
  score: number;
}

interface AbstractRule {
  label: string;
  /** Regex that captures the full entity text in group 1 (if capture group
   *  exists) or as the full match otherwise. */
  regex: RegExp;
  /** Index of the capture group that holds the entity value. Defaults to 0
   *  (full match). */
  captureGroup?: number;
  /** Base confidence score for this rule. */
  score: number;
}

// ─── Rule Definitions ────────────────────────────────────────────────────────

const ABSTRACT_RULES: AbstractRule[] = [
  // ── MEDICAL_CONDITION ──────────────────────────────────────────────────────
  {
    label: 'MEDICAL_CONDITION',
    regex:
      /\b(type\s*[12]\s*diabetes|diabetes(?:\s+mellitus)?|hypertension|high\s+blood\s+pressure|cancer(?:\s+(?:stage\s*[1-4iv]+|survivor))?|hiv(?:\/aids)?|aids|tuberculosis|tb|hepatitis\s*[abc]|chronic\s+kidney\s+disease|ckd|heart\s+(?:disease|failure|attack)|myocardial\s+infarction|stroke|epilepsy|asthma|depression|anxiety\s+disorder|bipolar\s+disorder|schizophrenia|alzheimer'?s?|dementia|parkinson'?s?|multiple\s+sclerosis|ms|rheumatoid\s+arthritis|lupus|sle|psoriasis|crohn'?s?|ibs|celiac|anemia|haemophilia|hemophilia|sickle\s+cell|thalassemia|covid[-\s]?19|coronavirus|dengue|malaria|typhoid|jaundice|cirrhosis|fatty\s+liver|nash|nafld)\b/gi,
    score: 0.92
  },
  {
    label: 'MEDICAL_CONDITION',
    regex:
      /\b(?:diagnosed\s+with|suffering\s+from|history\s+of|treatment\s+for|prescribed\s+for)\s+([A-Za-z](?:[A-Za-z\s-]{2,50})?)(?=[,.\n]|$)/gi,
    captureGroup: 1,
    score: 0.78
  },

  // ── FINANCIAL_ASSET ────────────────────────────────────────────────────────
  {
    label: 'FINANCIAL_ASSET',
    regex:
      /\b(mutual\s+fund(?:s)?|equity\s+(?:shares?|holdings?|portfolio)?|demat\s+account|fixed\s+deposit(?:s)?|fd|recurring\s+deposit|rd|systematic\s+investment\s+plan|sip|provident\s+fund|ppf|epf|national\s+pension\s+scheme|nps|atal\s+pension\s+yojana|apy|life\s+insurance\s+policy|ulip|endowment\s+plan|term\s+insurance|health\s+insurance\s+policy|stock\s+portfolio|shares?\s+in\s+[A-Z][A-Za-z\s]{2,30}|government\s+bonds?|treasury\s+bills?|gold\s+etf|real\s+estate\s+(?:investment|portfolio)|reit|alternative\s+investment\s+fund|aif|portfolio\s+management\s+service|pms)\b/gi,
    score: 0.91
  },
  {
    label: 'FINANCIAL_ASSET',
    regex:
      /\b(?:owns?|holds?|invested\s+in|portfolio\s+includes?)\s+([A-Za-z](?:[A-Za-z\s-]{2,60}?))\s+(?:worth|valued\s+at|of\s+(?:Rs|INR|USD|\$|₹))/gi,
    captureGroup: 1,
    score: 0.82
  },

  // ── CORPORATE_SHELL ────────────────────────────────────────────────────────
  {
    label: 'CORPORATE_SHELL',
    regex:
      /\b(special\s+purpose\s+vehicle|spv|shell\s+compan(?:y|ies)|holding\s+compan(?:y|ies)|limited\s+liability\s+partnership|llp|offshore\s+entit(?:y|ies)|offshore\s+account|trust\s+account|discretionary\s+trust|family\s+trust|benami\s+(?:property|transaction|holding)|nominee\s+director|front\s+compan(?:y|ies)|pass[-\s]?through\s+entit(?:y|ies)|subsidiary\s+compan(?:y|ies)|wholly[-\s]owned\s+subsidiary|related\s+party\s+transaction)\b/gi,
    score: 0.93
  },
  {
    label: 'CORPORATE_SHELL',
    regex:
      /\b([A-Z][A-Za-z\s]{2,40}(?:Holdings?|Ventures?|Capital|Enterprises?|Associates?|Partners?|Solutions?))\s+(?:Pvt\.?\s*Ltd\.?|Private\s+Limited|LLP|LLC|Inc\.?|Corp\.?)\b/g,
    captureGroup: 1,
    score: 0.75
  },

  // ── LEGAL_ENTITY ───────────────────────────────────────────────────────────
  {
    label: 'LEGAL_ENTITY',
    regex:
      /\b(fir\s+(?:no\.?|number)?\s*[\d/]+|case\s+(?:no\.?|number)\s*[\w/]+|arbitration\s+(?:clause|proceeding|award)|writ\s+petition|habeas\s+corpus|public\s+interest\s+litigation|pil|non[-\s]disclosure\s+agreement|nda|memorandum\s+of\s+understanding|mou|power\s+of\s+attorney|poa|indemnity\s+(?:clause|bond)|injunction\s+order|stay\s+order|liquidated\s+damages|force\s+majeure\s+clause|intellectual\s+property\s+rights?|ipr|patent\s+(?:application|no\.?|number)\s*[\w/]+|trademark\s+registration\s+(?:no\.?|number)\s*[\w/]+)\b/gi,
    score: 0.9
  },
  {
    label: 'LEGAL_ENTITY',
    regex:
      /\bunder\s+(?:section|sec\.?|article)\s+(\d+[A-Za-z]?(?:\s*(?:and|&|,)\s*\d+[A-Za-z]?)*)\s+of\s+(?:the\s+)?([A-Z][A-Za-z\s]{3,50}(?:Act|Code|Law|Regulation|Rules?))\b/gi,
    score: 0.85
  },

  // ── BIOMETRIC ──────────────────────────────────────────────────────────────
  {
    label: 'BIOMETRIC',
    regex:
      /\b(fingerprint(?:\s+data)?|retina\s+scan|iris\s+(?:scan|data|recognition)|facial\s+recognition\s+data|face\s+(?:id|scan)|voice\s+(?:print|recognition)|dna\s+(?:profiles?|samples?|data)|genetic\s+(?:data|profile|profiles?|information)|palm\s+print|vein\s+pattern|gait\s+analysis|biometric\s+(?:data|authentication|template|hash)|liveness\s+detection\s+data)\b/gi,
    score: 0.96
  },

  // ── POLITICAL_AFFILIATION ──────────────────────────────────────────────────
  {
    label: 'POLITICAL_AFFILIATION',
    regex:
      /\b(?:member\s+of|affiliated\s+with|supporter\s+of|voted\s+for|campaigns?\s+for)\s+([A-Z][A-Za-z\s]{2,40}(?:Party|Congress|Alliance|Front|Movement|Association))\b/gi,
    captureGroup: 1,
    score: 0.88
  },

  // ── RELIGION ──────────────────────────────────────────────────────────────
  {
    label: 'RELIGION',
    regex:
      /\b(?:religion\s*[:\-]?\s*)(Hindu(?:ism)?|Muslim|Islam|Christian(?:ity)?|Sikh(?:ism)?|Buddhist(?:sm)?|Jain(?:ism)?|Jewish|Judaism|Zoroastrian|Parsi|Bahai|Atheist|Agnostic)\b/gi,
    captureGroup: 1,
    score: 0.89
  }
];

// ─── Overlap Guard ────────────────────────────────────────────────────────────

/**
 * Returns true if [start, end) overlaps with any span in the occupied list.
 */
function isOverlapping(
  start: number,
  end: number,
  occupied: AbstractSpan[]
): boolean {
  return occupied.some(
    (span) => start < span.end && end > span.start
  );
}

// ─── Main Export ─────────────────────────────────────────────────────────────

/**
 * Detect abstract / domain-specific entities in a piece of text.
 *
 * The function returns an array of non-overlapping spans sorted by start
 * offset. When two rules produce overlapping spans, the higher-confidence one
 * wins; ties are broken by span length (longer wins).
 *
 * @param text — The text to scan (should already be Tier-1 and Tier-2 clean).
 * @returns     Array of detected abstract entity spans.
 */
export function detectAbstractEntities(text: string): AbstractSpan[] {
  if (!text || text.length === 0) {
    return [];
  }

  const rawSpans: AbstractSpan[] = [];

  for (const rule of ABSTRACT_RULES) {
    rule.regex.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = rule.regex.exec(text)) !== null) {
      const captureGroup = rule.captureGroup ?? 0;
      const entityText = match[captureGroup]?.trim();

      if (!entityText || entityText.length < 2) {
        continue;
      }

      // Compute the precise start/end of the captured group within the text.
      let entityStart: number;
      let entityEnd: number;

      if (captureGroup > 0 && match[captureGroup] !== undefined) {
        // Find the captured group's offset relative to the full match.
        const fullMatchStart = match.index;
        const groupOffset = match[0].indexOf(match[captureGroup]);
        entityStart = fullMatchStart + (groupOffset >= 0 ? groupOffset : 0);
        entityEnd = entityStart + match[captureGroup].length;
      } else {
        entityStart = match.index;
        entityEnd = match.index + match[0].length;
      }

      rawSpans.push({
        start: entityStart,
        end: entityEnd,
        label: rule.label,
        text: entityText,
        score: rule.score
      });
    }
  }

  // Sort by score descending, then length descending (best span wins overlaps).
  rawSpans.sort(
    (a, b) =>
      b.score - a.score || b.text.length - a.text.length || a.start - b.start
  );

  // Greedily collect non-overlapping spans.
  const occupied: AbstractSpan[] = [];

  for (const span of rawSpans) {
    if (!isOverlapping(span.start, span.end, occupied)) {
      occupied.push(span);
    }
  }

  // Return in reading order.
  return occupied.sort((a, b) => a.start - b.start);
}

/**
 * Apply abstract entity redaction to a single text string.
 *
 * Uses right-to-left replacement to preserve string offsets (the RTL Mutation
 * Engine pattern from the project architecture).
 *
 * @param text            — Source text (post Tier-1 and Tier-2 passes).
 * @param getOrCreateToken — Shared token factory from the calling sanitizer.
 * @returns                Redacted text.
 */
export function applyAbstractRedaction(
  text: string,
  getOrCreateToken: (label: string, originalValue: string) => string
): string {
  const spans = detectAbstractEntities(text);

  if (spans.length === 0) {
    return text;
  }

  // RTL replacement — process spans from rightmost to leftmost so that earlier
  // replacements do not shift the indices of later ones.
  const rtlSpans = [...spans].sort((a, b) => b.start - a.start);
  let result = text;

  for (const span of rtlSpans) {
    const token = getOrCreateToken(span.label, span.text);
    result = result.slice(0, span.start) + token + result.slice(span.end);
  }

  return result;
}
