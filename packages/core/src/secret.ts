const REDACTED = "[redacted]";

/**
 * Holds a credential so that it can't leak by accident: printing, logging, string interpolation and
 * JSON all show "[redacted]". Read the value with `reveal()` at the one place that sends it.
 */
export class Secret<T = string> {
  readonly #value: T;

  constructor(value: T) {
    this.#value = value;
  }

  reveal(): T {
    return this.#value;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return REDACTED;
  }
}

export { REDACTED };
