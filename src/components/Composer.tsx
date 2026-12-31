import { type FormEvent, type KeyboardEvent, type RefObject } from 'react';
import { Loader2, Send } from 'lucide-react';

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  isLoading: boolean;
  toastMessage: string | null;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

export function Composer({
  value,
  onChange,
  onSubmit,
  isLoading,
  toastMessage,
  textareaRef,
}: ComposerProps) {
  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!isLoading && value.trim()) {
      onSubmit();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isLoading && value.trim()) {
        onSubmit();
      }
    }
  };

  return (
    <div className="sticky bottom-0 z-20 border-t border-light-outline-variant bg-light-surface-container-lowest">
      <form
        onSubmit={handleFormSubmit}
        className="max-w-3xl mx-auto px-gutter-md sm:px-gutter-lg py-gutter-md flex flex-col gap-gutter-sm"
      >
        <div className="flex items-end gap-gutter-sm">
          <div className="flex-1">
            <label htmlFor="shubuha-input" className="sr-only">
              اطرح الشبهة هنا
            </label>
            <textarea
              ref={textareaRef}
              id="shubuha-input"
              rows={2}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isLoading}
              placeholder="اطرح الشبهة هنا ليتم تفنيدها عقلاً ونقلاً ثم قلب الطاولة من كتب أهل السنة..."
              className="w-full resize-none rounded border border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:outline-none focus:ring-1 focus:ring-light-primary disabled:opacity-60"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading || !value.trim()}
            className="inline-flex items-center justify-center gap-2 px-gutter-lg py-gutter-md rounded bg-light-primary text-light-on-primary font-label text-label-lg whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{isLoading ? 'جاري التفنيد...' : 'تفنيد الشبهة'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-gutter-sm min-h-[20px]">
          <span className="font-label text-label-sm text-light-on-surface-variant">
            المصادر الحصرية المعتمدة: ar.lib.eshia.ir • ablibrary.net • shamela.ws
          </span>
          {toastMessage && (
            <span role="status" aria-live="polite" className="font-label text-label-sm font-semibold text-light-primary">
              {toastMessage}
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
