import { useEffect, useRef, useState } from 'react';
import { Composer } from './components/Composer';
import { RefutationCard } from './components/RefutationCard';
import { StarterHub } from './components/StarterHub';
import { TopBar } from './components/TopBar';
import { UserQuestionCard } from './components/UserQuestionCard';
import { SAMPLE_MESSAGES } from './data/initialDebate';
import type {
  DebateMessage,
  PipelineStep,
  RefutationPayload,
  RefuteStreamEvent,
} from './types';
import {
  copyTextToClipboard,
  formatFullRefutationText,
  formatSunniCounterText,
} from './utils/formatters';

const STORAGE_KEY = 'mufnid_debate_messages_v1';

const INITIAL_PIPELINE_STEPS: PipelineStep[] = [
  { id: 'analyze', label: 'تخطيط المناظرة وتحديد عبارات البحث الحرفية', status: 'active' },
  { id: 'shia_sources', label: 'قراءة حية حصراً: ar.lib.eshia.ir و ablibrary.net', status: 'pending' },
  { id: 'sunni_sources', label: 'قراءة حية حصراً: المكتبة الشاملة (shamela.ws)', status: 'pending' },
  { id: 'verify', label: 'مطابقة النصوص الحرفية وصياغة الدفاع والإلزام', status: 'pending' },
];

function loadInitialMessages(): DebateMessage[] {
  if (typeof window === 'undefined') return SAMPLE_MESSAGES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return SAMPLE_MESSAGES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (m): m is DebateMessage =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          !m.isLoading
      );
    }
    return SAMPLE_MESSAGES;
  } catch {
    return SAMPLE_MESSAGES;
  }
}

export default function App() {
  const [messages, setMessages] = useState<DebateMessage[]>(loadInitialMessages);
  const [inputValue, setInputValue] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      const persistable = messages.filter((m) => !m.isLoading);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persistable));
    } catch {
      // Ignore storage quota errors
    }
  }, [messages]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2400);
  };

  const handleCopyFull = async (question: string | undefined, data: RefutationPayload) => {
    const ok = await copyTextToClipboard(formatFullRefutationText(question, data));
    showToast(
      ok ? 'تم نسخ النص الموثق مع أرقام الصفحات والروابط' : 'تعذّر النسخ التلقائي إلى الحافظة'
    );
  };

  const handleCopySunni = async (data: RefutationPayload) => {
    const ok = await copyTextToClipboard(formatSunniCounterText(data));
    showToast(
      ok ? 'تم نسخ الإلزام السني مع المراجع والروابط' : 'تعذّر النسخ التلقائي إلى الحافظة'
    );
  };

  const handleSelectStarter = (prompt: string) => {
    setInputValue(prompt);
    textareaRef.current?.focus();
    textareaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleNewDebate = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsGenerating(false);
    setMessages([]);
    setInputValue('');
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify([]));
    } catch {
      // Ignore storage errors
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    textareaRef.current?.focus();
  };

  const streamRefutation = async (
    questionText: string,
    assistantId: string,
    historySource: DebateMessage[]
  ) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsGenerating(true);

    const history = historySource
      .filter((m) => !m.isLoading && !m.error && !m.isSample)
      .slice(-6)
      .map((m) => ({
        role: m.role,
        text:
          m.role === 'user'
            ? m.question || ''
            : m.data
              ? `${m.data.title} — ${m.data.stage2.conclusion}`
              : '',
      }))
      .filter((h) => h.text.trim().length > 0);

    try {
      const response = await fetch('/api/refute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: questionText, history }),
        signal: controller.signal,
      });

      if (!response.ok) {
        let errorMsg = 'حدث خطأ أثناء معالجة الشبهة. يرجى إعادة المحاولة.';
        try {
          const json = await response.json();
          if (typeof json?.error === 'string' && json.error.trim()) {
            errorMsg = json.error.trim();
          }
        } catch {
          // Keep default message
        }
        throw new Error(errorMsg);
      }

      if (!response.body) {
        throw new Error('لم يصل بث الاستجابة من الخادم.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let receivedFinalEvent = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const dataLine = frame
            .split('\n')
            .find((line) => line.startsWith('data: '));
          if (!dataLine) continue;

          const jsonText = dataLine.slice(6).trim();
          if (!jsonText) continue;

          let event: RefuteStreamEvent;
          try {
            event = JSON.parse(jsonText) as RefuteStreamEvent;
          } catch {
            continue;
          }

          if (event.type === 'progress') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, pipelineSteps: event.steps } : m
              )
            );
          } else if (event.type === 'result') {
            receivedFinalEvent = true;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      isLoading: false,
                      error: undefined,
                      pipelineSteps: event.data.pipelineSteps,
                      data: event.data,
                    }
                  : m
              )
            );
          } else if (event.type === 'error') {
            receivedFinalEvent = true;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, isLoading: false, error: event.message }
                  : m
              )
            );
          }
        }
      }

      if (!receivedFinalEvent && !controller.signal.aborted) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  isLoading: false,
                  error: 'انقطع الاتصال قبل اكتمال صياغة التفنيد. يرجى إعادة المحاولة.',
                }
              : m
          )
        );
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'حدث خطأ أثناء الاتصال بالخادم. يرجى إعادة المحاولة.';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                isLoading: false,
                error: msg,
                pipelineSteps: m.pipelineSteps?.map((s) =>
                  s.status === 'active' ? { ...s, status: 'error' } : s
                ),
              }
            : m
        )
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsGenerating(false);
      }
    }
  };

  const handleSubmitQuestion = () => {
    const text = inputValue.trim();
    if (!text || isGenerating) return;

    const now = new Date().toISOString();
    const userId = `u-${Date.now()}`;
    const assistantId = `a-${Date.now() + 1}`;
    const priorHistory = messages;

    const newMessages: DebateMessage[] = [
      ...messages,
      {
        id: userId,
        role: 'user',
        createdAt: now,
        question: text,
      },
      {
        id: assistantId,
        role: 'assistant',
        createdAt: now,
        isLoading: true,
        pipelineSteps: INITIAL_PIPELINE_STEPS.map((s) => ({ ...s })),
      },
    ];

    setMessages(newMessages);
    setInputValue('');

    window.setTimeout(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 60);

    void streamRefutation(text, assistantId, priorHistory);
  };

  const handleRetry = (assistantId: string, questionText: string) => {
    if (isGenerating) return;
    const idx = messages.findIndex((m) => m.id === assistantId);
    const priorHistory = idx > 0 ? messages.slice(0, idx - 1) : [];

    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantId
          ? {
              ...m,
              isLoading: true,
              error: undefined,
              pipelineSteps: INITIAL_PIPELINE_STEPS.map((s) => ({ ...s })),
            }
          : m
      )
    );

    void streamRefutation(questionText, assistantId, priorHistory);
  };

  return (
    <div className="min-h-screen flex flex-col bg-light-surface text-light-on-surface">
      <TopBar onNewDebate={handleNewDebate} />

      <main className="flex-1 w-full max-w-3xl mx-auto px-gutter-md sm:px-gutter-lg pt-gutter-xl pb-16 flex flex-col gap-gutter-xl">
        <StarterHub onSelectPrompt={handleSelectStarter} disabled={isGenerating} />

        {messages.length > 0 && (
          <div className="flex flex-col gap-gutter-xl" aria-live="polite">
            {messages.map((message, index) => {
              if (message.role === 'user') {
                return (
                  <UserQuestionCard
                    key={message.id}
                    question={message.question || ''}
                  />
                );
              }
              const prevMsg = index > 0 ? messages[index - 1] : undefined;
              const pairedQuestion =
                prevMsg?.role === 'user' ? prevMsg.question : undefined;
              return (
                <RefutationCard
                  key={message.id}
                  message={message}
                  pairedQuestion={pairedQuestion}
                  onCopyFull={handleCopyFull}
                  onCopySunni={handleCopySunni}
                  onRetry={
                    pairedQuestion
                      ? (q) => handleRetry(message.id, q)
                      : undefined
                  }
                />
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </main>

      <Composer
        value={inputValue}
        onChange={setInputValue}
        onSubmit={handleSubmitQuestion}
        isLoading={isGenerating}
        toastMessage={toastMessage}
        textareaRef={textareaRef}
      />
    </div>
  );
}
