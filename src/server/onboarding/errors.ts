export class OnboardingError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "OnboardingError";
    this.status = status;
    this.code = code;
  }
}
