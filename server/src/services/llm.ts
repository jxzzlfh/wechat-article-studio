import { AppError } from "../lib/errors.js";
import type { SettingsService } from "./settings.js";

export class LlmService {
  constructor(
    private readonly settings: SettingsService,
    private readonly mockMode: boolean
  ) {}

  async json<T>(userId: string, prompt: string, mockValue: T): Promise<T> {
    if (this.mockMode) return structuredClone(mockValue);
    const text = await this.complete(userId, prompt, true);
    try {
      const match = text.match(/\{[\s\S]*\}/);
      if (!match) throw new Error("没有 JSON 对象");
      return JSON.parse(match[0]) as T;
    } catch (cause) {
      throw new AppError({
        code: "LLM_INVALID_JSON",
        message: "写作模型返回了无法解析的结构化结果",
        action: "请重试当前步骤，或在设置页更换更擅长 JSON 输出的模型。",
        retryable: true,
        details: { cause: cause instanceof Error ? cause.message : "unknown" }
      });
    }
  }

  async text(userId: string, prompt: string, mockValue: string): Promise<string> {
    if (this.mockMode) return mockValue;
    return this.complete(userId, prompt, false);
  }

  async test(userId: string): Promise<{ ok: boolean; model: string; latency_ms: number }> {
    const started = Date.now();
    const model = this.settings.get(userId, "llm", "model", "deepseek-v4-pro");
    await this.text(userId, "只回复：连接成功", "连接成功");
    return { ok: true, model, latency_ms: Date.now() - started };
  }

  private async complete(userId: string, prompt: string, jsonMode: boolean): Promise<string> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.completeOnce(userId, prompt, jsonMode);
      } catch (error) {
        lastError = error;
        if (!(error instanceof AppError) || !error.retryable || attempt === 1) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
    throw lastError;
  }

  private async completeOnce(userId: string, prompt: string, jsonMode: boolean): Promise<string> {
    const apiKey = this.settings.get(userId, "llm", "api_key", "");
    if (!apiKey)
      throw new AppError({
        code: "LLM_NOT_CONFIGURED",
        message: "尚未配置 AI 写作 API Key",
        action: "请到设置页完成 AI 写作模型配置。",
        statusCode: 400
      });
    const baseUrl = this.settings
      .get(userId, "llm", "base_url", "https://api.deepseek.com")
      .replace(/\/+$/, "");
    const model = this.settings.get(userId, "llm", "model", "deepseek-v4-pro");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120_000);
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: prompt }],
          temperature: 0.7,
          ...(jsonMode ? { response_format: { type: "json_object" } } : {})
        }),
        signal: controller.signal
      });
      if (!response.ok)
        throw new AppError({
          code: response.status === 429 ? "LLM_RATE_LIMIT" : "LLM_HTTP_ERROR",
          message: `写作模型请求失败（${response.status}）`,
          retryable: response.status === 429 || response.status >= 500,
          details: { status: response.status }
        });
      const result = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = result.choices?.[0]?.message?.content;
      if (!text)
        throw new AppError({
          code: "LLM_EMPTY_RESPONSE",
          message: "写作模型没有返回内容",
          retryable: true
        });
      return text;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError({
        code: "LLM_NETWORK_ERROR",
        message: "无法连接写作模型",
        action: "请检查 Base URL、网络和 API Key。",
        retryable: true
      });
    } finally {
      clearTimeout(timeout);
    }
  }
}
