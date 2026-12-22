/**
 * The `createdAt` default for posts, users and comments. A document the old
 * version wrote has only `date` until `scripts/migrate-created-at.ts copy`
 * runs again after the deploy; read it from there instead of answering now.
 * Once `cleanup` has removed every `date`, this is plain `Date.now`.
 */
export function createdAtDefault(this: { get(path: string): unknown }): Date {
  const date = this.get?.('date')
  return date instanceof Date ? date : new Date()
}
