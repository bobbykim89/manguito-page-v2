# Rename `date` to `createdAt` (posts, users, comments)

## Intent

Posts and users store their creation time as `date` next to `updatedAt`; comments store it as `date` alone. Rename `date` to `createdAt` on all three so the names are consistent, keeping every existing document's timestamp exactly as it is.

- **Goals:** the field is `createdAt` everywhere: in the Mongoose schemas, the stored documents, the API responses, the client and the tests. Every existing timestamp is carried over unchanged.
- **Non-goals:** comments don't gain an `updatedAt`. There's no switch to Mongoose's `timestamps` option: it would bump `updatedAt` on saves that leave it alone today (role, password, token version) and add it to comments. Old users and posts without `updatedAt` aren't backfilled.
- **Anti-goals:** a live site that shows today's date on old posts, or a grid in the wrong order, at any point during the rollout. Any write to dev or production without the owner's go-ahead.

## Constraints

- Only the schema changes in code; the data lives in three databases (local Docker, dev, production), and a document without `createdAt` would get the schema default (`Date.now`) on hydration.
- The deploy isn't atomic with the migration: old and new code each run against the same database for a while.
- `.lean()` reads skip defaults (CLAUDE.md, Database), so a doc missing the field answers without it.

## Approaches

- **A. Copy first, clean up later (picked).** Step 1 copies `date` into `createdAt` where `createdAt` is missing and keeps `date`; run before merging, so old code (reads `date`) and new code (reads `createdAt`) both work; run again after the deploy to catch documents the old code created in between. Step 2, run later, unsets `date` and drops the old index. Trades a second run and a period with both fields for no window of wrong dates.
- **B. One `$rename` at deploy time.** Simpler, but for minutes the live code is missing its field: old posts show today's date and the grid order is off.
- **C. Keep `date` stored and alias it as `createdAt` in code.** No migration, but the database stays inconsistent, which is what the owner wants fixed.

The owner picked A.

## Design

**Code.** In `post.model.ts`, `user.model.ts` and `comment.model.ts`, `date` becomes `createdAt` (same `Date`, `default: Date.now`), and the post index becomes `{ createdAt: -1 }`. Everything that reads `date` follows:

- the post controller's sorts and neighbours
- `postCursor.util.ts` (the cursor format `<epoch ms>_<id>` doesn't change, so cursors already held by browsers keep working)
- the comment populate select
- `shared/types/model-dto.types.ts`
- the `<LocalDate :datetime>` bindings in `ContentBlock.vue`, `CommentItem.vue`, `admin/posts.vue` and `admin/comments.vue`
- `scripts/check-db.ts`'s defaults list
- `test/api/indexes.test.ts` and the test fixtures

**Migration script** (`scripts/migrate-created-at.ts`, run like `check-db.ts` with `node --env-file=<file>`, the same `resolveMongoUrl` connection):

- `copy`: on `posts`, `users` and `comments`, `updateMany({ createdAt: { $exists: false }, date: { $exists: true } }, [{ $set: { createdAt: '$date' } }])`. Idempotent; documents with neither field are left alone (they get the default on hydration, as today).
- `cleanup`: `$unset` `date` only where `createdAt` exists, and drop the `date_-1` index on `posts` if present. `autoIndex` builds `createdAt_-1` on the first request after the deploy.
- Without `--apply` it only prints counts (how many documents each step would change, per collection); it prints ids and counts only, never names or emails. Exits non-zero if `cleanup` finds a document with `date` but no `createdAt`.

**Rollout** (the owner runs or approves each remote step):

1. `copy --apply` on local, dev and production.
2. Merge; Vercel deploys.
3. `copy --apply` again on dev and production.
4. Once the owner is happy with the new version: `cleanup --apply` on each database.

**CLAUDE.md:** the Database index list (`posts.createdAt`), Post paging ordering (`createdAt`, then `_id`), and a row for the migration script in the Commands table.

## Left to the builder

- Test the two steps against the in-memory MongoDB (`test/api/`): copy keeps the exact value and is idempotent; cleanup never removes `date` from a doc without `createdAt`; the index is dropped. The functions take a database handle so the test can call them directly.
- Exact CLI shape (`copy` / `cleanup` as the first argument, `--apply` flag) and the wording of its output.
