import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getGeminiClient } from './server/gemini.ts';
import type {
  Citation,
  GroundedSource,
  PipelineStep,
  RefutationPayload,
  RefuteStreamEvent,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const PRIMARY_MODEL = 'gemini-3-flash-preview';
const ALLOWED_LIBRARY_HOSTS = new Set([
  'ar.lib.eshia.ir',
  'ablibrary.net',
  'grpc.ablibrary.net',
  'shamela.ws',
  'www.shamela.ws',
  'mcp.shamela.ws',
]);

// Verified canonical Sunni book IDs inside mcp.shamela.ws
const CANONICAL_SAHIHAYN_IDS = [1681, 1727, 25794]; // صحيح البخاري، صحيح مسلم، مسند أحمد
const CANONICAL_SUNAN_IDS = [1435, 1726, 1198, 2266]; // الترمذي، أبو داود، ابن ماجه، المستدرك للحاكم
const CANONICAL_TAFSIR_HISTORY_IDS = [7798, 8473, 1673, 9783]; // تفسير الطبري، تفسير ابن كثير، فتح الباري، تاريخ الطبري

const CANONICAL_BOOK_ID_SET = new Set([
  ...CANONICAL_SAHIHAYN_IDS,
  ...CANONICAL_SUNAN_IDS,
  ...CANONICAL_TAFSIR_HISTORY_IDS,
]);

interface RetrievedSourceText {
  bookId: string;
  pageId: string;
  title: string;
  volumeAndPage?: string;
  url: string;
  text: string;
  sourceDomain: 'ar.lib.eshia.ir' | 'ablibrary.net' | 'shamela.ws';
  isCanonical?: boolean;
}

interface BattlePlan {
  title: string;
  targetSymbol: string;
  hiddenNarration: string;
  counterThesis: string;
  syllogismTrap: string;
  shiaQueries: string[];
  sahihaynQueries: string[];
  sunanQueries: string[];
  tafsirHistoryQueries: string[];
  broadQueries: string[];
}

function sanitizeHttpUrl(rawUrl: string | undefined | null, fallback = ''): string {
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function formatUrlLabel(url: string, fallback: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname;
    const label = `${host}${cleanPath}`;
    return label.length > 48 ? `${label.slice(0, 45)}...` : label;
  } catch {
    return fallback;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)));
}

function normalizeArabicForMatch(text: string): string {
  return text
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200c\u200f]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether the model's quote genuinely appears in the live-fetched source text.
 * Prevents fabricated or inverted quotes (like misquoting Sayyid al-Khu'i).
 */
function verifyOrReplaceQuote(modelQuote: string, sourceText: string): { quote: string; replaced: boolean } {
  const cleanSource = sourceText.trim();
  const normSource = normalizeArabicForMatch(cleanSource);
  const normQuote = normalizeArabicForMatch(modelQuote);

  const quoteTokens = normQuote.split(' ').filter((w) => w.length >= 3);
  if (quoteTokens.length < 4 || normSource.length < 15) {
    return { quote: cleanSource.slice(0, 700), replaced: true };
  }

  let matched = 0;
  for (const tok of quoteTokens) {
    if (normSource.includes(tok)) matched += 1;
  }
  const overlapRatio = matched / quoteTokens.length;

  // Require >= 78% word-level fidelity against the fetched full-page text
  if (overlapRatio >= 0.78) {
    return { quote: modelQuote.trim(), replaced: false };
  }
  // Otherwise enforce verbatim text directly from the fetched official page (stripping internal context labels)
  const sanitized = cleanSource
    .replace(/\[(?:الصفحة المطلوبة|صفحة مجاورة|ص)\s*[^\]]*\]:\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const snippet = sanitized.slice(0, 900);
  const lastPeriod = Math.max(snippet.lastIndexOf('.'), snippet.lastIndexOf('؟'), snippet.lastIndexOf('!'), snippet.lastIndexOf('؛'));
  const cleanCut = lastPeriod > 220 ? snippet.slice(0, lastPeriod + 1) : snippet;
  return { quote: cleanCut.trim(), replaced: true };
}

function isLikelyPersian(text: string): boolean {
  const persianMarkers = /\b(است|شود|می\s*شود|نیست|دارد|ندارد|باید|اینکه|در\s+مورد|گفته|مى|چون|اگر\s+چه|کرده|بوده|براى|همه|هیچ)\b/g;
  const charMarkers = /[گچپژ]/g;
  const markerHits = (text.match(persianMarkers) || []).length;
  const charHits = (text.match(charMarkers) || []).length;
  return charHits >= 2 || markerHits >= 4;
}

function parseMarkdownCitation(markdown: string | undefined): { title: string; url: string } | null {
  if (!markdown || typeof markdown !== 'string') return null;
  const match = markdown.match(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/);
  if (!match) return null;
  const safeUrl = sanitizeHttpUrl(match[2]);
  if (!safeUrl) return null;
  return { title: match[1].trim(), url: safeUrl };
}

function extractBookAndPageFromShamelaUrl(url: string): { bookId: number; pageId: number } {
  const match = url.match(/shamela\.ws\/book\/(\d+)\/(\d+)/i);
  if (!match) return { bookId: 0, pageId: 0 };
  return { bookId: Number(match[1]), pageId: Number(match[2]) };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================================
// LIVE SHIA LIBRARIES RETRIEVAL — EXCLUSIVELY:
//   1) https://ar.lib.eshia.ir/  (مكتبة مدرسة الفقاهة - العربية)
//   2) https://ablibrary.net/    (مكتبة أهل البيت عليهم السلام)
// ============================================================================

async function searchEshiaLibrary(query: string): Promise<RetrievedSourceText[]> {
  const trimmed = query.trim().slice(0, 90);
  if (trimmed.length < 2) return [];
  const url = `https://ar.lib.eshia.ir/search?query=${encodeURIComponent(trimmed)}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; MufnidResearch/1.0)',
          Accept: 'text/html',
        },
        signal: controller.signal,
      });
      if (!response.ok) return [];
      const html = await response.text();
      const blocks = html.split('<div class="result">').slice(1, 14);
      const results: RetrievedSourceText[] = [];

      for (const block of blocks) {
        const pathMatch = block.match(/href="(\/(\d+)\/(\d+)\/(\d+))(?:\?[^"]*)?"/);
        const titleMatch = block.match(/href="\/\d+\/\d+\/\d+(?:\?[^"]*)?"[^>]*>([\s\S]*?)<\/a>/);
        const previewMatch = block.match(/<div class="preview">([\s\S]*?)<\/div>/);
        if (!pathMatch || !titleMatch) continue;

        const cleanTitleRaw = decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, ' '))
          .replace(/\s+/g, ' ')
          .trim();

        const bookId = pathMatch[2];
        const vol = pathMatch[3];
        const page = pathMatch[4];
        const canonicalUrl = `https://ar.lib.eshia.ir/${bookId}/${vol}/${page}`;

        let bookTitle = cleanTitleRaw
          .replace(/(?:اسم الكتاب|نام کتاب)\s*:\s*/g, '')
          .replace(/،?\s*(?:المجلد|جلد)\s*:\s*\d+/g, '')
          .replace(/،?\s*(?:الصفحة|صفحه)\s*:\s*\d+/g, '')
          .trim();
        if (!bookTitle) bookTitle = `كتاب (${bookId})`;

        const previewText = previewMatch
          ? decodeHtmlEntities(previewMatch[1].replace(/<[^>]+>/g, ' '))
              .replace(/\s+/g, ' ')
              .trim()
          : '';

        const JUNK_ESHIA_TITLE_RE =
          /سخنرانی|مقالات|خارج\s+کلام|درس\s+خارج|آیینه\s+پژوهش|یادنامه|همایش|مجموعه\s+مقالات|مجلة|معجم\s+ما\s+كتب|فهرس|تذكرة\s+الخواص|فضائل\s+أهل\s+البيت\s*\(?\s*ع\s*\)?\s*من\s+كتاب\s+فضائل\s+الصحابة|مسند\s+الإمام\s+أحمد|منهاج\s+السنة/;

        if (
          previewText.length < 30 ||
          isLikelyPersian(previewText) ||
          isLikelyPersian(bookTitle) ||
          JUNK_ESHIA_TITLE_RE.test(bookTitle) ||
          SUNNI_AUTHOR_EXCLUDE_RE.test(bookTitle)
        ) {
          continue;
        }

        results.push({
          bookId: `eshia-${bookId}`,
          pageId: `${vol}-${page}`,
          title: bookTitle,
          volumeAndPage: `ج ${vol}، ص ${page}`,
          url: canonicalUrl,
          text: previewText.slice(0, 750),
          sourceDomain: 'ar.lib.eshia.ir',
        });
      }
      return results;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

async function fetchEshiaFullPageText(pageUrl: string): Promise<string | null> {
  try {
    const parsed = new URL(pageUrl);
    if (parsed.hostname !== 'ar.lib.eshia.ir') return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const response = await fetch(parsed.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; MufnidResearch/1.0)',
          Accept: 'text/html',
        },
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const html = await response.text();
      const idx = html.indexOf('id="book-page-content"');
      if (idx === -1) return null;

      // Read a generous full-page window (stopping before footer/scripts) instead of a cut-off snippet
      let slice = html.slice(idx, idx + 15000);
      const footerCut = slice.search(/id="footer"|class="[^"]*footer|<!--\s*footer/i);
      if (footerCut > 300) {
        slice = slice.slice(0, footerCut);
      }

      const stripped = decodeHtmlEntities(
        slice
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
      )
        .replace(/^id="book-page-content"[^>]*>/i, '')
        .replace(/جستجوی سریع[\s\S]{0,160}اعراب گذاری/g, '')
        .replace(/البحث السريع[\s\S]{0,160}التشكيل/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (stripped.length < 60 || isLikelyPersian(stripped.slice(0, 260))) {
        return null;
      }
      return stripped.slice(0, 2800);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

interface AbLibraryContentNode {
  text?: { text?: string };
  children?: AbLibraryContentNode[];
}

function extractAbLibraryText(nodes: AbLibraryContentNode[] | undefined): string {
  if (!Array.isArray(nodes)) return '';
  let out = '';
  for (const node of nodes) {
    if (typeof node?.text?.text === 'string') {
      out += node.text.text;
    }
    if (Array.isArray(node?.children)) {
      out += extractAbLibraryText(node.children);
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

const SUNNI_AUTHOR_EXCLUDE_RE =
  /البخاري|صحيح مسلم|الإمام الشافعي|ابن تيمية|ابن كثير|الطبري|الترمذي|أبي داود|ابن ماجه|النسائي|ابن حجر|الذهبي|البيهقي|النووي|القرطبي|ابن القيم|الألباني|الحاكم النيسابوري|سبط ابن الجوزي|ابن الجوزي|أحمد بن حنبل|ابن عساكر|ابن حزم|السيوطي|الخطيب البغدادي|ابن أبي الحديد|تذكرة الخواص|منهاج السنة|مسند الإمام أحمد/;

async function searchAbLibrary(query: string): Promise<RetrievedSourceText[]> {
  const trimmed = query.trim().slice(0, 90);
  if (trimmed.length < 2) return [];
  const endpoint =
    'https://grpc.ablibrary.net/ablibrary.services.search_service.SearchService/Search';

  try {
    const parsedUrl = new URL(endpoint);
    if (!ALLOWED_LIBRARY_HOSTS.has(parsedUrl.hostname)) return [];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(parsedUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-language-id': 'ar',
        },
        body: JSON.stringify({
          query: trimmed,
          languageIds: ['ar'],
          paginate: { page: 1, perPage: 8 },
        }),
        signal: controller.signal,
      });
      if (!response.ok) return [];

      const payload = (await response.json()) as {
        results?: Array<{
          book?: {
            id?: string | number;
            title?: string;
            volume?: string | number;
            volumeNumber?: string | number;
            categories?: Array<{ name?: string }>;
            contributors?: Array<{
              role?: { slug?: string };
              contributor?: { name?: string };
            }>;
          };
          result?: {
            abx?: {
              page?: {
                id?: string | number;
                number?: number;
                label?: string;
                contents?: AbLibraryContentNode[];
              };
            };
          };
        }>;
      };

      const rows = Array.isArray(payload.results) ? payload.results : [];
      const results: RetrievedSourceText[] = [];

      for (const row of rows) {
        const bookId = row.book?.id !== undefined ? String(row.book.id) : '';
        const titleRaw = typeof row.book?.title === 'string' ? row.book.title.trim() : '';
        const pageObj = row.result?.abx?.page;
        const pageNum = pageObj?.number ?? pageObj?.label ?? pageObj?.id;
        if (!bookId || !titleRaw || pageNum === undefined || pageNum === '') continue;

        const author =
          (row.book?.contributors || []).find((c) => c.role?.slug === 'author')?.contributor
            ?.name || '';
        const catNames = (row.book?.categories || []).map((c) => c.name || '').join(' ');

        // Keep Stage 1 strictly within authentic Shia Imami primary literature
        if (
          /أهل السنة|العامة|المذاهب الأربعة/.test(catNames) ||
          SUNNI_AUTHOR_EXCLUDE_RE.test(author) ||
          SUNNI_AUTHOR_EXCLUDE_RE.test(titleRaw)
        ) {
          continue;
        }

        const extractedText = extractAbLibraryText(pageObj?.contents);
        if (extractedText.length < 35 || isLikelyPersian(extractedText)) continue;

        const volRaw = row.book?.volumeNumber ?? row.book?.volume;
        const volStr = volRaw !== undefined && String(volRaw).trim() ? String(volRaw).trim() : '';
        const pageStr = String(pageNum).trim();
        const canonicalUrl = `https://ablibrary.net/books/${encodeURIComponent(bookId)}?page=${encodeURIComponent(pageStr)}`;
        const fullTitle = author ? `${titleRaw} (${author})` : titleRaw;

        results.push({
          bookId: `ablib-${bookId}`,
          pageId: `${volStr}-${pageStr}`,
          title: fullTitle,
          volumeAndPage: volStr ? `ج ${volStr}، ص ${pageStr}` : `ص ${pageStr}`,
          url: canonicalUrl,
          text: extractedText.slice(0, 880),
          sourceDomain: 'ablibrary.net',
        });
      }
      return results;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

/**
 * Deeply reads [page - 1, page, page + 1] from ablibrary.net using BookService/Contents
 * so the model understands full arguments and what lies between the lines, not half-sentences.
 */
async function fetchAbLibraryContextPages(
  rawBookId: string,
  pageStr: string
): Promise<string | null> {
  const numericBookId = rawBookId.replace(/^ablib-/, '');
  const pageNum = Number(pageStr);
  if (!numericBookId || !Number.isFinite(pageNum) || pageNum < 1) return null;

  const pageNumbers = [pageNum - 1, pageNum, pageNum + 1].filter((n) => n >= 1);
  const endpoint =
    'https://grpc.ablibrary.net/ablibrary.services.book_service.BookService/Contents';

  try {
    const parsedUrl = new URL(endpoint);
    if (!ALLOWED_LIBRARY_HOSTS.has(parsedUrl.hostname)) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const response = await fetch(parsedUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-language-id': 'ar',
        },
        body: JSON.stringify({
          bookId: numericBookId,
          pageNumbers,
        }),
        signal: controller.signal,
      });
      if (!response.ok) return null;

      const data = (await response.json()) as {
        abx?: {
          pages?: Array<{
            number?: number;
            label?: string;
            contents?: AbLibraryContentNode[];
          }>;
        };
      };
      const pages = Array.isArray(data.abx?.pages) ? data.abx.pages : [];
      if (pages.length === 0) return null;

      const combined = pages
        .map((p) => {
          const pTxt = extractAbLibraryText(p.contents);
          if (!pTxt || isLikelyPersian(pTxt.slice(0, 260))) return '';
          const lbl = p.number ?? p.label ?? '';
          return `[ص ${lbl}]: ${pTxt}`;
        })
        .filter(Boolean)
        .join('\n')
        .trim();

      if (combined.length < 80) return null;
      return combined.slice(0, 3400);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

async function runLiveShiaRetrieval(
  queries: string[],
  onProgress: (info: { round: number; totalRounds: number; snippets: number; books: number }) => void,
  shouldAbort: () => boolean
): Promise<{
  selected: RetrievedSourceText[];
  byUrl: Map<string, RetrievedSourceText>;
  allSources: GroundedSource[];
  totalRaw: number;
  eshiaRaw: number;
  ablibraryRaw: number;
  uniqueBooks: number;
  queriesRun: number;
}> {
  const seenUrls = new Set<string>();
  const eshiaUnique: RetrievedSourceText[] = [];
  const ablibUnique: RetrievedSourceText[] = [];
  const bookIds = new Set<string>();
  const byUrl = new Map<string, RetrievedSourceText>();
  const cleanQueries = queries.map((q) => q.trim()).filter((q) => q.length >= 2).slice(0, 4);

  let queriesRun = 0;
  for (let i = 0; i < cleanQueries.length; i++) {
    if (shouldAbort()) break;
    if (i > 0) await sleep(300);
    queriesRun += 1;

    const [eshiaHits, ablibHits] = await Promise.all([
      searchEshiaLibrary(cleanQueries[i]),
      searchAbLibrary(cleanQueries[i]),
    ]);

    for (const h of eshiaHits) {
      if (seenUrls.has(h.url)) continue;
      seenUrls.add(h.url);
      eshiaUnique.push(h);
      bookIds.add(h.bookId);
      byUrl.set(h.url, h);
    }
    for (const h of ablibHits) {
      if (seenUrls.has(h.url)) continue;
      seenUrls.add(h.url);
      ablibUnique.push(h);
      bookIds.add(h.bookId);
      byUrl.set(h.url, h);
    }

    onProgress({
      round: i + 1,
      totalRounds: cleanQueries.length,
      snippets: eshiaUnique.length + ablibUnique.length,
      books: bookIds.size,
    });
  }

  // Diversify across BOTH approved Shia libraries (up to 6 from ar.lib.eshia.ir + up to 8 from ablibrary.net)
  const selected: RetrievedSourceText[] = [];
  const bookCount = new Map<string, number>();

  const pushDiversified = (pool: RetrievedSourceText[], capPerBook: number, maxAdd: number) => {
    let added = 0;
    for (const item of pool) {
      if (added >= maxAdd) break;
      const c = bookCount.get(item.bookId) ?? 0;
      if (c >= capPerBook) continue;
      selected.push(item);
      bookCount.set(item.bookId, c + 1);
      added += 1;
    }
  };

  pushDiversified(eshiaUnique, 2, 6);
  pushDiversified(ablibUnique, 2, 8);

  // DEEP READING: read full #book-page-content on ar.lib.eshia.ir AND 3-page context on ablibrary.net!
  if (!shouldAbort() && selected.length > 0) {
    const eshiaToEnrich = selected.filter((s) => s.sourceDomain === 'ar.lib.eshia.ir').slice(0, 6);
    const ablibToEnrich = selected.filter((s) => s.sourceDomain === 'ablibrary.net').slice(0, 6);

    await Promise.all([
      ...eshiaToEnrich.map(async (item) => {
        const fullText = await fetchEshiaFullPageText(item.url);
        if (fullText && fullText.length > item.text.length * 0.8) {
          item.text = fullText;
          byUrl.set(item.url, item);
        }
      }),
      ...ablibToEnrich.map(async (item) => {
        const parts = item.pageId.split('-');
        const targetPage = parts[parts.length - 1] || '';
        const ctxText = await fetchAbLibraryContextPages(item.bookId, targetPage);
        if (ctxText && ctxText.length > item.text.length * 0.8) {
          item.text = ctxText;
          byUrl.set(item.url, item);
        }
      }),
    ]);
  }

  const allUnique = [...eshiaUnique.slice(0, 12), ...ablibUnique.slice(0, 12)];
  const allSources = allUnique.map((s) => ({
    url: s.url,
    title: `${s.title}${s.volumeAndPage ? ` (${s.volumeAndPage})` : ''} — ${s.sourceDomain}`,
  }));

  return {
    selected,
    byUrl,
    allSources,
    totalRaw: eshiaUnique.length + ablibUnique.length,
    eshiaRaw: eshiaUnique.length,
    ablibraryRaw: ablibUnique.length,
    uniqueBooks: bookIds.size,
    queriesRun,
  };
}

// ============================================================================
// LIVE SUNNI LIBRARY RETRIEVAL — mcp.shamela.ws (المكتبة الشاملة)
// ============================================================================

async function callShamelaTool(
  name: 'shamela_find' | 'shamela_find_scoped',
  args: Record<string, unknown>
): Promise<RetrievedSourceText[]> {
  const endpoint = 'https://mcp.shamela.ws';
  try {
    const parsedUrl = new URL(endpoint);
    if (!ALLOWED_LIBRARY_HOSTS.has(parsedUrl.hostname)) return [];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(parsedUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
        signal: controller.signal,
      });

      if (!response.ok) return [];
      const data = (await response.json()) as {
        result?: {
          isError?: boolean;
          content?: Array<{ type?: string; text?: string }>;
        };
      };
      if (data.result?.isError) return [];
      const rawText = data.result?.content?.[0]?.text;
      if (!rawText) return [];

      const payload = JSON.parse(rawText) as {
        ok?: boolean;
        evidence?: {
          sources?: Array<{
            book_id?: number;
            page_id?: number;
            text?: string;
            citation?: { markdown?: string };
          }>;
        };
      };
      if (payload.ok === false) return [];

      const rawSources = Array.isArray(payload.evidence?.sources) ? payload.evidence.sources : [];
      const snippets: RetrievedSourceText[] = [];
      for (const item of rawSources) {
        const cite = parseMarkdownCitation(item.citation?.markdown);
        const text = typeof item.text === 'string' ? item.text.trim().slice(0, 880) : '';
        const urlIds = cite ? extractBookAndPageFromShamelaUrl(cite.url) : { bookId: 0, pageId: 0 };
        const bookIdNum = typeof item.book_id === 'number' ? item.book_id : urlIds.bookId;
        const pageIdNum = typeof item.page_id === 'number' ? item.page_id : urlIds.pageId;
        if (!cite || !text) continue;

        const volMatch = cite.title.match(/\(([^)]+)\)\s*$/);
        snippets.push({
          bookId: String(bookIdNum),
          pageId: String(pageIdNum),
          title: cite.title,
          volumeAndPage: volMatch ? volMatch[1].trim() : undefined,
          url: cite.url,
          text,
          sourceDomain: 'shamela.ws',
          isCanonical: CANONICAL_BOOK_ID_SET.has(bookIdNum),
        });
      }
      return snippets;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

async function callShamelaOpenMany(
  targets: RetrievedSourceText[]
): Promise<Map<string, string>> {
  const enriched = new Map<string, string>();
  const pages = targets
    .map((t) => ({ book_id: Number(t.bookId), page_id: Number(t.pageId) }))
    .filter((p) => Number.isFinite(p.book_id) && p.book_id > 0 && Number.isFinite(p.page_id) && p.page_id > 0)
    .slice(0, 7);

  if (pages.length === 0) return enriched;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch('https://mcp.shamela.ws', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'shamela_open_many',
            arguments: { pages, context: 1, max_total_chars: 36000 },
          },
        }),
        signal: controller.signal,
      });
      if (!response.ok) return enriched;
      const data = (await response.json()) as {
        result?: { isError?: boolean; content?: Array<{ type?: string; text?: string }> };
      };
      if (data.result?.isError) return enriched;
      const rawText = data.result?.content?.[0]?.text;
      if (!rawText) return enriched;

      const payload = JSON.parse(rawText) as {
        sources?: Array<{
          book_id?: number;
          page_id?: number;
          text?: string;
        }>;
      };
      const allOpened = Array.isArray(payload.sources) ? payload.sources : [];
      const byBookPage = new Map<string, string>();
      for (const s of allOpened) {
        if (typeof s.book_id === 'number' && typeof s.page_id === 'number' && typeof s.text === 'string') {
          byBookPage.set(`${s.book_id}:${s.page_id}`, s.text.trim());
        }
      }

      // Stitch [page-1, page, page+1] cleanly around each target canonical hit!
      for (const t of targets) {
        const bId = Number(t.bookId);
        const pId = Number(t.pageId);
        const chunks: string[] = [];
        for (const np of [pId - 1, pId, pId + 1]) {
          const found = byBookPage.get(`${bId}:${np}`);
          if (found) {
            chunks.push(np === pId ? `[الصفحة المطلوبة ${np}]:\n${found}` : `[صفحة مجاورة ${np}]:\n${found}`);
          }
        }
        if (chunks.length > 0) {
          enriched.set(t.url, chunks.join('\n\n').slice(0, 3400));
        }
      }
      return enriched;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return enriched;
  }
}

async function runCanonicalShamelaRetrieval(
  plan: BattlePlan,
  onProgress: (info: { round: number; totalRounds: number; snippets: number; books: number }) => void,
  shouldAbort: () => boolean
): Promise<{
  selected: RetrievedSourceText[];
  byUrl: Map<string, RetrievedSourceText>;
  allSources: GroundedSource[];
  totalRaw: number;
  uniqueBooks: number;
  queriesRun: number;
}> {
  const seenUrls = new Set<string>();
  const allUnique: RetrievedSourceText[] = [];
  const bookIds = new Set<string>();
  const byUrl = new Map<string, RetrievedSourceText>();

  const tasks: Array<{
    tool: 'shamela_find_scoped' | 'shamela_find';
    args: Record<string, unknown>;
  }> = [];

  for (const q of plan.sahihaynQueries.slice(0, 3)) {
    if (q.trim().length >= 2) {
      tasks.push({
        tool: 'shamela_find_scoped',
        args: { book_ids: CANONICAL_SAHIHAYN_IDS, query: q.trim().slice(0, 80), limit: 8, difficulty: 'hard' },
      });
    }
  }
  for (const q of plan.sunanQueries.slice(0, 2)) {
    if (q.trim().length >= 2) {
      tasks.push({
        tool: 'shamela_find_scoped',
        args: { book_ids: CANONICAL_SUNAN_IDS, query: q.trim().slice(0, 80), limit: 8, difficulty: 'hard' },
      });
    }
  }
  for (const q of plan.tafsirHistoryQueries.slice(0, 1)) {
    if (q.trim().length >= 2) {
      tasks.push({
        tool: 'shamela_find_scoped',
        args: { book_ids: CANONICAL_TAFSIR_HISTORY_IDS, query: q.trim().slice(0, 80), limit: 8, difficulty: 'hard' },
      });
    }
  }
  for (const q of plan.broadQueries.slice(0, 1)) {
    if (q.trim().length >= 2) {
      tasks.push({
        tool: 'shamela_find',
        args: { keywords: [q.trim().slice(0, 80)] },
      });
    }
  }

  let queriesRun = 0;
  for (let i = 0; i < tasks.length; i++) {
    if (shouldAbort()) break;
    if (i > 0) {
      await sleep(500);
      if (shouldAbort()) break;
    }
    queriesRun += 1;
    const hits = await callShamelaTool(tasks[i].tool, tasks[i].args);
    for (const h of hits) {
      if (seenUrls.has(h.url)) continue;
      seenUrls.add(h.url);
      allUnique.push(h);
      if (h.bookId) bookIds.add(h.bookId);
      byUrl.set(h.url, h);
    }
    onProgress({
      round: i + 1,
      totalRounds: tasks.length,
      snippets: allUnique.length,
      books: bookIds.size,
    });
  }

  const canonical = allUnique.filter((s) => s.isCanonical);
  const supplementary = allUnique.filter((s) => !s.isCanonical);
  const selected: RetrievedSourceText[] = [];
  const bookCount = new Map<string, number>();

  const pushDiversified = (pool: RetrievedSourceText[], capPerBook: number, maxTotal: number) => {
    for (const item of pool) {
      if (selected.length >= maxTotal) break;
      const c = bookCount.get(item.bookId) ?? 0;
      if (c >= capPerBook) continue;
      selected.push(item);
      bookCount.set(item.bookId, c + 1);
    }
  };
  pushDiversified(canonical, 4, 18);
  pushDiversified(supplementary, 1, 20);

  // DEEP READING: Open the top 7 canonical Sunni hits WITH neighboring pages (context: 1) via shamela_open_many!
  if (!shouldAbort() && selected.length > 0) {
    const canonicalTargets = selected.filter((s) => s.isCanonical).slice(0, 7);
    const openedMap = await callShamelaOpenMany(canonicalTargets);
    for (const item of selected) {
      const fullCtx = openedMap.get(item.url);
      if (fullCtx && fullCtx.length > item.text.length) {
        item.text = fullCtx;
        byUrl.set(item.url, item);
      }
    }
  }

  const allSources = allUnique.slice(0, 26).map((s) => ({
    url: s.url,
    title: s.title,
  }));

  return {
    selected,
    byUrl,
    allSources,
    totalRaw: allUnique.length,
    uniqueBooks: bookIds.size,
    queriesRun,
  };
}

// ============================================================================
// CLOSE-READING & BETWEEN-THE-LINES EVIDENCE DISTILLATION ("المحقق الفاحص")
// ============================================================================

interface CloseReadDossier {
  source: RetrievedSourceText;
  speakerRole: string;
  relevanceScore: number;
  exactQuote: string;
  betweenTheLines: string;
}

const CLOSE_READ_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          speakerRole: {
            type: 'string',
            enum: [
              'author_imami_position',
              'quran_or_masum_proof',
              'historical_critique',
              'sunni_canonical_proof',
              'opponent_quote_refuted',
              'irrelevant',
            ],
          },
          relevanceScore: { type: 'integer', minimum: 0, maximum: 10 },
          exactQuote: {
            type: 'string',
            description: 'أدق جملة أو فقرة حرفية مقتطعة تماماً من النص الكامل تخدم الهدف مباشرة',
          },
          betweenTheLines: {
            type: 'string',
            description: 'استنباط دقيق لما بين السطور: من المتكلم الحقيقي؟ ما الدلالة الخفية أو التناقض الذي يفضح الخصم أو يثبت البراءة أو يُدين رموز الخصم؟',
          },
        },
        required: ['url', 'speakerRole', 'relevanceScore', 'exactQuote', 'betweenTheLines'],
      },
    },
  },
  required: ['findings'],
} as const;

async function closeReadSources(
  ai: NonNullable<ReturnType<typeof getGeminiClient>>,
  question: string,
  plan: BattlePlan,
  side: 'shia' | 'sunni',
  sources: RetrievedSourceText[],
  byUrl: Map<string, RetrievedSourceText>,
  shouldAbort: () => boolean
): Promise<CloseReadDossier[]> {
  if (sources.length === 0 || shouldAbort()) return [];

  const pagesPayload = sources
    .slice(0, 12)
    .map(
      (s, i) =>
        `[ملف ${i + 1} — ${s.sourceDomain}] ${s.title}${s.volumeAndPage ? ` (${s.volumeAndPage})` : ''}\nالرابط: ${s.url}\nالنص الكامل مع السياق المجاور:\n${s.text.slice(0, 2200)}`
    )
    .join('\n\n────────────────\n\n');

  const systemPrompt =
    side === 'shia'
      ? `أنت **محقق عقائدي وتاريخي فاحص** تقرأ كل صفحة كاملة وما جاورها بتمعّن شديد قبل أن يُكتب حرف واحد في التفنيد.
مهمتك: استنباط **بيت القصيد وما بين السطور** من صفحات ar.lib.eshia.ir و ablibrary.net لدحض الشبهة عن (${plan.targetSymbol}) وإسقاط رواية (${plan.hiddenNarration}).
- افحص جيداً **من المتكلم الحقيقي** في الصفحة! إذا كان المؤلف ينقل كلام الخصم ليردّه، ضع speakerRole = "opponent_quote_refuted" واشرح ذلك في betweenTheLines.
- أعطِ relevanceScore من 0 إلى 10 بصرامة قاسية! أي صفحة فهرسية أو هامشية أو بعيدة أو فارسية أو لا تضيف حجة حقيقية خذها بصفر أو دون 7.
- اقتطع في exactQuote **العبارة الحرفية الأدق** التي تثبت الجواب الحاسم (وليس مقدمة عامة أو عنوان باب!).`
      : `أنت **محقق حديثي ومناظر فاحص** تقرأ كل صفحة كاملة من المكتبة الشاملة (shamela.ws) وما جاورها بتمعّن شديد لاقتناص **الأدلة القاصمة وما بين السطور** التي تُدين رموز الخصم وتقلب الطاولة.
مهمتك: خدمة القياس المنطقي القاتل: (${plan.syllogismTrap}).
- افحص **الإسناد، متن الحديث كاملاً، قول الراوي، وبداية/نهاية القصة في الصفحات المجاورة** لتكشف التناقض الخفي أو الإقرار الصريح!
- أعطِ relevanceScore من 0 إلى 10 بصرامة قاسية! أي متن لا يخدم عين الشبهة أو المقدمة الكبرى أو المقدمة الصغرى يُعطى أقل من 7 ويُرفض فوراً.
- اقتطع في exactQuote **العبارة الحرفية القاصمة** (مثل عبارة الهجران أو الغضب أو الشرط أو التناقض).`;

  try {
    const res = await callWithRetry(
      () =>
        ai.interactions.create({
          model: PRIMARY_MODEL,
          system_instruction: systemPrompt,
          input: `الشبهة: "${question}"\nالرمز المستهدف بالطعن: ${plan.targetSymbol}\nالرواية المستترة: ${plan.hiddenNarration}\nأطروحة قلب الطاولة: ${plan.counterThesis}\n\n=== الصفحات الكاملة المقروءة بتمعن ===\n${pagesPayload}\n\nافحص كل ملف بدقة وأخرج JSON بالمكتشفات.`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: CLOSE_READ_SCHEMA,
          },
          store: false,
        }),
      shouldAbort,
      1
    );

    const parsed = safeJsonParse(res.output_text || '');
    const rawFindings = Array.isArray(parsed?.findings) ? parsed.findings : [];
    const dossiers: CloseReadDossier[] = [];
    const seen = new Set<string>();

    for (const f of rawFindings) {
      if (!f || typeof f !== 'object') continue;
      const obj = f as Record<string, unknown>;
      const url = sanitizeHttpUrl(typeof obj.url === 'string' ? obj.url : '');
      const src = url ? byUrl.get(url) : undefined;
      if (!src || seen.has(src.url)) continue;

      const score = typeof obj.relevanceScore === 'number' ? obj.relevanceScore : 0;
      const role = typeof obj.speakerRole === 'string' ? obj.speakerRole : 'irrelevant';
      if (score < 7 || role === 'irrelevant') continue;

      const rawQ = typeof obj.exactQuote === 'string' ? obj.exactQuote : '';
      const { quote } = verifyOrReplaceQuote(rawQ, src.text);
      const between =
        typeof obj.betweenTheLines === 'string' ? obj.betweenTheLines.trim() : '';

      seen.add(src.url);
      dossiers.push({
        source: src,
        speakerRole: role,
        relevanceScore: score,
        exactQuote: quote,
        betweenTheLines: between,
      });
    }

    dossiers.sort((a, b) => b.relevanceScore - a.relevanceScore);
    return dossiers;
  } catch {
    return [];
  }
}

// ============================================================================
// SSE / RETRY / ERROR HELPERS
// ============================================================================

function sendSse(res: Response, event: RefuteStreamEvent) {
  if (!res.writableEnded) {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  }
}

function sendSseComment(res: Response, comment: string) {
  if (!res.writableEnded) {
    res.write(`: ${comment}\n\n`);
  }
}

function getErrorMeta(err: unknown): {
  name: string;
  status?: number;
  message: string;
  retryAfterMs?: number;
} {
  if (!err || typeof err !== 'object') {
    return { name: 'Error', message: String(err) };
  }
  const e = err as {
    name?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
    headers?: unknown;
  };
  const name = typeof e.name === 'string' ? e.name : 'Error';
  const status =
    typeof e.status === 'number'
      ? e.status
      : typeof e.statusCode === 'number'
        ? e.statusCode
        : undefined;
  const message = typeof e.message === 'string' ? e.message : String(err);

  let retryAfterMs: number | undefined;
  if (e.headers && typeof e.headers === 'object') {
    const headersObj = e.headers as { get?: (k: string) => string | null; [k: string]: unknown };
    const rawHeader =
      typeof headersObj.get === 'function'
        ? headersObj.get('retry-after')
        : headersObj['retry-after'] ?? headersObj['Retry-After'];
    if (typeof rawHeader === 'string' && rawHeader.trim()) {
      const secs = Number(rawHeader.trim());
      if (Number.isFinite(secs) && secs > 0) {
        retryAfterMs = Math.min(secs * 1000, 4000);
      }
    }
  }
  return { name, status, message, retryAfterMs };
}

function isRetryableGeminiError(err: unknown): boolean {
  const { name, status, message } = getErrorMeta(err);
  const lower = `${name} ${message}`.toLowerCase();
  if (status === 429 || (status !== undefined && status >= 500 && status <= 504)) {
    return true;
  }
  return (
    lower.includes('ratelimiterror') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('temporarily unavailable')
  );
}

async function callWithRetry<T>(
  fn: () => Promise<T>,
  shouldAbort: () => boolean,
  maxRetries = 1
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      if (shouldAbort() || attempt > maxRetries || !isRetryableGeminiError(err)) {
        throw err;
      }
      const meta = getErrorMeta(err);
      const delayMs = meta.retryAfterMs ?? Math.min(1800 * attempt, 3500);
      await sleep(delayMs);
      if (shouldAbort()) throw err;
    }
  }
}

function safeJsonParse(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const candidates: string[] = [trimmed];
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) candidates.push(fenceMatch[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next
    }
  }
  return null;
}

/**
 * STRICT ZERO-HALLUCINATION CITATION GATE:
 * Only accepts citations whose exact URL exists in the live-fetched source map.
 * Automatically verifies the quote token overlap against the fetched official page text;
 * if the model alters or invents wording, replaces it with the exact verbatim text from the source!
 */
function buildStrictVerifiedCitation(
  raw: unknown,
  byUrl: Map<string, RetrievedSourceText>,
  allowedDomains: Set<'ar.lib.eshia.ir' | 'ablibrary.net' | 'shamela.ws'>
): Citation | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawUrl = sanitizeHttpUrl(typeof obj.url === 'string' ? obj.url : '');
  if (!rawUrl) return null;

  const retrieved = byUrl.get(rawUrl);
  if (!retrieved || !allowedDomains.has(retrieved.sourceDomain)) {
    // Reject any citation that was NOT genuinely fetched from the exclusively approved libraries
    return null;
  }

  const rawQuote = typeof obj.quote === 'string' ? obj.quote.trim() : '';
  const { quote } = verifyOrReplaceQuote(rawQuote, retrieved.text);

  const discipline =
    typeof obj.discipline === 'string' && obj.discipline.trim()
      ? obj.discipline.trim()
      : undefined;
  const analysis =
    typeof obj.analysis === 'string' && obj.analysis.trim()
      ? obj.analysis.trim()
      : undefined;

  return {
    bookAndTitle: retrieved.title, // Always use exact server-verified book title & author
    volumeAndPage: retrieved.volumeAndPage, // Always use exact server-verified volume/page
    url: retrieved.url,
    urlLabel: formatUrlLabel(retrieved.url, retrieved.sourceDomain),
    quote,
    discipline,
    analysis,
    verifiedLive: true,
    sourceDomain: retrieved.sourceDomain,
  };
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const { name, status, message } = getErrorMeta(err);
  const lower = `${name} ${message}`.toLowerCase();

  if (
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return {
      status: 403,
      message:
        'تعذّر التحقق من مفتاح Gemini API. يرجى التأكد من صحة المفتاح في لوحة الإعدادات (Settings > Secrets).',
    };
  }
  if (
    status === 429 ||
    lower.includes('ratelimiterror') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('429') ||
    lower.includes('quota')
  ) {
    return {
      status: 429,
      message:
        'تم تجاوز حد الطلبات المؤقت (Rate Limit) لمفتاح Gemini API حالياً. يرجى الانتظار قليلاً ثم إعادة المحاولة، أو استخدام مفتاح مفوترة بباقة أعلى عبر Settings > Secrets.',
    };
  }
  return {
    status: 502,
    message: 'حدث خطأ أثناء الاتصال بخدمة البحث والتحليل. يرجى إعادة المحاولة.',
  };
}

function fallbackPlan(question: string): BattlePlan {
  const cleaned = question
    .replace(/شبهة\s*[:：]?/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const shortPhrase = cleaned.split(' ').slice(0, 3).join(' ');
  return {
    title: shortPhrase || 'تفنيد وإلزام موثّق',
    targetSymbol: 'معتقدات أهل البيت عليهم السلام ورموز الإمامية',
    hiddenNarration: question,
    counterThesis: 'إلزام الخصم بما صح في أمهات كتبه من نفس جنس الإشكال أو أشد منه.',
    syllogismTrap:
      'تأسيس المقدمة الكبرى من أصح كتب الخصم، ثم المقدمة الصغرى التي تُدين رموزه حرفياً، لاستنتاج الإلزام القاطع.',
    shiaQueries: shortPhrase ? [shortPhrase] : [],
    sahihaynQueries: shortPhrase ? [shortPhrase] : [],
    sunanQueries: shortPhrase ? [shortPhrase] : [],
    tafsirHistoryQueries: shortPhrase ? [shortPhrase] : [],
    broadQueries: shortPhrase ? [shortPhrase] : [],
  };
}

const BATTLE_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    targetSymbol: {
      type: 'string',
      description: 'الرمز أو العقيدة الشيعية التي يهاجمها الخصم تحديداً (مثلاً: أمير المؤمنين علي بن أبي طالب عليه السلام)',
    },
    hiddenNarration: {
      type: 'string',
      description: 'الرواية أو الأصل المستتر الذي بنى عليه الخصم شبهته (مثلاً: رواية خطبة بنت أبي جهل من طريق المسور بن مخرمة)',
    },
    counterThesis: {
      type: 'string',
      description: 'أطروحة قلب الطاولة الصاعقة التي تُدين رموز الخصم نفسهم في أصح كتبه (مثل أبي بكر أو عمر أو معاوية أو الصحاح)',
    },
    syllogismTrap: {
      type: 'string',
      description: 'القياس المنطقي القاتل من الشكل الأول: المقدمة الكبرى + المقدمة الصغرى => النتيجة الإلزامية على رمز الخصم',
    },
    shiaQueries: {
      type: 'array',
      items: { type: 'string' },
      description: '٣ إلى ٤ عبارات بحث عربية دقيقة لمكتبتي ar.lib.eshia.ir و ablibrary.net حصراً تنفي الرواية جذرياً وتدافع عن الرمز المطعون فيه (مثل: خطبة بنت أبي جهل، تلخيص الشافي، المسور بن مخرمة)',
    },
    sahihaynQueries: {
      type: 'array',
      items: { type: 'string' },
      description: '٣ عبارات نصية حرفية قصيرة من نفس متون صحيح البخاري أو صحيح مسلم أو مسند أحمد لتأسيس المقدمة الكبرى والمقدمة الصغرى التي تُدين رمز الخصم نفسه',
    },
    sunanQueries: {
      type: 'array',
      items: { type: 'string' },
      description: 'عبارتان نصيتان حرفيتان من متون الترمذي أو أبي داود أو ابن ماجه أو مستدرك الحاكم',
    },
    tafsirHistoryQueries: {
      type: 'array',
      items: { type: 'string' },
      description: 'عبارة نصية حرفية من تفسير الطبري أو ابن كثير أو فتح الباري أو تاريخ الطبري',
    },
    broadQueries: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: [
    'title',
    'targetSymbol',
    'hiddenNarration',
    'counterThesis',
    'syllogismTrap',
    'shiaQueries',
    'sahihaynQueries',
    'sunanQueries',
    'tafsirHistoryQueries',
    'broadQueries',
  ],
} as const;

const VERIFIED_CITATION_SCHEMA = {
  type: 'object',
  properties: {
    url: { type: 'string', description: 'الرابط الرسمي الثابت المنسوخ حرفياً من القائمة المرفقة فقط' },
    discipline: { type: 'string' },
    quote: { type: 'string', description: 'اقتباس حرفي مطابق للنص المرفق حرفياً دون زيادة أو تبديل' },
    analysis: { type: 'string', description: 'تحليل الدلالة أو وجه الإلزام القاطع' },
  },
  required: ['url', 'discipline', 'quote', 'analysis'],
} as const;

const STAGE1_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    rationalTitle: { type: 'string' },
    rationalBody: { type: 'string' },
    quranicTitle: { type: 'string' },
    quranicBody: { type: 'string' },
    quranicVerses: { type: 'string' },
    shiaTitle: { type: 'string' },
    shiaIntro: { type: 'string' },
    shiaCitations: {
      type: 'array',
      items: VERIFIED_CITATION_SCHEMA,
    },
  },
  required: [
    'title',
    'rationalTitle',
    'rationalBody',
    'quranicTitle',
    'quranicBody',
    'quranicVerses',
    'shiaTitle',
    'shiaIntro',
    'shiaCitations',
  ],
} as const;

const STAGE2_SCHEMA = {
  type: 'object',
  properties: {
    intro: { type: 'string' },
    sunniCitations: {
      type: 'array',
      items: VERIFIED_CITATION_SCHEMA,
    },
    conclusion: { type: 'string' },
  },
  required: ['intro', 'sunniCitations', 'conclusion'],
} as const;

const app = express();
app.use(express.json({ limit: '1mb' }));

app.post('/api/refute', async (req: Request, res: Response) => {
  const rawQuestion = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!rawQuestion || rawQuestion.length < 2 || rawQuestion.length > 2500) {
    res.status(400).json({
      error: 'يرجى كتابة الشبهة بوضوح (بين حرفين و ٢٥٠٠ حرف).',
    });
    return;
  }

  const rawHistory = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
  const cleanHistory = rawHistory
    .filter(
      (item: unknown): item is { role: 'user' | 'assistant'; text: string } =>
        Boolean(item) &&
        typeof item === 'object' &&
        ((item as { role?: unknown }).role === 'user' ||
          (item as { role?: unknown }).role === 'assistant') &&
        typeof (item as { text?: unknown }).text === 'string'
    )
    .map((item: { role: 'user' | 'assistant'; text: string }) => ({
      role: item.role,
      text: item.text.slice(0, 600),
    }));

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const steps: PipelineStep[] = [
    { id: 'analyze', label: 'تخطيط المناظرة وتحديد عبارات البحث الحرفية', status: 'active' },
    { id: 'shia_sources', label: 'قراءة حية حصراً: ar.lib.eshia.ir و ablibrary.net', status: 'pending' },
    { id: 'sunni_sources', label: 'قراءة حية حصراً: المكتبة الشاملة (shamela.ws)', status: 'pending' },
    { id: 'verify', label: 'مطابقة النصوص الحرفية وصياغة الدفاع والإلزام', status: 'pending' },
  ];

  const pushProgress = () => {
    sendSse(res, { type: 'progress', steps: steps.map((s) => ({ ...s })) });
  };

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) clientClosed = true;
  });

  const keepaliveTimer = setInterval(() => {
    if (!clientClosed && !res.writableEnded) {
      sendSseComment(res, 'keepalive');
    }
  }, 4000);

  const ai = getGeminiClient();
  if (!ai) {
    clearInterval(keepaliveTimer);
    steps[0].status = 'error';
    pushProgress();
    sendSse(res, {
      type: 'error',
      message:
        'مفتاح Gemini API غير مُعد على الخادم. يرجى إضافته من لوحة Settings > Secrets ثم إعادة المحاولة.',
    });
    res.end();
    return;
  }

  try {
    pushProgress();

    const historyContext =
      cleanHistory.length > 0
        ? `\n\nسياق النقاش السابق:\n${cleanHistory
            .map((h: { role: 'user' | 'assistant'; text: string }) =>
              `${h.role === 'user' ? 'طارح الشبهة' : 'مفند الشبهات'}: ${h.text}`
            )
            .join('\n')}`
        : '';

    // Step 1: Plan exact verbatim search phrases AND Master Debater battle geometry
    let plan: BattlePlan = fallbackPlan(rawQuestion);
    try {
      const planRes = await callWithRetry(
        () =>
          ai.interactions.create({
            model: PRIMARY_MODEL,
            system_instruction: `أنت أعظم مناظر ومهندس جدل عقائدي شيعي إمامي (على منهج الشيخ المفيد والسيد المرتضى والشيخ الطوسي والسيد شرف الدين والعلامة الأميني).
مهمتك: تشريح الشبهة بدقة جراحية قبل البحث، وكشف **الرمز الشيعي الذي يطعن فيه الخصم**، و**الرواية المستترة خلف سؤاله**، وتصميم **فخ القياس المنطقي القاتل (الشكل الأول)** الذي يُسقط رموز الخصم نفسه بأصح كتبه!

قواعد حاسمة:
1) shiaQueries (للبحث في ar.lib.eshia.ir و ablibrary.net حصراً): ٣ إلى ٤ عبارات تفضح أصل الرواية المزعومة وتُثبت براءة رموز أهل البيت (عليهم السلام).
   - مثال "علي يغضب فاطمة": ["خطبة بنت أبي جهل", "المسور بن مخرمة بنت أبي جهل", "أغضب فاطمة أبو بكر", "تلخيص الشافي فاطمة"]
   - مثال "تحريف القرآن": ["صيانة القرآن من التحريف", "الاعتقادات الصدوق القرآن", "القرآن لم ينقص منه آية"]
   - مثال "عدالة الصحابة": ["عدالة الصحابة", "المنافقين من الصحابة"]
   - مثال "التقية": ["التقية من دين الله", "إلا أن تتقوا منهم تقاة"]
2) sahihaynQueries (بحث حرفي في صحيح البخاري ومسلم ومسند أحمد): **ممنوع كتابة عناوين عامة!** يجب كتابة ٣ عبارات نصية حرفية تقتنص **المقدمة الكبرى + المقدمة الصغرى** اللتين تدينان رمز الخصم نفسه!
   - مثال "علي يغضب فاطمة": ["فاطمة بضعة مني فمن أغضبها أغضبني", "فهجرت أبا بكر فلم تزل مهاجرته حتى توفيت", "فاطمة سألت أبا بكر ميراثها"]
   - مثال "تحريف القرآن": ["كانت سورة الأحزاب تعدل سورة البقرة", "آية الرجم ورضاعة الكبير", "فجاءت داجن فأكلتها"]
   - مثال "عدالة الصحابة": ["لا تدري ما أحدثوا بعدك", "فأقول أصحابي أصحابي", "يدهمهم إلى النار"]
3) sunanQueries (الترمذي، أبو داود، ابن ماجه، المستدرك): عبارتان حرفيتان من نفس الباب (مثلاً لغضب فاطمة: ["إن الله يغضب لغضب فاطمة ويرضى لرضاها", "فاطمة بضعة مني يريبني ما أرابها"]).
4) tafsirHistoryQueries (تفسير الطبري، ابن كثير، فتح الباري، تاريخ الطبري): عبارة حرفية من نفس الباب.
5) broadQueries (عبارة حرفية إضافية للمكتبة الشاملة).`,
            input: `الشبهة المطروحة: "${rawQuestion}"${historyContext}\n\nأخرج خطة المناظرة الحرفية وهندسة الإلزام.`,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: BATTLE_PLAN_SCHEMA,
            },
            store: false,
          }),
        () => clientClosed,
        1
      );
      const parsedPlan = safeJsonParse(planRes.output_text || '');
      if (parsedPlan) {
        const cleanArr = (val: unknown) =>
          Array.isArray(val)
            ? val.map((x) => String(x).trim()).filter((x) => x.length >= 2)
            : [];
        plan = {
          title:
            typeof parsedPlan.title === 'string' && parsedPlan.title.trim()
              ? parsedPlan.title.trim()
              : plan.title,
          targetSymbol:
            typeof parsedPlan.targetSymbol === 'string' && parsedPlan.targetSymbol.trim()
              ? parsedPlan.targetSymbol.trim()
              : plan.targetSymbol,
          hiddenNarration:
            typeof parsedPlan.hiddenNarration === 'string' && parsedPlan.hiddenNarration.trim()
              ? parsedPlan.hiddenNarration.trim()
              : plan.hiddenNarration,
          counterThesis:
            typeof parsedPlan.counterThesis === 'string' && parsedPlan.counterThesis.trim()
              ? parsedPlan.counterThesis.trim()
              : plan.counterThesis,
          syllogismTrap:
            typeof parsedPlan.syllogismTrap === 'string' && parsedPlan.syllogismTrap.trim()
              ? parsedPlan.syllogismTrap.trim()
              : plan.syllogismTrap,
          shiaQueries:
            cleanArr(parsedPlan.shiaQueries).length > 0
              ? cleanArr(parsedPlan.shiaQueries)
              : plan.shiaQueries,
          sahihaynQueries:
            cleanArr(parsedPlan.sahihaynQueries).length > 0
              ? cleanArr(parsedPlan.sahihaynQueries)
              : plan.sahihaynQueries,
          sunanQueries: cleanArr(parsedPlan.sunanQueries),
          tafsirHistoryQueries: cleanArr(parsedPlan.tafsirHistoryQueries),
          broadQueries: cleanArr(parsedPlan.broadQueries),
        };
      }
    } catch {
      // fallback plan already initialized
    }

    if (clientClosed) return;
    steps[0].status = 'done';
    steps[1].status = 'active';
    pushProgress();

    // Step 2: LIVE Shia source retrieval EXCLUSIVELY from ar.lib.eshia.ir + ablibrary.net
    const shiaDeep = await runLiveShiaRetrieval(
      plan.shiaQueries,
      ({ round, totalRounds, snippets, books }) => {
        steps[1].detail = `الجولة ${round}/${totalRounds} · ${snippets} صفحة · ${books} كتاباً`;
        pushProgress();
      },
      () => clientClosed
    );
    if (clientClosed) return;

    steps[1].status = 'done';
    steps[1].detail = `${shiaDeep.eshiaRaw} الفقاهة + ${shiaDeep.ablibraryRaw} أهل البيت (${shiaDeep.uniqueBooks} كتاباً)`;
    steps[2].status = 'active';
    pushProgress();

    // Step 3: LIVE Canonical Sunni source retrieval EXCLUSIVELY from shamela.ws (via mcp.shamela.ws)
    const shamelaDeep = await runCanonicalShamelaRetrieval(
      plan,
      ({ round, totalRounds, snippets, books }) => {
        steps[2].detail = `الجولة ${round}/${totalRounds} · ${snippets} متناً · ${books} كتاباً`;
        pushProgress();
      },
      () => clientClosed
    );
    if (clientClosed) return;

    steps[2].status = 'done';
    steps[2].detail = `${shamelaDeep.totalRaw} متناً من ${shamelaDeep.uniqueBooks} كتاباً`;
    steps[3].status = 'active';
    pushProgress();

    // Step 4: CLOSE-READING & BETWEEN-THE-LINES EXTRACTION across ALL full fetched pages!
    steps[3].status = 'active';
    steps[3].detail = 'فحص السياق الكامل واستنباط ما بين السطور...';
    pushProgress();

    const [shiaDossiers, sunniDossiers] = await Promise.all([
      closeReadSources(
        ai,
        rawQuestion,
        plan,
        'shia',
        shiaDeep.selected,
        shiaDeep.byUrl,
        () => clientClosed
      ),
      closeReadSources(
        ai,
        rawQuestion,
        plan,
        'sunni',
        shamelaDeep.selected,
        shamelaDeep.byUrl,
        () => clientClosed
      ),
    ]);
    if (clientClosed) return;

    const shiaContext =
      shiaDossiers.length > 0
        ? shiaDossiers
            .map(
              (d, i) =>
                `[شاهد شيعي مفحوص #${i + 1} — التقييم ${d.relevanceScore}/10 — صفة النص: ${d.speakerRole} — ${d.source.sourceDomain}]\nالكتاب: ${d.source.title}${d.source.volumeAndPage ? ` (${d.source.volumeAndPage})` : ''}\nالرابط الثابت: ${d.source.url}\nالاقتباس الحرفي المستنبط:\n${d.exactQuote}\nاستنباط ما بين السطور (نتيجة الفحص الدقيق):\n${d.betweenTheLines}`
            )
            .join('\n\n')
        : shiaDeep.selected.length > 0
          ? shiaDeep.selected
              .slice(0, 8)
              .map(
                (s, i) =>
                  `[صفحة شيعية كاملة #${i + 1} — ${s.sourceDomain}] الكتاب: ${s.title}${s.volumeAndPage ? ` (${s.volumeAndPage})` : ''}\nالرابط الثابت: ${s.url}\nالنص:\n${s.text.slice(0, 1400)}`
              )
              .join('\n\n')
          : 'لم تُسترجع صفحات عربية مطابقة من ar.lib.eshia.ir أو ablibrary.net لهذه العبارات.';

    const shamelaContext =
      sunniDossiers.length > 0
        ? sunniDossiers
            .map(
              (d, i) =>
                `[متن سني مفحوص #${i + 1} — التقييم ${d.relevanceScore}/10 — ${d.source.isCanonical ? 'مصدر رئيسي' : 'مساند'}]\n${d.source.title}\nالرابط الثابت: ${d.source.url}\nالاقتباس الحرفي المستنبط:\n${d.exactQuote}\nاستنباط ما بين السطور (وجه الإلزام المكتشف):\n${d.betweenTheLines}`
            )
            .join('\n\n')
        : shamelaDeep.selected.length > 0
          ? shamelaDeep.selected
              .slice(0, 8)
              .map(
                (s, i) =>
                  `[متن سني كامل #${i + 1}${s.isCanonical ? ' — مصدر رئيسي' : ''}] ${s.title}\nالرابط الثابت: ${s.url}\nالنص:\n${s.text.slice(0, 1400)}`
              )
              .join('\n\n')
          : 'لم تُسترجع متون مطابقة من shamela.ws.';

    steps[3].detail = `تم فحص ${shiaDossiers.length} شاهداً شيعياً و${sunniDossiers.length} متناً سنياً بعمق — جاري الصياغة`;
    pushProgress();

    // Step 5A: Stage 1 — UNCOMPROMISING, DEEP Imami Defense (العقل + القرآن + النقل + التاريخ)!
    const stage1Res = await callWithRetry(
      () =>
        ai.interactions.create({
          model: PRIMARY_MODEL,
          system_instruction: `أنت أشرس وأحكم متكلم ومناظر ومؤرخ شيعي إمامي، تدافع بشرف وقوة وهيبة علمية مطلقة عن مذهب أهل البيت عليهم السلام، وشعارك الصارم:
1. "الدفاع الشرس بلا أي تنازل أو تبرير مُنهزم!"
2. "استنبط بدقة من نتائج القراءة الفاحصة وما بين السطور — لا نقل من الذاكرة أبداً!"

قواعد عقائدية ومنهجية صارمة لا يُسمح بكسرها أبداً:
- **ممنوع منعاً باتاً وقاطعاً التسليم بصحة الرواية الطاعنة أو التبرير لها!** (مثلاً في شبهة "علي يغضب فاطمة": ممنوع منعاً قاطعاً القول إن علياً خطب بنت أبي جهل فعلاً بدافع الغيرة أو طلب حق مباح! بل الواجب أن **تُسقط أصل الدعوى والرواية** جذرياً: لم يثبت في كتب الإمامية أن علياً أغضب فاطمة أو خطب بنت أبي جهل قط!).
- دافع عن **الرمز الشيعي المستهدف (${plan.targetSymbol})** دفاع الأسد عبر أربعة أركان متكاملة: **(أ) العقل والمنطق**، **(ب) التاريخ ونقد الإسناد والراوي**، **(ج) القرآن المحكم**، **(د) النقل الحرفي من المحققين الإمامية**.
- انتبه بدقة لـ "صفة النص" و"استنباط ما بين السطور" في الملفات المرفقة: إذا كان الملف "opponent_quote_refuted" لا تنسب كلام الخصم أبداً للمؤلف أو للشيعة، بل استخدمه لفضح كلام الخصم فقط!
- المصادر الحصرية المسموحة في هذه المرحلة هي **ar.lib.eshia.ir** و **ablibrary.net** فقط!
- انسخ الرابط (url) والاقتباس (quote) حرفياً من القائمة المرفقة، وضمّن في analysis (وجه الدلالة) استنباط ما بين السطور والبعد التاريخي أو السندي الذي يجهله القارئ السطحي.
- اكتب بلغة عربية فصيحة رصينة خالية تماماً من الأخطاء الإملائية أو التكرار اللفظي.

البنية المطلوبة:
1. rationalTitle: "١. التحرير العقلي والتاريخي وإسقاط أصل الدعوى: ..."
   rationalBody: مرافعة كلامية وتاريخية عميقة في ٤ فقرات مفصولة بسطر جديد: (أ) تحديد الطعن الموجه للرمز المستهدف ونقضه من جذره بلا تنازل، (ب) التفكيك التاريخي والسندي والمتني الدقيق للرواية المستترة خلف الشبهة، (ج) فضح التناقض العقلي والمنهجي في إلزام الشيعة بمرويات خصومهم، (د) تمهيد قاطع بأن القاعدة التي طرحها الخصم سترتدّ فوراً على رموزه.
2. quranicTitle: "٢. البرهان القرآني القاطع: ..."
   quranicBody: تحليل قرآني محكم ينزه أهل البيت عليهم السلام أو يبطل الشبهة بنص التنزيل.
   quranicVerses: الآيات القرآنية مضبوطة حرفياً مع اسم السورة ورقم الآية.
3. shiaTitle: "٣. الشواهد الحرفية المفحوصة من ar.lib.eshia.ir و ablibrary.net"
   shiaIntro: مقدمة تبيّن حصيلة القراءة الفاحصة من كتب المحققين وتفنيد الدعاوى المبترَة.
   shiaCitations: اختر أقوى الشواهد المفحوصة ذات الصلة المباشرة من القائمة المرفقة فقط (يفضل ٣ إلى ٧ شواهد من علماء إمامية، صفر اختلاق!).`,
          input: `الشبهة التي ألقاها الخصم:
${rawQuestion}

الرمز الشيعي المستهدف بالطعن: ${plan.targetSymbol}
الرواية المستترة خلف الشبهة: ${plan.hiddenNarration}${historyContext}

=== ملفات الشواهد الشيعية بعد القراءة الكاملة واستنباط ما بين السطور (ar.lib.eshia.ir و ablibrary.net) ===
${shiaContext}

أخرج JSON مطابقاً للمخطط المطلوب بأسلوب متكلم ومؤرخ إمامي حاسم ونصوص حرفية مطابقة تماماً.`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: STAGE1_SCHEMA,
          },
          store: false,
        }),
      () => clientClosed,
      1
    );

    if (clientClosed) return;
    const parsedStage1 = safeJsonParse(stage1Res.output_text || '');
    if (!parsedStage1) throw new Error('Failed to parse Stage 1 response');

    // Step 5B: Stage 2 — DEVASTATING FIRST-FIGURE SYLLOGISM built on close-read full Sunni pages!
    const stage2Res = await callWithRetry(
      () =>
        ai.interactions.create({
          model: PRIMARY_MODEL,
          system_instruction: `أنت أشرس مناظر ومهندس إلزام شيعي إمامي، الآن في **مرحلة الهجوم المضاد الصاعق وقلب الطاولة بالكامل على رموز الخصم نفسه!**
وشعارك الصارم: "استنبط من القراءة الكاملة وما بين السطور داخل shamela.ws حصراً، وألزم الخصم بالقياس المنطقي القاتل!".

أخطر خطأ يجب أن تتجنبه تماماً:
- **إياك أن تخلط بين من هاجمه الخصم ومن يجب أن تُهاجمه أنت!** إذا قال الخصم "علي يغضب فاطمة"، فالخصم لا يطعن في فاطمة بل **يطعن في أمير المؤمنين علي عليه السلام**! فلا تقل أبداً "لقد رميت فاطمة بالتأثيم"، بل اضرب الخصم في مقتل: **أثبت من أصح كتبه أن أبا بكر (لا علياً!) هو الذي أغضب فاطمة وهجرته حتى ماتت وهي غاضبة عليه!**

هندسة الإلزام القاطع:
1. **intro (افتتاحية الإطباق على الخصم):** واجه الخصم بقوة وهيبة، واعرض له **القياس المنطقي من الشكل الأول** بأركانه الثلاثة:
   - المقدمة الكبرى (القاعدة النبوية الثابتة حرفياً في صحاحهم)
   - المقدمة الصغرى (الواقعة الثابتة حرفياً في صحاحهم بحق رمز الخصم نفسه!)
   - النتيجة الإلزامية القاطعة (التي لا يجد الخصم منها مخرجاً!)
2. **sunniCitations:** اختر فقط المتون المفحوصة الحاسمة من القائمة المرفقة (المصدر الحصري **shamela.ws** فقط!):
   - انسخ الرابط (url) والاقتباس (quote) **حرفياً** دون أي اختلاق أو تبديل.
   - في analysis (وجه الإلزام) نفّذ ٣ ضربات منظمة تستثمر **استنباط ما بين السطور** المكتشف في الفحص الكامل:
     *(أ) مكانة الكتاب وحجيته القاطعة عند أهل السنة.*
     *(ب) استنطاق ألفاظ النص الحرفية وما بين سطوره وبيان ما يُثبته بحق **رموز الخصم نفسه** أو عين الشبهة.*
     *(ج) الثنائية القاتلة الموجهة مباشرة ضد الخصم: إما أن يُدين رمزه بنفس الميزان الذي هاجم به ${plan.targetSymbol}، أو يُسقط أصح كتبه!*
   - **لا تشر أبداً إلى أرقام الملفات الداخلية (مثل "المتن رقم 7" أو "التقييم 9/10")**، بل اذكر اسم الكتاب والجزء والصفحة ورقم الحديث فقط. وعند الإشارة لرواية يذكرها الخصم للمقارنة، صُغها بصيغة الإلزام الفرضي الواضح (*«حتى لو تنزلنا جدلاً بمقتضى روايتكم التي ننكر أصلها...»*).
3. **conclusion:** محاكمة ختامية مزلزلة في فقرتين تُصوغ النتيجة النهائية للقياس المنطقي وتحبس الخصم في المأزق المنهجي التام (بلا البدء بعبارة "النتيجة الإلزامية:"، وبلغة عربية بليغة خالية من أي أخطاء إملائية أو تكرار).`,
          input: `الشبهة التي رماها الخصم:
${rawQuestion}

الرمز الشيعي الذي حاول الخصم الطعن فيه: ${plan.targetSymbol}
الرواية المستترة: ${plan.hiddenNarration}
أطروحة قلب الطاولة على رموز الخصم: ${plan.counterThesis}
القياس المنطقي القاتل (الشكل الأول): ${plan.syllogismTrap}${historyContext}

=== ملفات المتون السنية بعد القراءة الكاملة للصحاح والصفحات المجاورة واستنباط ما بين السطور (shamela.ws) ===
${shamelaContext}

اختر جميع المتون الحاسمة ذات الصلة المباشرة فقط (حتى ١٠ متون، ولا تُدرج أي متن جانبي)، وأخرج JSON مطابقاً للمخطط بأسلوب مناظراتي قاطع.`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: STAGE2_SCHEMA,
          },
          store: false,
        }),
      () => clientClosed,
      1
    );

    if (clientClosed) return;
    const parsedStage2 = safeJsonParse(stage2Res.output_text || '');
    if (!parsedStage2) throw new Error('Failed to parse Stage 2 response');

    // PROGRAMMATIC ANTI-HALLUCINATION GATE: ONLY keep citations from the exclusively approved libraries!
    const ALLOWED_SHIA_DOMAINS = new Set<'ar.lib.eshia.ir' | 'ablibrary.net'>([
      'ar.lib.eshia.ir',
      'ablibrary.net',
    ]);
    const ALLOWED_SUNNI_DOMAINS = new Set<'shamela.ws'>(['shamela.ws']);

    const shiaCitationsRaw = (Array.isArray(parsedStage1.shiaCitations) ? parsedStage1.shiaCitations : [])
      .map((item) => buildStrictVerifiedCitation(item, shiaDeep.byUrl, ALLOWED_SHIA_DOMAINS))
      .filter((c): c is Citation => c !== null);

    // Deduplicate by URL
    const shiaSeen = new Set<string>();
    const shiaCitations = shiaCitationsRaw.filter((c) => {
      if (shiaSeen.has(c.url)) return false;
      shiaSeen.add(c.url);
      return true;
    });

    const sunniCitationsRaw = (Array.isArray(parsedStage2.sunniCitations) ? parsedStage2.sunniCitations : [])
      .map((item) => buildStrictVerifiedCitation(item, shamelaDeep.byUrl, ALLOWED_SUNNI_DOMAINS))
      .filter((c): c is Citation => c !== null);

    const sunniSeen = new Set<string>();
    const sunniCitations = sunniCitationsRaw.filter((c) => {
      if (sunniSeen.has(c.url)) return false;
      sunniSeen.add(c.url);
      return true;
    });

    steps[3].status = 'done';
    steps[3].detail = `${shiaCitations.length} شيعي · ${sunniCitations.length} سني (مصادر حصرية موثقة)`;
    pushProgress();

    const combinedArchive: GroundedSource[] = [
      ...shiaDeep.allSources.slice(0, 20),
      ...shamelaDeep.allSources.slice(0, 24),
    ];

    const payload: RefutationPayload = {
      title:
        typeof parsedStage1.title === 'string' && parsedStage1.title.trim()
          ? parsedStage1.title.trim()
          : plan.title,
      pipelineNote: `حصري وموثّق حرفياً: ${shiaCitations.length} شيعي (ar.lib.eshia.ir / ablibrary.net) · ${sunniCitations.length} سني (shamela.ws)`,
      pipelineSteps: steps.map((s) => ({ ...s })),
      stats: {
        shiaCitationsCount: shiaCitations.length,
        sunniCitationsCount: sunniCitations.length,
        eshiaSnippetsCount: shiaDeep.eshiaRaw,
        ablibrarySnippetsCount: shiaDeep.ablibraryRaw,
        uniqueShiaBooksCount: shiaDeep.uniqueBooks,
        mcpSnippetsCount: shamelaDeep.totalRaw,
        uniqueSunniBooksCount: shamelaDeep.uniqueBooks,
        queriesExecuted: shiaDeep.queriesRun + shamelaDeep.queriesRun,
      },
      stage1: {
        rationalTitle:
          typeof parsedStage1.rationalTitle === 'string' && parsedStage1.rationalTitle.trim()
            ? parsedStage1.rationalTitle.trim()
            : '١. التحرير المنطقي وكشف المغالطة القاتلة في الشبهة',
        rationalBody:
          typeof parsedStage1.rationalBody === 'string' ? parsedStage1.rationalBody.trim() : '',
        quranicTitle:
          typeof parsedStage1.quranicTitle === 'string' && parsedStage1.quranicTitle.trim()
            ? parsedStage1.quranicTitle.trim()
            : '٢. السيف القرآني القاطع',
        quranicBody:
          typeof parsedStage1.quranicBody === 'string' ? parsedStage1.quranicBody.trim() : '',
        quranicVerses:
          typeof parsedStage1.quranicVerses === 'string' && parsedStage1.quranicVerses.trim()
            ? parsedStage1.quranicVerses.trim()
            : undefined,
        shiaTitle:
          typeof parsedStage1.shiaTitle === 'string' && parsedStage1.shiaTitle.trim()
            ? parsedStage1.shiaTitle.trim()
            : '٣. الشواهد الحرفية الحصرية من ar.lib.eshia.ir و ablibrary.net',
        shiaIntro: typeof parsedStage1.shiaIntro === 'string' ? parsedStage1.shiaIntro.trim() : '',
        shiaCitations,
      },
      stage2: {
        intro: typeof parsedStage2.intro === 'string' ? parsedStage2.intro.trim() : '',
        sunniCitations,
        conclusion: typeof parsedStage2.conclusion === 'string' ? parsedStage2.conclusion.trim() : '',
      },
      groundedSources: combinedArchive,
    };

    sendSse(res, { type: 'result', data: payload });
    res.end();
  } catch (err) {
    const meta = getErrorMeta(err);
    console.error(`[api/refute] ${meta.name}${meta.status ? ` (${meta.status})` : ''}: ${meta.message}`);
    if (!clientClosed && !res.writableEnded) {
      const activeIdx = steps.findIndex((s) => s.status === 'active');
      if (activeIdx >= 0) steps[activeIdx].status = 'error';
      pushProgress();
      const formatted = formatGeminiError(err);
      sendSse(res, { type: 'error', message: formatted.message });
      res.end();
    }
  } finally {
    clearInterval(keepaliveTimer);
  }
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default app;
