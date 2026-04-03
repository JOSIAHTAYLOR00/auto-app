/**
 * Anthropic LLM Provider
 * Direct integration with Anthropic's Claude API
 */

import Anthropic from '@anthropic-ai/sdk';
import type {
  LLMProvider,
  LLMProviderConfig,
  LLMProviderType,
  CompletionRequest,
  CompletionResponse,
  StreamChunk,
  FinishReason,
} from '../types.js';
import {
  LLMError,
  LLMAuthenticationError,
  LLMRateLimitError,
  LLMTimeoutError,
  LLMResponseError,
} from '../../core/errors.js';

const DEFAULT_MODEL = 'claude-sonnet-4-20250514';

export class AnthropicProvider implements LLMProvider {
  public readonly name: LLMProviderType = 'anthropic';
  public readonly config: LLMProviderConfig;
  private readonly client: Anthropic;

  constructor(config: LLMProviderConfig) {
    this.config = {
      ...config,
      model: config.model || DEFAULT_MODEL,
    };

    const apiKey = this.config.apiKey || process.env['ANTHROPIC_API_KEY'];
    if (!apiKey) {
      throw new LLMAuthenticationError('anthropic');
    }

    this.client = new Anthropic({
      apiKey,
      baseURL: this.config.baseUrl,
      timeout: this.config.timeout || 120000,
    });
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    try {
      // Extract system message if present
      const systemMessage = request.messages.find((m) => m.role === 'system');
      const otherMessages = request.messages.filter((m) => m.role !== 'system');

      const messages = otherMessages.map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));

      const response = await this.client.messages.create({
        model: request.model || this.config.model,
        max_tokens: request.maxTokens || this.config.maxTokens || 4096,
        temperature: request.temperature ?? this.config.temperature ?? 0.7,
        messages,
        system: systemMessage?.content,
        stop_sequences: request.stopSequences,
      });

      const textContent = response.content.find((c: { type: string }) => c.type === 'text');
      const content = textContent && 'text' in textContent ? textContent.text : '';

      return {
        content,
        model: response.model,
        usage: {
          promptTokens: response.usage.input_tokens,
          completionTokens: response.usage.output_tokens,
          totalTokens: response.usage.input_tokens + response.usage.output_tokens,
        },
        finishReason: this.mapStopReason(response.stop_reason),
        id: response.id,
      };
    } catch (error) {
      throw this.handleError(error);
    }
  }

  async *stream(request: CompletionRequest): AsyncIterable<StreamChunk> {
    try {
      // Extract system message if present
      const systemMessage = request.messages.find((m) => m.role === 'system');
      const otherMessages = request.messages.filter((m) => m.role !== 'system');

      const messages = otherMessages.map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));

      const stream = this.client.messages.stream({
        model: request.model || this.config.model,
        max_tokens: request.maxTokens || this.config.maxTokens || 4096,
        temperature: request.temperature ?? this.config.temperature ?? 0.7,
        messages,
        system: systemMessage?.content,
        stop_sequences: request.stopSequences,
      });

      for await (const event of stream) {
        if (event.type === 'content_block_delta') {
          const delta = event.delta;
          if (delta.type === 'text_delta') {
            yield {
              content: delta.text,
              done: false,
            };
          }
        } else if (event.type === 'message_stop') {
          yield {
            content: '',
            done: true,
            finishReason: 'stop',
          };
        }
      }
    } catch (error) {
      throw this.handleError(error);
    }
  }

  async isAvailable(): Promise<boolean> {
    try {
      const response = await this.client.messages.create({
        model: this.config.model,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'ping' }],
      });
      return response.content.length > 0;
    } catch {
      return false;
    }
  }

  async listModels(): Promise<string[]> {
    // Anthropic doesn't have a models endpoint, return known models
    return [
      'claude-3-opus-20240229',
      'claude-3-sonnet-20240229',
      'claude-sonnet-4-20250514',
      'claude-3-haiku-20240307',
      'claude-3-5-sonnet-20241022',
    ];
  }

  private mapStopReason(reason: string | null): FinishReason {
    switch (reason) {
      case 'end_turn':
      case 'stop_sequence':
        return 'stop';
      case 'max_tokens':
        return 'length';
      default:
        return 'unknown';
    }
  }

  private handleError(error: unknown): never {
    if (error instanceof Anthropic.APIError) {
      const status = error.status;
      const message = error.message;

      if (status === 401 || status === 403) {
        throw new LLMAuthenticationError('anthropic');
      }

      if (status === 429) {
        // Try to parse retry-after from error
        throw new LLMRateLimitError('anthropic');
      }

      if (status === 408 || message.includes('timeout')) {
        throw new LLMTimeoutError('anthropic', this.config.timeout || 120000);
      }

      if (status === 529) {
        // Anthropic overloaded
        throw new LLMRateLimitError('anthropic');
      }

      throw new LLMResponseError(message, 'anthropic', { status });
    }

    if (error instanceof Error) {
      if (error.message.includes('timeout')) {
        throw new LLMTimeoutError('anthropic', this.config.timeout || 120000);
      }
      throw new LLMError(error.message, 'PROVIDER_ERROR', { provider: 'anthropic' });
    }

    throw new LLMError(String(error), 'UNKNOWN_ERROR', { provider: 'anthropic' });
  }
}
