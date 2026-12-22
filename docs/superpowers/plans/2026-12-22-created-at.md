# Rename `date` to `createdAt` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Posts, users and comments store and serve their creation time as `createdAt` instead of `date`, with every existing timestamp carried over unchanged.

**Architecture:** A migration module (`scripts/createdAtMigration.ts`) with a thin CLI (`scripts/migrate-created-at.ts`) copies `date` into `createdAt` (step `copy`) and later removes `date` and its index (step `cleanup`). Separately, the schemas, server, shared types, client and tests switch from `date` to `createdAt` in one commit, since typecheck ties them together.

**Tech Stack:** Mongoose 9 / MongoDB driver, Node 24 type stripping for scripts, Vitest (`api` project against mongodb-memory-server).

**Spec:** `docs/superpowers/specs/2026-12-22-created-at-design.md`

## Global Constraints

- The field name is `createdAt` (type `Date`, `default: Date.now`) on `post`, `user` and `comment`; comments gain no `updatedAt`; no Mongoose `timestamps` option.
- The post index is `{ createdAt: -1 }`; the cursor format stays `<epoch ms>_<id>`.
- `copy` sets `createdAt` from `date` only where `createdAt` is missing and `date` exists; it never removes `date`.
- `cleanup` unsets `date` only where `createdAt` exists, and drops the `date_-1` index on `posts` if present.
- Without `--apply`, nothing is written. Output is collection names and counts only, never document values.
- Scripts run with `node --env-file=<file>`: `.ts` import extensions, erasable TypeScript only (no enums, no parameter properties), the same `resolveMongoUrl` connection as `scripts/check-db.ts`.
- Never read `.env*`. Never run either step against dev or production (even without `--apply`) without the owner's go-ahead.

## Review Focus

- A document created by the old code after the first `copy` (has `date`, no `createdAt`): a second `copy` must pick it up. Pinned in Task 1 (`copy is idempotent and picks up late documents`).
- A document that already has `createdAt` (new code wrote it): `copy` must not overwrite it, even if `date` differs. Pinned in Task 1.
- A document with neither field: both steps leave it untouched and `cleanup` doesn't count it as stranded. Pinned in Task 1.
- `cleanup` run twice, or on a database that never had `date_-1` (a fresh local DB): it must not throw. Pinned in Task 1.
- The API answers `createdAt` with the stored value and no `date` key, for a post and for a comment's populated post. Pinned in Task 2.

---

### Task 1: Migration module and CLI

**Files:**

- Create: `scripts/createdAtMigration.ts`
- Create: `scripts/migrate-created-at.ts`
- Test: `test/api/createdAtMigration.test.ts`

**Interfaces:**

- Produces (in `scripts/createdAtMigration.ts`, importing only `mongoose`):
  ```ts
  export const COLLECTIONS = ['posts', 'users', 'comments'] as const
  export type CollectionName = (typeof COLLECTIONS)[number]
  export type Counts = Record<CollectionName, number>
  /** Dry run: docs that would get createdAt. Applied: docs modified. */
  export const runCopy: (
    db: mongoose.mongo.Db,
    opts: { apply: boolean },
  ) => Promise<Counts>
  export interface CleanupResult {
    /** Dry run: docs whose date would be removed. Applied: docs modified. */
    unset: Counts
    /** Docs with date but no createdAt; never touched. Non-zero means run copy first. */
    stranded: Counts
    /** Whether posts has a `date_-1` index (dry run) or it was dropped (applied). */
    dateIndex: boolean
  }
  export const runCleanup: (
    db: mongoose.mongo.Db,
    opts: { apply: boolean },
  ) => Promise<CleanupResult>
  ```
- CLI: `node --env-file=<file> scripts/migrate-created-at.ts <copy|cleanup> [--apply]`.

- [ ] **Step 1: Write the failing tests** in `test/api/createdAtMigration.test.ts`. Use a database of their own on the test server so the app's collections are untouched: `const mdb = (await db()).connection.useDb('created-at-migration').db!`, and drop it in `beforeEach` (`await mdb.dropDatabase()`). Seed raw documents with `insertOne`/`insertMany`. Tests:
  - `copy dry run counts and writes nothing`: seed one post, one user, one comment with `date` only. `runCopy(mdb, { apply: false })` resolves `{ posts: 1, users: 1, comments: 1 }`, and no document has `createdAt` afterwards.
  - `copy keeps the exact value and keeps date`: seed with `date: new Date('2020-05-06T07:08:09.123Z')`; after `runCopy(mdb, { apply: true })`, each document's `createdAt.toISOString()` is `'2020-05-06T07:08:09.123Z'` and `date` is still there.
  - `copy is idempotent and picks up late documents`: apply once (counts 1/1/1), then apply again (counts 0/0/0); insert one more post with `date` only; apply again → `{ posts: 1, users: 0, comments: 0 }`.
  - `copy never overwrites an existing createdAt`: a post with `date: A` and `createdAt: B` (A ≠ B) keeps `createdAt: B`, and the count for posts is 0.
  - `documents with neither field are left alone`: a post with neither field; after `runCopy` and `runCleanup` (both applied), it still has neither, and `stranded.posts` is 0.
  - `cleanup removes date only where createdAt exists`: one post with both fields, one with `date` only. Dry run: `unset.posts` 1, `stranded.posts` 1, nothing changes. Applied: the first has no `date` and its `createdAt` is unchanged, while the second still has its `date`.
  - `cleanup drops the old index and is safe to repeat`: create `{ date: -1 }` on `posts` (name `date_-1`). Dry run: `dateIndex` true, index still there. Applied: `dateIndex` true and the index is gone. Applied again: resolves with `dateIndex` false and no throw.

- [ ] **Step 2: Run the tests to verify they fail**

  Run: `SKIP_BUILD=1 pnpm vitest run --project api test/api/createdAtMigration.test.ts` (without `SKIP_BUILD` if there is no `.output` yet)
  Expected: FAIL, cannot resolve `../../scripts/createdAtMigration.ts`.

- [ ] **Step 3: Implement `runCopy` and `runCleanup`** in `scripts/createdAtMigration.ts`. `runCopy` uses the filter `{ createdAt: { $exists: false }, date: { $exists: true } }` per collection: `countDocuments` for a dry run, otherwise `updateMany(filter, [{ $set: { createdAt: '$date' } }])` (pipeline update, so the value is copied server-side) and its `modifiedCount`. `runCleanup` counts `stranded` with `{ date: { $exists: true }, createdAt: { $exists: false } }`, and unsets with the filter `{ date: { $exists: true }, createdAt: { $exists: true } }` and `{ $unset: { date: '' } }`. For the index, it looks for `date_-1` in `posts.indexes()`, treating a missing collection as no indexes (`.catch(() => [])`, as `test/api/indexes.test.ts` does), and drops it only when present and applying.

- [ ] **Step 4: Implement the CLI** `scripts/migrate-created-at.ts`. Write a header comment in the style of `scripts/check-db.ts` covering usage, the rollout order (copy → merge → copy again → cleanup later) and that it prints counts only. Connect like `check-db.ts`, using `resolveMongoUrl` with the same env variables. Read the step from `process.argv[2]`; anything other than `copy`/`cleanup` prints the usage and exits 2. For `--apply`, check `process.argv.includes('--apply')`. Print a `DRY RUN (nothing written)` or `APPLYING` line, then one line per collection with its count, then (cleanup) the index state. Exit 1 when `cleanup` finds any `stranded` document, with a message to run `copy` first; otherwise exit 0. Disconnect in `finally` as `check-db.ts` does.

- [ ] **Step 5: Run the tests to verify they pass**

  Run: `SKIP_BUILD=1 pnpm vitest run --project api test/api/createdAtMigration.test.ts`
  Expected: PASS, 7 tests.

- [ ] **Step 6: Check the CLI's argument handling with no database**

  Run: `node scripts/migrate-created-at.ts nope; echo "exit $?"`
  Expected: usage text and `exit 2`.

- [ ] **Step 7: Lint, format, commit**

  ```bash
  pnpm lint && pnpm format
  git add scripts/createdAtMigration.ts scripts/migrate-created-at.ts test/api/createdAtMigration.test.ts
  git commit -m "feat(scripts/): copy date to createdAt, then clean up date"
  ```

### Task 2: Switch the code from `date` to `createdAt`

**Files:**

- Modify: `shared/models/post.model.ts` (field, interface, index `{ createdAt: -1 }`, its comment)
- Modify: `shared/models/user.model.ts`, `shared/models/comment.model.ts` (field and interface)
- Modify: `shared/types/model-dto.types.ts:20` (`Pick<PostType, '_id' | 'createdAt' | 'updatedAt'>`)
- Modify: `server/utils/postCursor.util.ts` (filters on `createdAt`; `encodePostCursor` takes `{ createdAt: Date; _id }`; `decodePostCursor` returns `{ createdAt: Date; id }`; doc comments)
- Modify: `server/controller/post/post.controller.ts` (sorts at lines 55, 79–80 and 107, `olderThan`/`newerThan` arguments, doc comment at line 40)
- Modify: `server/controller/comment/comment.controller.ts:10` (`select: 'id createdAt updatedAt'`)
- Modify: `app/components/posts/ContentBlock.vue:55`, `app/pages/admin/posts.vue:61` (`post.createdAt`); `app/components/posts/CommentItem.vue:28`, `app/pages/admin/comments.vue:40` (`comment.createdAt`)
- Modify: `scripts/check-db.ts:210-212` (defaults list: `createdAt` instead of `date`)
- Modify test fixtures that store or mock `date`: `test/utils/content.ts`, `test/utils/auth.ts`, `test/pages/ssr.test.ts`, `test/pages/guards.test.ts`, `test/api/postPage.test.ts`, and the unit fixtures found by `grep -rn "date:" test/unit`. Keep `insertPosts`' option names (`date`, `sameDate`); only the stored field changes.
- Modify: `test/api/indexes.test.ts` (`{ createdAt: -1 }`)
- Modify: `CLAUDE.md`: Database (`posts.createdAt` in the index list), Post paging (`createdAt`, then `_id`), and a Commands row for `node --env-file=<env file> scripts/migrate-created-at.ts <copy|cleanup> [--apply]`. It renames `date` to `createdAt` in stored documents, copying first and cleaning up later; without `--apply` it only counts; ask before running it against dev or production.
- Test: `test/api/post.test.ts` (or `comment.test.ts` for the comment case)

**Interfaces:**

- Consumes: nothing from Task 1.
- Produces: `PostModel.createdAt`, `UserModel.createdAt`, `CommentModel.createdAt` (all `Date`); the cursor helpers' `createdAt` names above.

- [ ] **Step 1: Write the failing tests**
  - In `test/api/indexes.test.ts`, expect `{ createdAt: -1 }` on `posts` (both the polling condition and the assertion).
  - In `test/api/post.test.ts`, add `answers createdAt with the stored value and no date`: insert a post directly with `createdAt: new Date('2021-02-03T04:05:06.007Z')` (a raw `insertOne` like `insertPost`'s, after Step 3 renames that helper's field). `GET /api/post/:id` gives `data.post.createdAt === '2021-02-03T04:05:06.007Z'`, and `'date' in data.post` is false.
  - In `test/api/comment.test.ts`, add `a comment answers createdAt, as does its populated post`: insert a comment with `createdAt: X` on such a post. The comments list for that post gives the comment's `createdAt === X` with no `date` key, and the populated `post.createdAt` is the post's value.

- [ ] **Step 2: Run them to verify they fail**

  Run: `pnpm vitest run --project api test/api/indexes.test.ts test/api/post.test.ts test/api/comment.test.ts`
  Expected: FAIL. The index is `{ date: -1 }`, and `createdAt` comes back as the default (now), not the stored value.

- [ ] **Step 3: Rename everywhere listed under Files.** Then make sure nothing is left:

  Run: `grep -rnE "\bdate\b" app server shared test --include=*.ts --include=*.vue | grep -vE "LocalDate|updatedAt|toISOString|@param|// "`
  Expected: only prose, `insertPosts`' option names, and unrelated words. No field access, sort key, select or fixture key named `date`.

- [ ] **Step 4: Typecheck, then run the whole suite**

  Run: `pnpm typecheck && pnpm test`
  Expected: typecheck clean; every test passes, including the three from Step 1 and Task 1's.

- [ ] **Step 5: Exercise the UI against the local DB.** If Docker is available, run `pnpm db:local:up`, then `node --env-file=.env.local scripts/migrate-created-at.ts copy` (dry run, local only) and then with `--apply`. Then run `pnpm dev`: the grid, a post page (date under the photo), its comments, `/admin/posts` and `/admin/comments` show the original dates, not today's. If Docker isn't available, say so in the PR instead.

- [ ] **Step 6: Lint, format, commit**

  ```bash
  pnpm lint && pnpm format
  git add -A shared server app scripts/check-db.ts test CLAUDE.md
  git commit -m "refactor(shared/models/): rename date to createdAt on posts, users and comments"
  ```

### After the tasks

One fresh reviewer reads the whole branch against the spec, then open the PR. The PR body lists the rollout, which the owner runs or approves step by step:

1. `copy --apply` on dev and production, **before merging**.
2. Merge; Vercel deploys.
3. `copy --apply` again on dev and production.
4. Once the owner is happy with the new version: `cleanup --apply` on each database.
