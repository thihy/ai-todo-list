export interface PetHostService {
  close(): Promise<void>;
}

export type PetCharacter = 'cat' | 'dog';

export interface PetChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  createdAt: number;
  pending?: boolean;
  workId?: string;
  tokensIn?: number;
  tokensOut?: number;
}

export interface PetWorkView {
  id: string;
  title: string;
  status: string;
  question?: string;
  summary?: string;
  attempts: number;
  updatedAt: string;
  conversationId: string;
}

export interface PetSnapshot {
  enabled: boolean;
  character: PetCharacter;
  panelOpen: boolean;
  motion: boolean;
  conversationId: string;
  messages: PetChatMessage[];
  works: PetWorkView[];
  busy: boolean;
  configured: boolean;
  sessionIds: string[];
}

export interface PetConfigureInput {
  enabled?: boolean;
  character?: PetCharacter;
  panelOpen?: boolean;
  motion?: boolean;
}

export interface PetSendInput {
  id: string;
  text: string;
  workId?: string;
}

export interface PetWorkInput {
  id: string;
  action: 'retry' | 'cancel';
}

export interface PetAnimationInput {
  clip?: string | null;
  [key: string]: unknown;
}
