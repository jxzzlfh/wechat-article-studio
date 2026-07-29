import type { FastifyReply } from "fastify";
import type { AppErrorShape } from "../types.js";

export class AppError extends Error {
  readonly code: string;
  readonly action: string | undefined;
  readonly retryable: boolean;
  readonly details: Record<string, unknown>;
  readonly statusCode: number;

  constructor(input: AppErrorShape) {
    super(input.message);
    this.name = "AppError";
    this.code = input.code;
    this.action = input.action;
    this.retryable = input.retryable ?? false;
    this.details = input.details ?? {};
    this.statusCode = input.statusCode ?? 400;
  }
}

export function sendError(reply: FastifyReply, error: unknown): void {
  const appError =
    error instanceof AppError
      ? error
      : new AppError({
          code: "INTERNAL_ERROR",
          message: "服务暂时无法完成这个操作",
          action: "请稍后重试；若持续失败，请查看服务日志中的 request_id。",
          statusCode: 500
        });
  void reply.status(appError.statusCode).send({
    error: {
      code: appError.code,
      message: appError.message,
      action: appError.action,
      retryable: appError.retryable,
      details: appError.details
    }
  });
}
