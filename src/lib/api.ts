export interface ApiFailure {
  code: string;
  message: string;
  field?: string;
}

export class ApiError extends Error {
  code: string;
  status: number;
  field?: string;

  constructor(status: number, failure: ApiFailure) {
    super(failure.message);
    this.name = 'ApiError';
    this.code = failure.code;
    this.status = status;
    this.field = failure.field;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  json?: unknown;
  signal?: AbortSignal;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', json, signal } = options;
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      signal,
      credentials: 'same-origin',
      headers: json === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, {
      code: 'network',
      message: 'We could not reach the AAGAAZ server. Check your connection and try again.',
    });
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const body = payload as { error?: ApiFailure } | null;
    throw new ApiError(
      response.status,
      body?.error ?? {
        code: 'server_error',
        message:
          response.status >= 500
            ? 'The server ran into a problem. Please try again in a moment.'
            : 'That request could not be completed.',
      },
    );
  }

  if (payload === null) {
    throw new ApiError(response.status, {
      code: 'bad_response',
      message: 'The server returned an unexpected response. Please try again.',
    });
  }
  return payload as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please try again.';
}
