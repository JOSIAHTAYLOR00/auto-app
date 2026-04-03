/**
 * OpenAI LLM Provider
 * Direct integration with OpenAI's API
 */

import OpenAI from 'openai';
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

const DEFAULT_MODEL = 'gpt-4o';

export class OpenAIProvider implements LLMProvider {
  public readonly name: LLMProviderType = 'openai';
  public readonly config: LLMProviderConfig;
  private readonly client: OpenAI;

  constructor(config: LLMProviderConfig) {
    this.config = {
      ...config,
      model: config.model || DEFAULT_MODEL,
    };

    const apiKey = this.config.apiKey || process.env['OPENAI_API_KEY'];
    if (!apiKey) {
      throw new LLMAuthenticationError('openai');
    }

    this.client = new OpenAI({
      apiKey,
      baseURL: this.config.baseUrl,
      timeout: this.config.timeout || 120000,
    });
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    try {
      const response = await this.client.chat.completions.create({
        model: request.model || this.config.model,
        messages: request.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        max_tokens: request.maxTokens || this.config.maxTokens || 4096,
        temperature: request.temperature ?? this.config.temperature ?? 0.7,
        stop: request.stopSequences,
        stream: false,
      });

      const choice = response.choices[0];
      if (!choice) {
        throw new LLMResponseError('No completion choice returned', 'openai', response);
      }

      return {
        content: choice.message?.content || '',
        model: response.model,
        usage: {
          promptTokens: response.usage?.prompt_tokens || 0,
          completionTokens: response.usage?.completion_tokens || 0,
          totalTokens: response.usage?.total_tokens || 0,
        },
        finishReason: this.mapFinishReason(choice.finish_reason),
        id: response.id,
      };
    } catch (error) {
      throw this.handleError(error);
    }
  }

  async *stream(request: CompletionRequest): AsyncIterable<StreamChunk> {
    try {
      const stream = await this.client.chat.completions.create({
        model: request.model || this.config.model,
        messages: request.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        max_tokens: request.maxTokens || this.config.maxTokens || 4096,
        temperature: request.temperature ?? this.config.temperature ?? 0.7,
        stop: request.stopSequences,
        stream: true,
      });

      for await (const chunk of stream) {
        const choice = chunk.choices[0];
        if (!choice) continue;

        const content = choice.delta?.content || '';
        const done = choice.finish_reason !== null;

        yield {
          content,
          done,
          finishReason: done ? this.mapFinishReason(choice.finish_reason) : undefined,
        };
      }
    } catch (error) {
      throw this.handleError(error);
    }
  }

  async isAvailable(): Promise<boolean> {
    try {
      const response = await this.client.chat.completions.create({
        model: this.config.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      });
      return response.choices.length > 0;
    } catch {
      return false;
    }
  }

  async listModels(): Promise<string[]> {
    try {
      const response = await this.client.models.list();
      return response.data
        .filter((m) => m.id.includes('gpt'))
        .map((m) => m.id);
    } catch {
      // Return common models as fallback
      return [
        'gpt-4-turbo',
        'gpt-4o',
        'gpt-4o-mini',
        'gpt-4',
        'gpt-3.5-turbo',
      ];
    }
  }

  private mapFinishReason(reason: string | null | undefined): FinishReason {
    switch (reason) {
      case 'stop':
        return 'stop';
      case 'length':
        return 'length';
      case 'content_filter':
        return 'content_filter';
      default:
        return 'unknown';
    }
  }

  private handleError(error: unknown): never {
    if (error instanceof OpenAI.APIError) {
      const status = error.status;
      const message = error.message;

      if (status === 401 || status === 403) {
        throw new LLMAuthenticationError('openai');
      }

      if (status === 429) {
        const retryAfter = error.headers?.['retry-after'];
        throw new LLMRateLimitError(
          'openai',
          retryAfter ? parseInt(retryAfter, 10) : undefined
        );
      }

      if (status === 408 || message.includes('timeout')) {
        throw new LLMTimeoutError('openai', this.config.timeout || 120000);
      }

      throw new LLMResponseError(message, 'openai', {
        status,
        code: error.code,
      });
    }

    if (error instanceof Error) {
      if (error.message.includes('timeout')) {
        throw new LLMTimeoutError('openai', this.config.timeout || 120000);
      }
      throw new LLMError(error.message, 'PROVIDER_ERROR', { provider: 'openai' });
    }

    throw new LLMError(String(error), 'UNKNOWN_ERROR', { provider: 'openai' });
  }
}
