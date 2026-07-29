import sharp from "sharp";
import { AppError } from "../lib/errors.js";
import type { SettingsService } from "./settings.js";

export interface GeneratedImage {
  bytes: Uint8Array;
  provider: string;
  model: string;
  width: number;
  height: number;
}

export class ImageGenerationService {
  constructor(
    private readonly settings: SettingsService,
    private readonly mockMode: boolean
  ) {}

  async generate(
    userId: string,
    prompt: string,
    width: number,
    height: number
  ): Promise<GeneratedImage> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const bytes = this.mockMode
          ? await mockPng(width, height)
          : await this.callProvider(userId, prompt, width, height);
        const metadata = await sharp(bytes).metadata();
        if (metadata.width !== width || metadata.height !== height) {
          throw new AppError({
            code: "IMAGE_SIZE_MISMATCH",
            message: `生成图片尺寸为 ${metadata.width ?? 0}x${metadata.height ?? 0}，需要 ${width}x${height}`,
            retryable: attempt === 1
          });
        }
        return {
          bytes,
          provider: "volcengine",
          model: this.model(userId),
          width,
          height
        };
      } catch (error) {
        lastError = error;
        if (attempt === 1)
          await new Promise((resolve) => setTimeout(resolve, this.mockMode ? 1 : 800));
      }
    }
    if (lastError instanceof AppError) throw lastError;
    throw new AppError({
      code: "IMAGE_GENERATION_FAILED",
      message: "生图重试后仍然失败",
      retryable: true
    });
  }

  async test(userId: string): Promise<{ ok: boolean; model: string; latency_ms: number }> {
    const started = Date.now();
    const result = await this.generate(userId, "简洁的中文知识卡片，不含人物", 512, 512);
    return {
      ok: result.bytes.byteLength > 0,
      model: result.model,
      latency_ms: Date.now() - started
    };
  }

  private model(userId: string): string {
    return this.settings.get(userId, "image", "model", "doubao-seedream-5-0-260128");
  }

  // 已配置的生图服务商：ark-standard（火山方舟标准版）或 ark-agent-plan（方舟 Agent Plan）。
  // 不同服务商的 size 档位大小写要求不同，故在此集中读取。
  private provider(userId: string): string {
    return this.settings.get(userId, "image", "provider", "ark-standard");
  }

  private async callProvider(
    userId: string,
    prompt: string,
    width: number,
    height: number
  ): Promise<Uint8Array> {
    const apiKey = this.settings.get(userId, "image", "api_key", "");
    if (!apiKey)
      throw new AppError({
        code: "IMAGE_NOT_CONFIGURED",
        message: "尚未配置 AI 生图 API Key",
        action: "请到设置页完成 AI 生图配置。",
        statusCode: 400
      });
    const baseUrl = this.settings.get(
      userId,
      "image",
      "base_url",
      "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    );
    const model = this.model(userId);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 180_000);
    try {
      const response = await fetch(resolveImageEndpoint(baseUrl), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          prompt,
          size: pickSizeTier(width, height, this.provider(userId)),
          watermark: false,
          output_format: "png"
        }),
        signal: controller.signal
      });
      if (!response.ok) {
        const detail = await readUpstreamError(response);
        throw new AppError({
          code: response.status === 429 ? "IMAGE_RATE_LIMIT" : "IMAGE_HTTP_ERROR",
          message: `生图服务请求失败（${response.status}）${detail}`,
          retryable: response.status === 429 || response.status >= 500
        });
      }
      const result = (await response.json()) as {
        data?: Array<{ url?: string; b64_json?: string }>;
      };
      const image = result.data?.[0];
      if (image?.b64_json) return resizeTo(Buffer.from(image.b64_json, "base64"), width, height);
      if (!image?.url)
        throw new AppError({
          code: "IMAGE_EMPTY_RESPONSE",
          message: "生图服务没有返回图片",
          retryable: true
        });
      const url = new URL(image.url);
      if (url.protocol !== "https:")
        throw new AppError({
          code: "IMAGE_DOWNLOAD_BLOCKED",
          message: "生图结果必须使用 HTTPS 下载",
          statusCode: 502
        });
      const download = await fetch(url, { signal: controller.signal });
      if (!download.ok)
        throw new AppError({
          code: "IMAGE_DOWNLOAD_FAILED",
          message: "无法下载生成的图片",
          retryable: true
        });
      const length = Number(download.headers.get("content-length") ?? 0);
      if (length > 25 * 1024 * 1024)
        throw new AppError({
          code: "IMAGE_TOO_LARGE",
          message: "生成图片超过 25MB",
          statusCode: 502
        });
      const bytes = new Uint8Array(await download.arrayBuffer());
      if (bytes.byteLength > 25 * 1024 * 1024)
        throw new AppError({
          code: "IMAGE_TOO_LARGE",
          message: "生成图片超过 25MB",
          statusCode: 502
        });
      return resizeTo(bytes, width, height);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError({
        code: "IMAGE_NETWORK_ERROR",
        message: "无法连接生图服务",
        retryable: true
      });
    } finally {
      clearTimeout(timeout);
    }
  }
}

// base_url 既支持填完整端点（新配置 / Agent Plan），也兼容早期只填方舟根域名的旧配置。
// 已包含 /images/generations 的按原样使用；否则补上标准版路径。
export function resolveImageEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/images/generations")) return clean;
  return `${clean}/api/v3/images/generations`;
}

// Seedream 的 size 用档位而非像素值最稳：避免目标像素落不进任何档位（如测试的 512x512 太小会被拒）。
// 标准版仅接受小写 '2k'/'3k'/'4k'；方舟 Agent Plan 官方示例使用大写 '2K'/'3K'/'4K'。
// 生成后由 resizeTo 裁到项目要求的精确尺寸。
export function pickSizeTier(width: number, height: number, provider: string): string {
  const area = width * height;
  let tier: string;
  if (area >= 8_000_000) tier = "4k";
  else if (area >= 4_000_000) tier = "3k";
  else tier = "2k";
  return provider === "ark-agent-plan" ? tier.toUpperCase() : tier;
}

async function resizeTo(bytes: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  return sharp(bytes).resize(width, height, { fit: "cover", position: "centre" }).png().toBuffer();
}

async function readUpstreamError(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return "";
    let code = "";
    let message = "";
    try {
      const parsed = JSON.parse(text) as { error?: { code?: string; message?: string } };
      code = parsed.error?.code ?? "";
      message = parsed.error?.message ?? "";
    } catch {
      message = text.slice(0, 200);
    }
    const summary = [code, message].filter(Boolean).join("：");
    return summary ? `（${summary}）` : "";
  } catch {
    return "";
  }
}

async function mockPng(width: number, height: number): Promise<Uint8Array> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#eef6ff"/><stop offset="1" stop-color="#dff3e8"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${Math.round(width * 0.22)}" cy="${Math.round(height * 0.45)}" r="${Math.round(height * 0.18)}" fill="#1677ff" opacity=".22"/><rect x="${Math.round(width * 0.42)}" y="${Math.round(height * 0.25)}" width="${Math.round(width * 0.38)}" height="${Math.round(height * 0.5)}" rx="${Math.round(height * 0.04)}" fill="#ffffff" opacity=".75"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
