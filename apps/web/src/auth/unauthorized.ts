type UnauthorizedHandler = () => void;

let handler: UnauthorizedHandler | null = null;
let notified = false;

export function setUnauthorizedHandler(next: UnauthorizedHandler | null) {
  handler = next;
  notified = false;
}

/** Fire at most once per handler registration (avoids 401 storms). */
export function notifyUnauthorized() {
  if (!handler || notified) {
    return;
  }
  notified = true;
  handler();
}

export function resetUnauthorizedForTests() {
  handler = null;
  notified = false;
}
