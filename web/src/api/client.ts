export interface ApiError {
  error: { code: string; message: string; action?: string; retryable?: boolean };
}

function csrfToken(): string {
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((item) => item.startsWith("csrf="))
      ?.split("=")[1] ?? ""
  );
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData))
    headers.set("content-type", "application/json");
  if (init.method && !["GET", "HEAD"].includes(init.method.toUpperCase()))
    headers.set("x-csrf-token", csrfToken());
  const response = await fetch(path, { ...init, headers, credentials: "include" });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({
      error: { message: `请求失败（${response.status}）`, code: "HTTP_ERROR" }
    }))) as ApiError;
    throw Object.assign(new Error(body.error.message), body.error);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const post = <T>(path: string, body: unknown = {}) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body) });
export const patch = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export const put = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "PUT", body: JSON.stringify(body) });
export const del = <T>(path: string, body: unknown = {}) =>
  api<T>(path, { method: "DELETE", body: JSON.stringify(body) });

export function assetUrl(projectId: string, path: string): string {
  return `/assets/${projectId}/${path.split("/").map(encodeURIComponent).join("/")}`;
}
