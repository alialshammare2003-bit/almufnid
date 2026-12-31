import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import type { Citation, DebateMessage, RefutationPayload } from '../types';
import { safeExternalHref } from '../utils/formatters';
import { PipelineTrace } from './PipelineTrace';

interface CitationCardProps {
  citation: Citation;
  tone: 'shia' | 'sunni';
}

function CitationCard({ citation, tone }: CitationCardProps) {
  const accentText = tone === 'sunni' ? 'text-light-secondary' : 'text-light-primary';
  const href = safeExternalHref(citation.url);

  const metaParts: string[] = [];
  if (citation.discipline) metaParts.push(citation.discipline);
  if (citation.volumeAndPage) metaParts.push(citation.volumeAndPage);
  if (citation.verifiedLive) {
    const labelDomain =
      tone === 'sunni'
        ? 'shamela.ws'
        : citation.sourceDomain === 'ablibrary.net'
          ? 'ablibrary.net'
          : 'ar.lib.eshia.ir';
    metaParts.push(`نص حرفي موثّق مباشرة من ${labelDomain}`);
  }

  return (
    <div className="rounded border border-light-outline-variant bg-light-surface-container-low p-gutter-md flex flex-col gap-gutter-xs">
      <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
        <div className="flex flex-col gap-0.5 min-w-0">
          <span className={`font-label text-label-lg font-semibold ${accentText}`}>
            {citation.bookAndTitle}
          </span>
          {metaParts.length > 0 && (
            <span className="font-label text-label-sm text-light-on-surface-variant">
              {metaParts.join(' · ')}
            </span>
          )}
        </div>
        {href !== '#' && (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            dir="ltr"
            className={`inline-flex items-center gap-1 font-mono text-mono-sm underline whitespace-nowrap shrink-0 transition-opacity duration-150 hover:opacity-80 ${accentText}`}
          >
            <span>{citation.urlLabel}</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </a>
        )}
      </div>

      <p className="font-body text-body-md text-light-on-surface text-pretty whitespace-pre-line">
        {citation.quote}
      </p>

      {citation.analysis && (
        <p className="font-body text-body-md text-light-on-surface-variant pt-1 border-t border-light-outline-variant/60 text-pretty whitespace-pre-line">
          <strong className="font-headline text-label-lg font-semibold text-light-on-surface">
            {tone === 'sunni' ? 'وجه الإلزام: ' : 'وجه الدلالة: '}
          </strong>
          {citation.analysis}
        </p>
      )}
    </div>
  );
}

interface RefutationCardProps {
  message: DebateMessage;
  pairedQuestion?: string;
  onCopyFull: (question: string | undefined, data: RefutationPayload) => void;
  onCopySunni: (data: RefutationPayload) => void;
  onRetry?: (question: string) => void;
}

export function RefutationCard({
  message,
  pairedQuestion,
  onCopyFull,
  onCopySunni,
  onRetry,
}: RefutationCardProps) {
  const [shiaFilter, setShiaFilter] = useState<string>('all');
  const [sunniFilter, setSunniFilter] = useState<string>('all');

  const data = message.data;

  const shiaDisciplines = useMemo(() => {
    const list = new Set<string>();
    for (const c of data?.stage1.shiaCitations ?? []) {
      if (c.discipline) list.add(c.discipline);
    }
    return Array.from(list);
  }, [data?.stage1.shiaCitations]);

  const sunniDisciplines = useMemo(() => {
    const list = new Set<string>();
    for (const c of data?.stage2.sunniCitations ?? []) {
      if (c.discipline) list.add(c.discipline);
    }
    return Array.from(list);
  }, [data?.stage2.sunniCitations]);

  const hasLiveSunni = useMemo(
    () => (data?.stage2.sunniCitations ?? []).some((c) => c.verifiedLive),
    [data?.stage2.sunniCitations]
  );

  const filteredShia = useMemo(() => {
    const list = data?.stage1.shiaCitations ?? [];
    if (shiaFilter === 'all') return list;
    return list.filter((c) => c.discipline === shiaFilter);
  }, [data?.stage1.shiaCitations, shiaFilter]);

  const filteredSunni = useMemo(() => {
    const list = data?.stage2.sunniCitations ?? [];
    if (sunniFilter === 'all') return list;
    if (sunniFilter === 'live_mcp') return list.filter((c) => c.verifiedLive);
    return list.filter((c) => c.discipline === sunniFilter);
  }, [data?.stage2.sunniCitations, sunniFilter]);

  if (message.isLoading) {
    const steps = message.pipelineSteps ?? [];
    return (
      <article className="flex flex-col gap-gutter-md">
        <div className="flex items-center gap-gutter-sm">
          <span className="w-7 h-7 rounded bg-light-primary text-light-on-primary inline-flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="font-headline text-title-md font-semibold text-light-primary">
            مفند الشبهات
          </span>
          <span className="font-label text-label-sm text-light-on-surface-variant">
            جاري البحث الموسّع في عشرات المصادر...
          </span>
        </div>

        {steps.length > 0 && <PipelineTrace steps={steps} note="بحث متعدد المراحل" />}

        <section className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-sm">
          <h3 className="font-headline text-title-md font-semibold text-light-primary">
            تسلسل البحث والتقصي الموسّع عبر المصادر المعتمدة
          </h3>
          <ol className="flex flex-col gap-gutter-xs font-body text-body-md text-light-on-surface">
            {steps.map((step, i) => (
              <li
                key={step.id}
                className={`flex flex-wrap items-center gap-2 ${
                  step.status === 'pending' ? 'text-light-on-surface-variant' : 'text-light-on-surface'
                }`}
              >
                <span className="font-label text-label-sm font-semibold tabular-nums">
                  {i + 1}.
                </span>
                <span>{step.label}</span>
                {step.detail && (
                  <span className="font-label text-label-sm text-light-primary tabular-nums">
                    — {step.detail}
                  </span>
                )}
                {step.status === 'done' && (
                  <CheckCircle2 className="w-4 h-4 text-light-primary shrink-0" aria-hidden="true" />
                )}
              </li>
            ))}
          </ol>
        </section>
      </article>
    );
  }

  if (message.error) {
    return (
      <article className="flex flex-col gap-gutter-md">
        <div className="flex items-center gap-gutter-sm">
          <span className="w-7 h-7 rounded bg-light-error-container text-light-on-error-container inline-flex items-center justify-center shrink-0">
            <AlertCircle className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="font-headline text-title-md font-semibold text-light-on-surface">
            مفند الشبهات
          </span>
          <span className="font-label text-label-sm text-light-error">تعذّر إكمال التفنيد</span>
        </div>

        {message.pipelineSteps && message.pipelineSteps.length > 0 && (
          <PipelineTrace steps={message.pipelineSteps} />
        )}

        <section className="rounded-md border border-light-error/50 bg-light-error-container p-gutter-lg flex flex-col gap-gutter-md">
          <p className="font-body text-body-md font-medium text-light-on-error-container text-pretty">
            {message.error}
          </p>
          {pairedQuestion && onRetry && (
            <div>
              <button
                type="button"
                onClick={() => onRetry(pairedQuestion)}
                className="inline-flex items-center gap-1.5 px-gutter-md py-gutter-xs rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-label text-label-sm transition-colors duration-150 hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          )}
        </section>
      </article>
    );
  }

  if (!data) return null;

  return (
    <article className="flex flex-col gap-gutter-md">
      {/* Assistant Header */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <span className="w-7 h-7 rounded bg-light-primary text-light-on-primary inline-flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="font-headline text-title-md font-semibold text-light-primary">
            مفند الشبهات
          </span>
          <span className="font-label text-label-sm text-light-on-surface-variant">
            {message.isSample ? 'رد منهجي موثق' : data.pipelineNote}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onCopyFull(pairedQuestion, data)}
          className="inline-flex items-center gap-1.5 px-gutter-sm py-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-label text-label-sm whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary cursor-pointer"
        >
          <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>نسخ البحث كاملاً</span>
        </button>
      </div>

      {/* Verification Pipeline Trace */}
      <PipelineTrace steps={data.pipelineSteps} note="توثيق منهجي موسّع" />

      {/* Clean unboxed quantitative research summary */}
      {data.stats && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 font-label text-label-sm text-light-on-surface-variant tabular-nums">
          <span>{data.stats.shiaCitationsCount} شاهداً شيعياً موثّقاً</span>
          <span aria-hidden="true">·</span>
          <span>{data.stats.sunniCitationsCount} شاهداً سنياً موثّقاً</span>
          {data.stats.eshiaSnippetsCount !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <span>{data.stats.eshiaSnippetsCount} صفحة من ar.lib.eshia.ir</span>
            </>
          )}
          {data.stats.ablibrarySnippetsCount !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <span>{data.stats.ablibrarySnippetsCount} صفحة من ablibrary.net</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>{data.stats.mcpSnippetsCount} متناً من shamela.ws</span>
          <span aria-hidden="true">·</span>
          <span>{data.stats.uniqueSunniBooksCount} كتاباً سنياً</span>
        </div>
      )}

      {/* STAGE 1: Rational, Quranic, and Exhaustive Shia Primary Refutation */}
      <section className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <header className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant pb-gutter-sm">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <span className="px-gutter-sm py-1 rounded bg-light-primary/10 text-light-primary font-label text-label-sm whitespace-nowrap">
              المرحلة الأولى
            </span>
            <h3 className="font-headline text-headline-md font-bold text-light-primary">
              التفنيد العقلي والنقلي الموسّع (القرآن ومصادر الشيعة)
            </h3>
          </div>
          <span dir="ltr" className="font-label text-label-sm text-light-on-surface-variant tabular-nums">
            {data.stage1.shiaCitations.length} مصدراً · ar.lib.eshia.ir • ablibrary.net
          </span>
        </header>

        <div className="flex flex-col gap-gutter-sm">
          {/* Step 1: Rational Proof */}
          <details
            open
            className="group rounded-md border border-light-outline-variant bg-light-surface-container-low overflow-hidden"
          >
            <summary className="flex items-center justify-between gap-gutter-md px-gutter-md py-gutter-sm cursor-pointer list-none transition-colors duration-150 hover:bg-light-surface-container">
              <span className="font-headline text-title-md font-semibold text-light-on-surface">
                {data.stage1.rationalTitle}
              </span>
              <ChevronDown
                className="w-5 h-5 text-light-on-surface-variant shrink-0 transition-transform duration-150 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="px-gutter-md pb-gutter-md pt-gutter-sm border-t border-light-outline-variant bg-light-surface-container-lowest">
              <p className="font-body text-body-md text-light-on-surface text-pretty whitespace-pre-line">
                {data.stage1.rationalBody}
              </p>
            </div>
          </details>

          {/* Step 2: Quranic Proof */}
          <details
            open
            className="group rounded-md border border-light-outline-variant bg-light-surface-container-low overflow-hidden"
          >
            <summary className="flex items-center justify-between gap-gutter-md px-gutter-md py-gutter-sm cursor-pointer list-none transition-colors duration-150 hover:bg-light-surface-container">
              <span className="font-headline text-title-md font-semibold text-light-on-surface">
                {data.stage1.quranicTitle}
              </span>
              <ChevronDown
                className="w-5 h-5 text-light-on-surface-variant shrink-0 transition-transform duration-150 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="px-gutter-md pb-gutter-md pt-gutter-sm border-t border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-gutter-sm">
              <p className="font-body text-body-md text-light-on-surface text-pretty whitespace-pre-line">
                {data.stage1.quranicBody}
              </p>
              {data.stage1.quranicVerses && (
                <p className="font-body text-body-md font-semibold text-light-on-surface text-pretty whitespace-pre-line pt-gutter-xs border-t border-light-outline-variant/60">
                  {data.stage1.quranicVerses}
                </p>
              )}
            </div>
          </details>

          {/* Step 3: Exhaustive Shia Primary Sources */}
          <details
            open
            className="group rounded-md border border-light-outline-variant bg-light-surface-container-low overflow-hidden"
          >
            <summary className="flex items-center justify-between gap-gutter-md px-gutter-md py-gutter-sm cursor-pointer list-none transition-colors duration-150 hover:bg-light-surface-container">
              <span className="font-headline text-title-md font-semibold text-light-on-surface">
                {data.stage1.shiaTitle} ({data.stage1.shiaCitations.length})
              </span>
              <ChevronDown
                className="w-5 h-5 text-light-on-surface-variant shrink-0 transition-transform duration-150 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="px-gutter-md pb-gutter-md pt-gutter-sm border-t border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-gutter-md">
              {data.stage1.shiaIntro && (
                <p className="font-body text-body-md text-light-on-surface text-pretty whitespace-pre-line">
                  {data.stage1.shiaIntro}
                </p>
              )}

              {shiaDisciplines.length > 1 && (
                <div className="flex flex-wrap items-center gap-1 p-1 bg-light-surface-container rounded-lg w-fit">
                  <button
                    type="button"
                    onClick={() => setShiaFilter('all')}
                    className={`px-3 py-1 text-label-sm font-label rounded-md whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                      shiaFilter === 'all'
                        ? 'bg-light-surface-container-lowest text-light-primary shadow-sm'
                        : 'text-light-on-surface-variant hover:text-light-on-surface'
                    }`}
                  >
                    الكل ({data.stage1.shiaCitations.length})
                  </button>
                  {shiaDisciplines.map((disc) => (
                    <button
                      key={disc}
                      type="button"
                      onClick={() => setShiaFilter(disc)}
                      className={`px-3 py-1 text-label-sm font-label rounded-md whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                        shiaFilter === disc
                          ? 'bg-light-surface-container-lowest text-light-primary shadow-sm'
                          : 'text-light-on-surface-variant hover:text-light-on-surface'
                      }`}
                    >
                      {disc}
                    </button>
                  ))}
                </div>
              )}

              {filteredShia.length > 0 && (
                <div className="grid grid-cols-1 gap-gutter-sm">
                  {filteredShia.map((citation, idx) => (
                    <CitationCard
                      key={`${citation.bookAndTitle}-${idx}`}
                      citation={citation}
                      tone="shia"
                    />
                  ))}
                </div>
              )}
            </div>
          </details>
        </div>
      </section>

      {/* STAGE 2: Exhaustive Sunni Counter-Obligation (قلب الطاولة) */}
      <section className="rounded-md border border-light-secondary bg-light-surface-container-lowest p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <header className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant pb-gutter-sm">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <span className="px-gutter-sm py-1 rounded bg-light-secondary text-light-on-secondary font-label text-label-sm whitespace-nowrap">
              المرحلة الثانية: قلب الطاولة
            </span>
            <h3 className="font-headline text-headline-md font-bold text-light-secondary">
              الإلزام الموسّع من كتب أهل السنة والجماعة حصراً
            </h3>
          </div>
          <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums">
            {data.stage2.sunniCitations.length} مصدراً · المكتبة الشاملة (shamela.ws)
          </span>
        </header>

        {data.stage2.intro && (
          <p className="font-body text-body-md text-light-on-surface text-pretty whitespace-pre-line">
            {data.stage2.intro}
          </p>
        )}

        {(sunniDisciplines.length > 1 || hasLiveSunni) && (
          <div className="flex flex-wrap items-center gap-1 p-1 bg-light-surface-container rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setSunniFilter('all')}
              className={`px-3 py-1 text-label-sm font-label rounded-md whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                sunniFilter === 'all'
                  ? 'bg-light-surface-container-lowest text-light-secondary shadow-sm'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              الكل ({data.stage2.sunniCitations.length})
            </button>
            {hasLiveSunni && (
              <button
                type="button"
                onClick={() => setSunniFilter('live_mcp')}
                className={`px-3 py-1 text-label-sm font-label rounded-md whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                  sunniFilter === 'live_mcp'
                    ? 'bg-light-surface-container-lowest text-light-secondary shadow-sm'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                موثق مباشرة من MCP
              </button>
            )}
            {sunniDisciplines.map((disc) => (
              <button
                key={disc}
                type="button"
                onClick={() => setSunniFilter(disc)}
                className={`px-3 py-1 text-label-sm font-label rounded-md whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                  sunniFilter === disc
                    ? 'bg-light-surface-container-lowest text-light-secondary shadow-sm'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {disc}
              </button>
            ))}
          </div>
        )}

        {filteredSunni.length > 0 && (
          <div className="flex flex-col gap-gutter-sm">
            {filteredSunni.map((citation, idx) => (
              <CitationCard
                key={`${citation.bookAndTitle}-${idx}`}
                citation={citation}
                tone="sunni"
              />
            ))}
          </div>
        )}

        {data.stage2.conclusion && (
          <div className="rounded bg-light-surface-variant p-gutter-md">
            <p className="font-body text-body-md text-light-on-surface text-pretty whitespace-pre-line">
              <strong className="font-headline font-semibold">النتيجة الإلزامية: </strong>
              {data.stage2.conclusion}
            </p>
          </div>
        )}

        {data.groundedSources.length > 0 && !message.isSample && (
          <details className="group rounded border border-light-outline-variant bg-light-surface-container-low">
            <summary className="flex items-center justify-between gap-gutter-sm px-gutter-md py-gutter-xs cursor-pointer list-none font-label text-label-sm text-light-on-surface-variant hover:text-light-on-surface">
              <span>
                أرشيف روابط القراءة الحصرية من ar.lib.eshia.ir و ablibrary.net و shamela.ws ({data.groundedSources.length})
              </span>
              <ChevronDown
                className="w-4 h-4 shrink-0 transition-transform duration-150 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <ul className="px-gutter-md pb-gutter-sm pt-gutter-xs border-t border-light-outline-variant grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
              {data.groundedSources.map((src, idx) => {
                const href = safeExternalHref(src.url);
                if (href === '#') return null;
                return (
                  <li key={`${href}-${idx}`} className="flex items-center gap-1.5 text-xs min-w-0">
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-light-secondary underline truncate hover:opacity-80"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{src.title || src.url}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </details>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-light-outline-variant">
          <span dir="ltr" className="font-mono text-mono-sm text-light-on-surface-variant">
            ar.lib.eshia.ir • ablibrary.net • shamela.ws
          </span>
          <button
            type="button"
            onClick={() => onCopySunni(data)}
            className="inline-flex items-center gap-1.5 px-gutter-sm py-1.5 rounded border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-secondary cursor-pointer"
          >
            <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>نسخ الإلزام السني كاملاً</span>
          </button>
        </footer>
      </section>
    </article>
  );
}
