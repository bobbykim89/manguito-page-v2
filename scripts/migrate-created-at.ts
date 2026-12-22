/**
 * Renames `date` to `createdAt` on posts, users and comments, in two steps
 * so the live site never reads a missing field:
 *
 *   node --env-file=<env file> scripts/migrate-created-at.ts copy [--apply]
 *   node --env-file=<env file> scripts/migrate-created-at.ts cleanup [--apply]
 *
 * `copy` sets createdAt from date where createdAt is missing and keeps date,
 * so code reading either field works. `cleanup` removes date where createdAt
 * is set and drops the old `date_-1` index on posts.
 *
 * Rollout: copy on each database right before merging the rename; merge and
 * let it deploy; copy again as soon as the deploy is live (for documents the
 * old version created in between); cleanup once the new version has proved
 * itself. Don't create posts between the two copies: until the second one, a
 * post the old version wrote has no createdAt, so the new version shows its
 * date (the schema default reads date) but sorts it after every other post.
 * Rolling back to the old version before cleanup shows posts the new version
 * created with their request time and last in the list.
 *
 * Without --apply nothing is written: it prints what would change. It prints
 * collection names and counts only, never document values. Exits 1 when
 * cleanup finds documents with date but no createdAt (run copy first), 2 on
 * a bad argument. The connection comes from the same variables as the app
 * (resolveMongoUrl), or from NUXT_MONGO_URI when set.
 */
import mongoose from 'mongoose'
import { resolveMongoUrl } from '../server/utils/mongoUrl.util.ts'
import {
  COLLECTIONS,
  type Counts,
  runCleanup,
  runCopy,
} from './createdAtMigration.ts'

const step = process.argv[2]
const apply = process.argv.includes('--apply')

if (step !== 'copy' && step !== 'cleanup') {
  console.error(
    'Usage: node --env-file=<env file> scripts/migrate-created-at.ts <copy|cleanup> [--apply]',
  )
  process.exit(2)
}

const printCounts = (label: string, counts: Counts) => {
  for (const name of COLLECTIONS)
    console.log(`  ${name}: ${counts[name]} ${label}`)
}

let exitCode = 0

const main = async () => {
  const url = resolveMongoUrl({
    mongoUri: process.env.NUXT_MONGO_URI,
    workBranch: process.env.WORK_BRANCH,
    mongoId: process.env.MONGO_ADMIN_ID,
    mongoPw: process.env.MONGO_ADMIN_PW,
    mongoClusterName: process.env.MONGO_CLUSTER_NAME,
    mongoUrl: process.env.MONGO_URL,
    mongoDBName: process.env.MONGO_DB_NAME,
  })
  const conn = await mongoose.connect(url)
  const db = conn.connection.db!
  console.log(`${apply ? 'APPLYING' : 'DRY RUN (nothing written)'}: ${step}`)

  if (step === 'copy') {
    const counts = await runCopy(db, { apply })
    printCounts(
      apply ? 'docs given createdAt' : 'docs would get createdAt',
      counts,
    )
    return
  }

  const { unset, stranded, dateIndex } = await runCleanup(db, { apply })
  printCounts(
    apply ? 'docs had date removed' : 'docs would have date removed',
    unset,
  )
  console.log(
    `  posts index date_-1: ${
      dateIndex
        ? apply
          ? 'dropped'
          : 'present, would be dropped'
        : 'not present'
    }`,
  )
  if (COLLECTIONS.some((name) => stranded[name] > 0)) {
    printCounts('docs have date but no createdAt (left as they are)', stranded)
    console.log('Run copy first, then cleanup again.')
    exitCode = 1
  }
}

main()
  .catch((err: unknown) => {
    console.error('Migration failed:', err instanceof Error ? err.message : err)
    exitCode = exitCode || 1
  })
  .finally(async () => {
    await mongoose.disconnect()
    process.exit(exitCode)
  })
