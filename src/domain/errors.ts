/** API契約のエラー。応答は error{code,message,retryable,traceId}。 */
export type ErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "validation"
  | "budget_exceeded"
  | "rate_limited"
  | "not_configured"
  | "held"
  | "internal";

const STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  validation: 422,
  budget_exceeded: 429,
  rate_limited: 429,
  not_configured: 503,
  held: 409,
  internal: 500,
};

export class OrbitError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public retryable = false,
    public details?: unknown,
  ) {
    super(message);
    this.name = "OrbitError";
  }
  get status(): number {
    return STATUS[this.code];
  }
}

export const fail = (code: ErrorCode, message: string, details?: unknown): never => {
  throw new OrbitError(code, message, code === "rate_limited", details);
};
