import { AlertCircle, CheckCircle2, Circle, FileCheck2, Loader2 } from 'lucide-react';
import type { PipelineStep } from '../types';

interface PipelineTraceProps {
  steps: PipelineStep[];
  note?: string;
}

export function PipelineTrace({ steps, note }: PipelineTraceProps) {
  return (
    <div className="rounded-md border border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
      <div className="flex flex-wrap items-center gap-gutter-sm">
        {steps.map((step, index) => {
          const isSunni = step.id === 'sunni_sources';
          const isVerify = step.id === 'verify';
          const colorClass =
            step.status === 'error'
              ? 'text-light-error'
              : step.status === 'pending'
                ? 'text-light-on-surface-variant opacity-70'
                : isSunni
                  ? 'text-light-secondary'
                  : isVerify
                    ? 'text-light-on-surface'
                    : 'text-light-primary';

          return (
            <div key={step.id} className="inline-flex items-center gap-gutter-sm">
              <span className={`inline-flex items-center gap-1.5 font-label text-label-sm ${colorClass}`}>
                {step.status === 'active' ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                ) : step.status === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : step.status === 'done' && isVerify ? (
                  <FileCheck2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : step.status === 'done' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{step.label}</span>
                {step.detail && (
                  <span className="text-light-on-surface-variant tabular-nums">
                    ({step.detail})
                  </span>
                )}
              </span>
              {index < steps.length - 1 && (
                <span className="text-light-on-surface-variant" aria-hidden="true">
                  ←
                </span>
              )}
            </div>
          );
        })}
      </div>
      {note && (
        <span className="font-label text-label-sm text-light-on-surface-variant">
          {note}
        </span>
      )}
    </div>
  );
}
