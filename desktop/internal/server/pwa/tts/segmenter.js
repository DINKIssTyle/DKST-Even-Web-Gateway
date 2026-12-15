/*
 * Sentence splitting and article TTS segmenting (adapted from DAMOANG-Sori).
 * Keeps each spoken chunk under a Web Speech-safe character limit while preserving
 * paragraph indices (`paraIdx`) for reader DOM highlighting and auto-scroll.
 */
import { normalizeText } from "./normalize.js";

const SENTENCE_SPLIT = /(?<=[.?!…。！？])\s+|\n+/;
const CLAUSE_SPLIT = /(?<=[,;:])\s+/;

/**
 * Split a paragraph into sentences, breaking overly long sentences at clauses or spaces.
 * @param {string} text
 * @param {number} [maxLen=220]
 * @returns {string[]}
 */
export function splitIntoChunks(text, maxLen = 220) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const rawSentences = clean
    .split(SENTENCE_SPLIT)
    .map((s) => s.trim())
    .filter(Boolean);
  const result = [];

  for (const sentence of rawSentences) {
    if (sentence.length <= maxLen) {
      result.push(sentence);
      continue;
    }
    const clauses = sentence
      .split(CLAUSE_SPLIT)
      .map((s) => s.trim())
      .filter(Boolean);
    let buf = "";
    for (const clause of clauses) {
      if (clause.length > maxLen) {
        if (buf) {
          result.push(buf);
          buf = "";
        }
        const words = clause.split(/\s+/);
        let wbuf = "";
        for (const w of words) {
          if (w.length > maxLen) {
            if (wbuf) {
              result.push(wbuf);
              wbuf = "";
            }
            for (let i = 0; i < w.length; i += maxLen) {
              result.push(w.slice(i, i + maxLen));
            }
          } else if (!wbuf) {
            wbuf = w;
          } else if (wbuf.length + 1 + w.length <= maxLen) {
            wbuf += " " + w;
          } else {
            result.push(wbuf);
            wbuf = w;
          }
        }
        if (wbuf) result.push(wbuf);
      } else if (!buf) {
        buf = clause;
      } else if (buf.length + 1 + clause.length <= maxLen) {
        buf += " " + clause;
      } else {
        result.push(buf);
        buf = clause;
      }
    }
    if (buf) result.push(buf);
  }
  return result;
}

/**
 * Split article body text into paragraphs using the same blank-line rule as `renderTextParagraphs`.
 * @param {string} bodyText
 * @returns {string[]}
 */
export function splitBodyParagraphs(bodyText) {
  const cleaned = String(bodyText || "").replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
}

/**
 * Build flat TTS segments from an article's title and body paragraphs.
 * Each segment carries `section` ('title' | 'body'), `paraIdx` (-1 for title, 0..N for body),
 * `text` (normalized spoken text), and `pauseAfterMs`.
 *
 * @param {{ title?: string, bodyText?: string, paragraphs?: string[], maxLen?: number }} opts
 * @returns {Array<{ section: 'title'|'body', paraIdx: number, text: string, pauseAfterMs: number }>}
 */
export function buildArticleSegments({ title = "", bodyText = "", paragraphs = null, maxLen = 220 } = {}) {
  const segments = [];
  const normTitle = normalizeText(title);
  if (normTitle) {
    const titleChunks = splitIntoChunks(normTitle, maxLen);
    titleChunks.forEach((chunk, i) => {
      segments.push({
        section: "title",
        paraIdx: -1,
        text: chunk,
        pauseAfterMs: i === titleChunks.length - 1 ? 300 : 0,
      });
    });
  }

  const paras = Array.isArray(paragraphs) ? paragraphs : splitBodyParagraphs(bodyText);
  paras.forEach((rawPara, paraIdx) => {
    const norm = normalizeText(rawPara);
    if (!norm) return;
    const chunks = splitIntoChunks(norm, maxLen);
    chunks.forEach((chunk, i) => {
      const isLast = i === chunks.length - 1;
      segments.push({
        section: "body",
        paraIdx,
        text: chunk,
        pauseAfterMs: isLast ? 350 : 0,
      });
    });
  });

  return segments;
}
