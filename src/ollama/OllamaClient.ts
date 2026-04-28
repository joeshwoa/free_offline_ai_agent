import * as http from 'http';
import { URL } from 'url';

export interface OllamaModel {
  name: string;
  modified_at: string;
  size: number;
  digest: string;
}

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: string[]; // base64 encoded
}

export interface ChatRequest {
  model: string;
  messages: Message[];
  stream?: boolean;
  options?: Record<string, any>;
  tools?: any[]; // for function calling support if model supports it
}

export class OllamaClient {
  private baseUrl: string;

  constructor(baseUrl: string = 'http://127.0.0.1:11434') {
    this.baseUrl = baseUrl;
  }

  public async isRunning(): Promise<boolean> {
    try {
      await this.get('/api/tags');
      return true;
    } catch {
      return false;
    }
  }

  public async listModels(): Promise<OllamaModel[]> {
    const response: any = await this.get('/api/tags');
    return response.models || [];
  }

  public async pullModel(model: string, onProgress?: (status: any) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const u = new URL(this.baseUrl + '/api/pull');
      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
        (res) => {
          if (res.statusCode !== 200) {
            reject(new Error(`Failed to pull model: ${res.statusCode}`));
            return;
          }

          res.on('data', (chunk) => {
            if (!onProgress) return;
            const lines = chunk.toString().split('\n');
            for (const line of lines) {
              if (!line.trim()) continue;
              try {
                onProgress(JSON.parse(line));
              } catch {
                // ignore partial JSON lines
              }
            }
          });

          res.on('end', () => resolve());
        }
      );

      req.on('error', reject);
      req.write(JSON.stringify({ name: model }));
      req.end();
    });
  }

  public async deleteModel(model: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const u = new URL(this.baseUrl + '/api/delete');
      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname,
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
        },
        (res) => {
          if (res.statusCode === 200) resolve();
          else reject(new Error(`Failed to delete model: ${res.statusCode}`));
        }
      );

      req.on('error', reject);
      req.write(JSON.stringify({ name: model }));
      req.end();
    });
  }

  private get(path: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const u = new URL(this.baseUrl + path);
      const req = http.get(u, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode === 200) {
            try {
              resolve(JSON.parse(data));
            } catch (e) {
              reject(e);
            }
          } else {
            reject(new Error(`Request failed with status ${res.statusCode}`));
          }
        });
      });
      req.on('error', reject);
    });
  }

  public async chat(
    model: string,
    messages: any[],
    onChunk: (chunk: string) => void,
    opts?: { temperature?: number; signal?: AbortSignal }
  ): Promise<{ content: string; doneReason: string }> {
    return new Promise((resolve, reject) => {
      const u = new URL(this.baseUrl + '/api/chat');

      let fullResponse = '';
      let doneReason = 'stop';

      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Node supports AbortSignal on request options in modern versions,
          // but to be safe we also handle abort manually below.
          signal: opts?.signal as any,
        } as any,
        (res) => {
          if (res.statusCode !== 200) {
            reject(new Error(`Failed to chat: ${res.statusCode}`));
            return;
          }

          res.on('data', (chunk) => {
            const lines = chunk.toString().split('\n');
            for (const line of lines) {
              if (!line.trim()) continue;
              try {
                const json = JSON.parse(line);

                const content = json?.message?.content;
                if (typeof content === 'string' && content.length) {
                  fullResponse += content;
                  onChunk(content);
                }

                if (json?.done) {
                  doneReason = json?.done_reason ?? doneReason;
                }
              } catch {
                // ignore partial JSON line
              }
            }
          });

          res.on('end', () => resolve({ content: fullResponse, doneReason }));
        }
      );

      // Manual abort fallback
      if (opts?.signal) {
        const onAbort = () => {
          try {
            req.destroy(new Error('aborted'));
          } catch { }
        };
        if (opts.signal.aborted) onAbort();
        else opts.signal.addEventListener('abort', onAbort, { once: true });
      }

      req.on('error', (err) => {
        // normalize abort error
        if ((err as any)?.message === 'aborted') reject(new Error('Request aborted'));
        else reject(err);
      });

      req.write(
        JSON.stringify({
          model,
          messages,
          stream: true,
          options: { temperature: opts?.temperature ?? 0.2 },
        })
      );
      req.end();
    });
  }
}
