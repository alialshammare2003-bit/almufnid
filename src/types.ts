export type PipelineStepStatus = 'pending' | 'active' | 'done' | 'skipped' | 'error';

export interface PipelineStep {
  id: 'analyze' | 'shia_sources' | 'sunni_sources' | 'verify';
  label: string;
  detail?: string;
  status: PipelineStepStatus;
}

export interface Citation {
  bookAndTitle: string;
  volumeAndPage?: string;
  url: string;
  urlLabel: string;
  quote: string;
  discipline?: string;
  analysis?: string;
  verifiedLive?: boolean;
  sourceDomain?: 'ar.lib.eshia.ir' | 'ablibrary.net' | 'shamela.ws';
}

export interface RefutationStage1 {
  rationalTitle: string;
  rationalBody: string;
  quranicTitle: string;
  quranicBody: string;
  quranicVerses?: string;
  shiaTitle: string;
  shiaIntro: string;
  shiaCitations: Citation[];
}

export interface RefutationStage2 {
  intro: string;
  sunniCitations: Citation[];
  conclusion: string;
}

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface ResearchStats {
  shiaCitationsCount: number;
  sunniCitationsCount: number;
  eshiaSnippetsCount?: number;
  ablibrarySnippetsCount?: number;
  uniqueShiaBooksCount?: number;
  mcpSnippetsCount: number;
  uniqueSunniBooksCount: number;
  queriesExecuted: number;
}

export interface RefutationPayload {
  title: string;
  pipelineNote: string;
  pipelineSteps: PipelineStep[];
  stats?: ResearchStats;
  stage1: RefutationStage1;
  stage2: RefutationStage2;
  groundedSources: GroundedSource[];
}

export interface DebateMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: string;
  question?: string;
  isSample?: boolean;
  isLoading?: boolean;
  error?: string;
  pipelineSteps?: PipelineStep[];
  data?: RefutationPayload;
}

export interface StarterPrompt {
  id: string;
  title: string;
  subtitle: string;
  prompt: string;
}

export type RefuteStreamEvent =
  | { type: 'progress'; steps: PipelineStep[] }
  | { type: 'result'; data: RefutationPayload }
  | { type: 'error'; message: string };
