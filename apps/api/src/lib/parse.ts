import { HttpError } from "./http-error";

export function parseOrThrow<T>(
  result: { success: true; data: T } | { success: false; error: unknown },
) {
  if (!result.success) {
    const error = result.error as {
      issues?: Array<{ path: PropertyKey[]; message: string }>;
    };

    throw new HttpError(400, "Validation failed", {
      issues: error.issues?.map((issue) => ({
        path: issue.path.map(String),
        message: issue.message,
      })),
    });
  }

  return result.data;
}
