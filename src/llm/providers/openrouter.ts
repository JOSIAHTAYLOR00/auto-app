/**
 * OpenRouter LLM Provider
 * Provides access to multiple models through the OpenRouter API
 * Uses OpenAI-compatible API format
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

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const DEFAULT_MODEL = 'anthropic/claude-sonnet-4';

export class OpenRouterProvider implements LLMProvider {
  public readonly name: LLMProviderType = 'openrouter';
  public readonly config: LLMProviderConfig;
  private readonly client: OpenAI;

  constructor(config: LLMProviderConfig) {
    this.config = {
      ...config,
      model: config.model || DEFAULT_MODEL,
      baseUrl: config.baseUrl || OPENROUTER_BASE_URL,
    };

    const apiKey = this.config.apiKey || process.env['OPENROUTER_API_KEY'];
    if (!apiKey) {
      throw new LLMAuthenticationError('openrouter');
    }

    this.client = new OpenAI({
      apiKey,
      baseURL: this.config.baseUrl,
      defaultHeaders: {
        'HTTP-Referer': 'https://github.com/asef', // Required by OpenRouter
        'X-Title': 'ASEF - Autonomous Software Evolution Framework',
      },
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
        throw new LLMResponseError('No completion choice returned', 'openrouter', response);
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
      // Make a minimal request to check availability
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
      // OpenRouter has a models endpoint
      const response = await fetch(`${this.config.baseUrl}/models`, {
        headers: {
          Authorization: `Bearer ${this.config.apiKey || process.env['OPENROUTER_API_KEY']}`,
        },
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch models: ${response.status}`);
      }

      const data = (await response.json()) as { data: Array<{ id: string }> };
      return data.data.map((m) => m.id);
    } catch {
      // Return some common models as fallback
      return [
        'anthropic/claude-3-opus',
        'anthropic/claude-3-sonnet',
        'anthropic/claude-3-haiku',
        'anthropic/claude-sonnet-4',
        'openai/gpt-4-turbo',
        'openai/gpt-4o',
        'openai/gpt-4o-mini',
        'google/gemini-pro',
        'meta-llama/llama-3-70b-instruct',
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
        throw new LLMAuthenticationError('openrouter');
      }

      if (status === 429) {
        // Try to extract retry-after from headers
        const retryAfter = error.headers?.['retry-after'];
        throw new LLMRateLimitError(
          'openrouter',
          retryAfter ? parseInt(retryAfter, 10) : undefined
        );
      }

      if (status === 408 || message.includes('timeout')) {
        throw new LLMTimeoutError('openrouter', this.config.timeout || 120000);
      }

      throw new LLMResponseError(message, 'openrouter', {
        status,
        code: error.code,
      });
    }

    if (error instanceof Error) {
      if (error.message.includes('timeout')) {
        throw new LLMTimeoutError('openrouter', this.config.timeout || 120000);
      }
      throw new LLMError(error.message, 'PROVIDER_ERROR', { provider: 'openrouter' });
    }

    throw new LLMError(String(error), 'UNKNOWN_ERROR', { provider: 'openrouter' });
  }
}
