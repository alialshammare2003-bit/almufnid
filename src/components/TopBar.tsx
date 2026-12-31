import { BookOpen, Gavel, Library, MessageSquarePlus, Scale } from 'lucide-react';

interface TopBarProps {
  onNewDebate: () => void;
}

export function TopBar({ onNewDebate }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-light-outline-variant bg-light-surface-container-lowest">
      <div className="max-w-5xl mx-auto px-gutter-md sm:px-gutter-lg py-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
        {/* Brand Identity */}
        <div className="flex items-center gap-gutter-md min-w-0">
          <div className="w-10 h-10 rounded bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
            <Scale className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="font-headline text-headline-md font-bold text-light-on-surface truncate">
              مفند الشبهات
            </h1>
            <p className="font-label text-label-sm text-light-on-surface-variant truncate">
              التفنيد العقلي والنقلي الموثق • الإلزام من كتب المخالفين
            </p>
          </div>
        </div>

        {/* Connected Digital Libraries & New Debate Action */}
        <nav aria-label="المكتبات المرجعية" className="flex flex-wrap items-center gap-gutter-sm">
          <a
            href="https://ar.lib.eshia.ir/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-gutter-md py-1.5 rounded-full border border-light-outline-variant bg-light-surface-container-low text-light-primary font-label text-label-sm whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-light-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
          >
            <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>مدرسة الفقاهة</span>
          </a>

          <a
            href="https://ablibrary.net/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-gutter-md py-1.5 rounded-full border border-light-outline-variant bg-light-surface-container-low text-light-primary font-label text-label-sm whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-light-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
          >
            <Library className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>مكتبة أهل البيت (ع)</span>
          </a>

          <a
            href="https://shamela.ws/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-gutter-md py-1.5 rounded-full border border-light-outline-variant bg-light-surface-container-low text-light-secondary font-label text-label-sm whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-light-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-secondary"
          >
            <Gavel className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>المكتبة الشاملة</span>
          </a>

          <button
            type="button"
            onClick={onNewDebate}
            className="inline-flex items-center justify-center gap-1.5 px-gutter-md py-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-label text-label-sm whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary cursor-pointer"
          >
            <MessageSquarePlus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>محادثة جديدة</span>
          </button>
        </nav>
      </div>
    </header>
  );
}
