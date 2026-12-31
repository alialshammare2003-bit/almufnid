import { User } from 'lucide-react';

interface UserQuestionCardProps {
  question: string;
}

export function UserQuestionCard({ question }: UserQuestionCardProps) {
  return (
    <article className="flex flex-col gap-gutter-xs items-start">
      <div className="flex items-center gap-1.5">
        <User className="w-[18px] h-[18px] text-light-on-surface-variant shrink-0" aria-hidden="true" />
        <span className="font-label text-label-sm text-light-on-surface-variant">
          طارح الشبهة
        </span>
      </div>
      <div className="w-full rounded-md border border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md">
        <p className="font-body text-body-lg text-light-on-surface text-pretty whitespace-pre-wrap">
          {question}
        </p>
      </div>
    </article>
  );
}
