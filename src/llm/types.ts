/**
 * LLM Provider Types and Interfaces
 * Provides a model-agnostic abstraction for LLM interactions
 */

// ============================================================================
// Provider Types
// ============================================================================

export type LLMProviderType = 'openrouter' | 'anthropic' | 'openai' | 'ollama';

export interface LLMProviderConfig {
  provider: LLMProviderType;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  maxTokens?: number;
  temperature?: number;
  timeout?: number;
  /** Custom cost per 1M input tokens (overrides built-in pricing) */
  inputTokenCost?: number;
  /** Custom cost per 1M output tokens (overrides built-in pricing) */
  outputTokenCost?: number;
}

// ============================================================================
// Message Types
// ============================================================================

export type MessageRole = 'system' | 'user' | 'assistant';

export interface Message {
  role: MessageRole;
  content: string;
}

export interface SystemMessage extends Message {
  role: 'system';
}

export interface UserMessage extends Message {
  role: 'user';
}

export interface AssistantMessage extends Message {
  role: 'assistant';
}

// ============================================================================
// Request Types
// ============================================================================

export interface CompletionRequest {
  messages: Message[];
  model?: string;
  maxTokens?: number;
  temperature?: number;
  stopSequences?: string[];
  stream?: boolean;
}

export interface StructuredRequest<T> extends CompletionRequest {
  schema: T;
  schemaName?: string;
}

// ============================================================================
// Response Types
// ============================================================================

export interface CompletionResponse {
  content: string;
  model: string;
  usage: TokenUsage;
  finishReason: FinishReason;
  id?: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export type FinishReason = 'stop' | 'length' | 'content_filter' | 'error' | 'unknown';

export interface StreamChunk {
  content: string;
  done: boolean;
  finishReason?: FinishReason;
}

// ============================================================================
// Provider Interface
// ============================================================================

export interface LLMProvider {
  readonly name: LLMProviderType;
  readonly config: LLMProviderConfig;

  /**
   * Generate a completion from the given messages
   */
  complete(request: CompletionRequest): Promise<CompletionResponse>;

  /**
   * Generate a streaming completion
   */
  stream(request: CompletionRequest): AsyncIterable<StreamChunk>;

  /**
   * Check if the provider is available and configured
   */
  isAvailable(): Promise<boolean>;

  /**
   * Get available models for this provider
   */
  listModels?(): Promise<string[]>;
}

// ============================================================================
// Client Interface
// ============================================================================

export interface LLMClient {
  /**
   * The current provider
   */
  readonly provider: LLMProvider;

  /**
   * Generate a completion
   */
  complete(request: CompletionRequest): Promise<CompletionResponse>;

  /**
   * Generate a streaming completion
   */
  stream(request: CompletionRequest): AsyncIterable<StreamChunk>;

  /**
   * Generate a structured response with JSON schema validation
   */
  structured<T>(request: StructuredRequest<T>): Promise<T>;

  /**
   * Simple text completion helper
   */
  ask(prompt: string, systemPrompt?: string): Promise<string>;

  /**
   * Get total token usage for this client session
   */
  getUsage(): TokenUsage;

  /**
   * Get estimated cost in dollars for this session
   */
  getCost(): number;

  /**
   * Reset usage tracking
   */
  resetUsage(): void;
}

// ============================================================================
// Prompt Types
// ============================================================================

export interface PromptTemplate {
  name: string;
  template: string;
  variables: string[];
}

export interface PromptContext {
  [key: string]: string | number | boolean | undefined;
}

export function renderPrompt(template: PromptTemplate, context: PromptContext): string {
  let result = template.template;

  for (const variable of template.variables) {
    const value = context[variable];
    if (value !== undefined) {
      result = result.replace(new RegExp(`\\{\\{\\s*${variable}\\s*\\}\\}`, 'g'), String(value));
    }
  }

  return result;
}

// ============================================================================
// Cost Tracking
// ============================================================================

export interface ModelPricing {
  promptTokens: number; // Cost per 1M tokens
  completionTokens: number; // Cost per 1M tokens
}

export const MODEL_PRICING: Record<string, ModelPricing> = {
  // Anthropic
  'claude-3-opus-20240229': { promptTokens: 15, completionTokens: 75 },
  'claude-3-sonnet-20240229': { promptTokens: 3, completionTokens: 15 },
  'claude-sonnet-4-20250514': { promptTokens: 3, completionTokens: 15 },
  'claude-3-haiku-20240307': { promptTokens: 0.25, completionTokens: 1.25 },

  // OpenAI
  'gpt-4-turbo': { promptTokens: 10, completionTokens: 30 },
  'gpt-4o': { promptTokens: 5, completionTokens: 15 },
  'gpt-4o-mini': { promptTokens: 0.15, completionTokens: 0.6 },
  'gpt-3.5-turbo': { promptTokens: 0.5, completionTokens: 1.5 },

  // Default for unknown models
  default: { promptTokens: 1, completionTokens: 3 },
};

export function estimateCost(usage: TokenUsage, model: string): number {
  const pricing = MODEL_PRICING[model] ?? MODEL_PRICING['default']!;

  const promptCost = (usage.promptTokens / 1_000_000) * pricing.promptTokens;
  const completionCost = (usage.completionTokens / 1_000_000) * pricing.completionTokens;

  return promptCost + completionCost;
}

// ============================================================================
// Retry Configuration
// ============================================================================

export interface RetryConfig {
  maxRetries: number;
  initialDelay: number;
  maxDelay: number;
  backoffFactor: number;
  retryableErrors: string[];
}

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  initialDelay: 1000,
  maxDelay: 30000,
  backoffFactor: 2,
  retryableErrors: ['rate_limit', 'timeout', 'server_error', 'overloaded'],
};
