/**
 * Unified LLM Client
 * Provides a consistent interface for interacting with any LLM provider
 */

import type {
  LLMClient,
  LLMProvider,
  LLMProviderConfig,
  CompletionRequest,
  CompletionResponse,
  StructuredRequest,
  StreamChunk,
  TokenUsage,
  RetryConfig,
  Message,
} from './types.js';
import { DEFAULT_RETRY_CONFIG, estimateCost } from './types.js';
import { componentLogger, type Logger } from '../core/logger.js';
import { LLMError, LLMRateLimitError, LLMTimeoutError, LLMAuthenticationError } from '../core/errors.js';

// ============================================================================
// Client Implementation
// ============================================================================

export class UnifiedLLMClient implements LLMClient {
  public readonly provider: LLMProvider;
  private readonly logger: Logger;
  private readonly retryConfig: RetryConfig;
  private totalUsage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  constructor(
    provider: LLMProvider,
    options: { logger?: Logger; retryConfig?: Partial<RetryConfig> } = {}
  ) {
    this.provider = provider;
    this.logger = options.logger ?? componentLogger('llm-client');
    this.retryConfig = { ...DEFAULT_RETRY_CONFIG, ...options.retryConfig };
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    return this.withRetry(async () => {
      const response = await this.provider.complete(request);
      this.trackUsage(response.usage);
      return response;
    });
  }

  async *stream(request: CompletionRequest): AsyncIterable<StreamChunk> {
    // Streaming doesn't support retry the same way
    yield* this.provider.stream(request);
  }

  async structured<T>(request: StructuredRequest<T>): Promise<T> {
    const schemaStr = JSON.stringify(request.schema, null, 2);

    // Inject schema instruction into messages
    const messagesWithSchema: Message[] = [
      ...request.messages,
      {
        role: 'user',
        content: `Respond with valid JSON matching this schema:\n\`\`\`json\n${schemaStr}\n\`\`\`\n\nRespond ONLY with the JSON object, no other text.`,
      },
    ];

    const response = await this.complete({
      ...request,
      messages: messagesWithSchema,
    });

    // Extract and parse JSON
    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new LLMError('No JSON found in response', 'PARSE_ERROR', {
        content: response.content.slice(0, 500),
      });
    }

    try {
      return JSON.parse(jsonMatch[0]) as T;
    } catch (e) {
      throw new LLMError('Failed to parse JSON response', 'PARSE_ERROR', {
        content: jsonMatch[0].slice(0, 500),
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  async ask(prompt: string, systemPrompt?: string): Promise<string> {
    const messages: Message[] = [];

    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }

    messages.push({ role: 'user', content: prompt });

    const response = await this.complete({ messages });
    return response.content;
  }

  getUsage(): TokenUsage {
    return { ...this.totalUsage };
  }

  getCost(): number {
    const config = this.provider.config;
    // Use custom pricing if provided, otherwise fall back to built-in pricing
    if (config.inputTokenCost !== undefined && config.outputTokenCost !== undefined) {
      const promptCost = (this.totalUsage.promptTokens / 1_000_000) * config.inputTokenCost;
      const completionCost = (this.totalUsage.completionTokens / 1_000_000) * config.outputTokenCost;
      return promptCost + completionCost;
    }
    return estimateCost(this.totalUsage, config.model);
  }

  resetUsage(): void {
    this.totalUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  }

  private trackUsage(usage: TokenUsage): void {
    this.totalUsage.promptTokens += usage.promptTokens;
    this.totalUsage.completionTokens += usage.completionTokens;
    this.totalUsage.totalTokens += usage.totalTokens;
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastError: Error | undefined;
    let delay = this.retryConfig.initialDelay;

    for (let attempt = 0; attempt <= this.retryConfig.maxRetries; attempt++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));

        // Don't retry non-retryable errors
        if (!this.isRetryable(error)) {
          throw error;
        }

        // Don't retry if we've exhausted attempts
        if (attempt >= this.retryConfig.maxRetries) {
          break;
        }

        // Handle rate limit with specific retry-after
        if (error instanceof LLMRateLimitError && error.retryAfter) {
          delay = error.retryAfter * 1000;
        }

        this.logger.warn(`Retrying after error (attempt ${attempt + 1}/${this.retryConfig.maxRetries})`, {
          error: lastError.message,
          delayMs: delay,
        });

        await this.sleep(delay);
        delay = Math.min(delay * this.retryConfig.backoffFactor, this.retryConfig.maxDelay);
      }
    }

    throw lastError;
  }

  private isRetryable(error: unknown): boolean {
    if (error instanceof LLMRateLimitError) return true;
    if (error instanceof LLMTimeoutError) return true;
    if (error instanceof LLMAuthenticationError) return false;

    if (error instanceof Error) {
      const errorCode = (error as Error & { code?: string }).code;
      if (errorCode && this.retryConfig.retryableErrors.includes(errorCode)) {
        return true;
      }
    }

    return false;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

// ============================================================================
// Client Factory
// ============================================================================

import { OpenRouterProvider } from './providers/openrouter.js';
import { AnthropicProvider } from './providers/anthropic.js';
import { OpenAIProvider } from './providers/openai.js';
import { OllamaProvider } from './providers/ollama.js';

export function createProvider(config: LLMProviderConfig): LLMProvider {
  switch (config.provider) {
    case 'openrouter':
      return new OpenRouterProvider(config);
    case 'anthropic':
      return new AnthropicProvider(config);
    case 'openai':
      return new OpenAIProvider(config);
    case 'ollama':
      return new OllamaProvider(config);
    default:
      throw new LLMError(`Unknown provider: ${config.provider}`, 'UNKNOWN_PROVIDER', {
        provider: config.provider,
      });
  }
}

export function createLLMClient(
  config: LLMProviderConfig,
  options?: { logger?: Logger; retryConfig?: Partial<RetryConfig> }
): LLMClient {
  const provider = createProvider(config);
  return new UnifiedLLMClient(provider, options);
}

// ============================================================================
// Re-export for convenience
// ============================================================================

export { DEFAULT_RETRY_CONFIG } from './types.js';
