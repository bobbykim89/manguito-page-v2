/**
 * The two steps that rename `date` to `createdAt` in stored documents (see
 * scripts/migrate-created-at.ts for the CLI and the rollout order). Both take
 * a database handle so the tests can run them on a database of their own.
 */
import type mongoose from 'mongoose'

export const COLLECTIONS = ['posts', 'users', 'comments'] as const
export type CollectionName = (typeof COLLECTIONS)[number]
export type Counts = Record<CollectionName, number>

const DATE_INDEX = 'date_-1'

const perCollection = async (
  fn: (name: CollectionName) => Promise<number>,
): Promise<Counts> => {
  const counts = {} as Counts
  for (const name of COLLECTIONS) counts[name] = await fn(name)
  return counts
}

/**
 * Copies `date` into `createdAt` where `createdAt` is missing, keeping
 * `date`. Dry run: the docs that would change. Applied: the docs changed.
 */
export const runCopy = (
  db: mongoose.mongo.Db,
  opts: { apply: boolean },
): Promise<Counts> =>
  perCollection(async (name) => {
    const coll = db.collection(name)
    const filter = { createdAt: { $exists: false }, date: { $exists: true } }
    if (!opts.apply) return coll.countDocuments(filter)
    // a pipeline update, so the value is copied by the server as stored
    const res = await coll.updateMany(filter, [
      { $set: { createdAt: '$date' } },
    ])
    return res.modifiedCount
  })

export interface CleanupResult {
  /** Dry run: docs whose date would be removed. Applied: docs changed. */
  unset: Counts
  /** Docs with date but no createdAt; never touched. Non-zero: run copy first. */
  stranded: Counts
  /** Whether posts has a `date_-1` index (dry run) or it was dropped (applied). */
  dateIndex: boolean
}

/**
 * Removes `date` where `createdAt` exists, and drops the old `date_-1` index
 * on posts. A doc with `date` but no `createdAt` keeps its `date`.
 */
export const runCleanup = async (
  db: mongoose.mongo.Db,
  opts: { apply: boolean },
): Promise<CleanupResult> => {
  const stranded = await perCollection((name) =>
    db
      .collection(name)
      .countDocuments({
        date: { $exists: true },
        createdAt: { $exists: false },
      }),
  )
  const unset = await perCollection(async (name) => {
    const coll = db.collection(name)
    const filter = { date: { $exists: true }, createdAt: { $exists: true } }
    if (!opts.apply) return coll.countDocuments(filter)
    const res = await coll.updateMany(filter, { $unset: { date: '' } })
    return res.modifiedCount
  })
  const posts = db.collection('posts')
  // a collection that doesn't exist yet has no indexes
  const indexes = await posts.indexes().catch(() => [])
  const dateIndex = indexes.some((i) => i.name === DATE_INDEX)
  if (dateIndex && opts.apply) await posts.dropIndex(DATE_INDEX)
  return { unset, stranded, dateIndex }
}
