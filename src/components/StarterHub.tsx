import { ArrowLeft } from 'lucide-react';
import { STARTER_PROMPTS } from '../data/initialDebate';

interface StarterHubProps {
  onSelectPrompt: (prompt: string) => void;
  disabled?: boolean;
}

export function StarterHub({ onSelectPrompt, disabled = false }: StarterHubProps) {
  return (
    <section
      aria-labelledby="starter-hub-title"
      className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-md"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="starter-hub-title"
          className="font-headline text-headline-md font-bold text-light-on-surface text-balance"
        >
          اطرح الشبهة لتفنيدها عقلاً ونقلاً ثم قلب الطاولة بالمصادر
        </h2>
        <p className="font-body text-body-md text-light-on-surface-variant text-pretty">
          توثيق حصري من مكتبة مدرسة الفقاهة ومكتبة الشيعة، متبوع بإلزام دقيق من كتب أهل السنة والجماعة في المكتبة الشاملة.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
        {STARTER_PROMPTS.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelectPrompt(item.prompt)}
            className="text-right rounded-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md flex flex-col gap-gutter-xs transition-colors duration-150 hover:border-light-primary hover:bg-light-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            <div className="flex items-center justify-between gap-gutter-sm w-full">
              <span className="font-headline text-title-md font-semibold text-light-on-surface">
                {item.title}
              </span>
              <ArrowLeft className="w-4 h-4 text-light-primary shrink-0" aria-hidden="true" />
            </div>
            <span className="font-label text-label-sm text-light-on-surface-variant">
              {item.subtitle}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
