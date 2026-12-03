import type { ErrorHandler } from "hono";
import { HttpError } from "../lib/http-error";

export const errorHandler: ErrorHandler = (error, context) => {
  if (error instanceof HttpError) {
    return context.json(
      {
        error: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
      error.status as 400 | 404 | 409 | 500,
    );
  }

  console.error(error);
  return context.json({ error: "Internal server error" }, 500);
};
