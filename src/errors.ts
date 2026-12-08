/**
 * A mistake the user can fix: a wrong name, a missing folder, a bad argument.
 * The command prints its message without a stack trace and exits with `code`.
 */
export class UserError extends Error {
  readonly code: number

  constructor(message: string, code = 2) {
    super(message)
    this.name = 'UserError'
    this.code = code
  }
}
