/**
 * Ollama LLM Provider
 * Local model inference through Ollama
 */

import type {
  LLMProvider,
  LLMProviderConfig,
  LLMProviderType,
  CompletionRequest,
  CompletionResponse,
  StreamChunk,
  FinishReason,
} from '../types.js';
import { LLMError, LLMTimeoutError, LLMResponseError } from '../../core/errors.js';

const DEFAULT_BASE_URL = 'http://localhost:11434';
const DEFAULT_MODEL = 'llama3';

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface OllamaChatRequest {
  model: string;
  messages: OllamaMessage[];
  stream?: boolean;
  options?: {
    temperature?: number;
    num_predict?: number;
    stop?: string[];
  };
}

interface OllamaChatResponse {
  model: string;
  created_at: string;
  message: {
    role: string;
    content: string;
  };
  done: boolean;
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
}

interface OllamaModelList {
  models: Array<{
    name: string;
    modified_at: string;
    size: number;
  }>;
}

export class OllamaProvider implements LLMProvider {
  public readonly name: LLMProviderType = 'ollama';
  public readonly config: LLMProviderConfig;
  private readonly baseUrl: string;

  constructor(config: LLMProviderConfig) {
    this.config = {
      ...config,
      model: config.model || DEFAULT_MODEL,
    };
    this.baseUrl = config.baseUrl || DEFAULT_BASE_URL;
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const controller = new AbortController();
    const timeout = this.config.timeout || 120000;
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
      const ollamaRequest: OllamaChatRequest = {
        model: request.model || this.config.model,
        messages: request.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        stream: false,
        options: {
          temperature: request.temperature ?? this.config.temperature ?? 0.7,
          num_predict: request.maxTokens || this.config.maxTokens || 4096,
          stop: request.stopSequences,
        },
      };

      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(ollamaRequest),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        throw new LLMResponseError(`Ollama error: ${errorText}`, 'ollama', {
          status: response.status,
        });
      }

      const data = (await response.json()) as OllamaChatResponse;

      // Estimate tokens (Ollama provides some metrics)
      const promptTokens = data.prompt_eval_count || 0;
      const completionTokens = data.eval_count || 0;

      return {
        content: data.message.content,
        model: data.model,
        usage: {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
        },
        finishReason: 'stop' as FinishReason,
      };
    } catch (error) {
      clearTimeout(timeoutId);

      if (error instanceof Error && error.name === 'AbortError') {
        throw new LLMTimeoutError('ollama', timeout);
      }

      throw this.handleError(error);
    }
  }

  async *stream(request: CompletionRequest): AsyncIterable<StreamChunk> {
    const controller = new AbortController();
    const timeout = this.config.timeout || 120000;
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
      const ollamaRequest: OllamaChatRequest = {
        model: request.model || this.config.model,
        messages: request.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        stream: true,
        options: {
          temperature: request.temperature ?? this.config.temperature ?? 0.7,
          num_predict: request.maxTokens || this.config.maxTokens || 4096,
          stop: request.stopSequences,
        },
      };

      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(ollamaRequest),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        throw new LLMResponseError(`Ollama error: ${errorText}`, 'ollama', {
          status: response.status,
        });
      }

      if (!response.body) {
        throw new LLMResponseError('No response body', 'ollama');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const text = decoder.decode(value);
        const lines = text.split('\n').filter((line) => line.trim());

        for (const line of lines) {
          try {
            const data = JSON.parse(line) as OllamaChatResponse;
            yield {
              content: data.message.content,
              done: data.done,
              finishReason: data.done ? 'stop' : undefined,
            };
          } catch {
            // Skip malformed JSON lines
            continue;
          }
        }
      }
    } catch (error) {
      clearTimeout(timeoutId);

      if (error instanceof Error && error.name === 'AbortError') {
        throw new LLMTimeoutError('ollama', timeout);
      }

      throw this.handleError(error);
    }
  }

  async isAvailable(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, {
        method: 'GET',
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async listModels(): Promise<string[]> {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, {
        method: 'GET',
      });

      if (!response.ok) {
        throw new Error('Failed to fetch models');
      }

      const data = (await response.json()) as OllamaModelList;
      return data.models.map((m) => m.name);
    } catch {
      // Return some common models as fallback
      return [
        'llama3',
        'llama3:70b',
        'codellama',
        'mistral',
        'mixtral',
        'phi3',
      ];
    }
  }

  private handleError(error: unknown): never {
    if (error instanceof LLMError) {
      throw error;
    }

    if (error instanceof TypeError && error.message.includes('fetch')) {
      throw new LLMError(
        'Failed to connect to Ollama. Is it running?',
        'CONNECTION_ERROR',
        { provider: 'ollama', baseUrl: this.baseUrl }
      );
    }

    if (error instanceof Error) {
      throw new LLMError(error.message, 'PROVIDER_ERROR', { provider: 'ollama' });
    }

    throw new LLMError(String(error), 'UNKNOWN_ERROR', { provider: 'ollama' });
  }
}
