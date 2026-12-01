export class ForbiddenError extends Error {
  constructor(public readonly permission: string, message = "You don't have access to this.") {
    super(message);
    this.name = "ForbiddenError";
  }
}
export class UnauthenticatedError extends Error {
  constructor() {
    super("Please sign in.");
    this.name = "UnauthenticatedError";
  }
}
