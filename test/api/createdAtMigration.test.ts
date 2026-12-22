import mongoose from 'mongoose'
import { beforeEach, describe, expect, it } from 'vitest'
import { runCleanup, runCopy } from '../../scripts/createdAtMigration.ts'
import { db } from '../utils/db'

type Raw = Record<string, unknown>

// a database of its own on the test server, so the app's data is untouched
let mdb: mongoose.mongo.Db
beforeEach(async () => {
  mdb = (await db()).connection.useDb('created-at-migration').db!
  await mdb.dropDatabase()
})

const at = (iso: string) => new Date(iso)
const seedDateOnly = async (date = at('2020-05-06T07:08:09.123Z')) => {
  await mdb.collection('posts').insertOne({ content: 'p', date })
  await mdb.collection('users').insertOne({ name: 'u', date })
  await mdb.collection('comments').insertOne({ text: 'c', date })
}
const all = (coll: string) => mdb.collection<Raw>(coll).find({}).toArray()
const COLLS = ['posts', 'users', 'comments']

describe('runCopy', () => {
  it('copy dry run counts and writes nothing', async () => {
    await seedDateOnly()
    expect(await runCopy(mdb, { apply: false })).toEqual({
      posts: 1,
      users: 1,
      comments: 1,
    })
    for (const coll of COLLS) {
      for (const doc of await all(coll))
        expect(doc).not.toHaveProperty('createdAt')
    }
  })

  it('copy keeps the exact value and keeps date', async () => {
    await seedDateOnly(at('2020-05-06T07:08:09.123Z'))
    await runCopy(mdb, { apply: true })
    for (const coll of COLLS) {
      const [doc] = await all(coll)
      expect((doc!.createdAt as Date).toISOString()).toBe(
        '2020-05-06T07:08:09.123Z',
      )
      expect(doc).toHaveProperty('date')
    }
  })

  it('copy is idempotent and picks up late documents', async () => {
    await seedDateOnly()
    expect(await runCopy(mdb, { apply: true })).toEqual({
      posts: 1,
      users: 1,
      comments: 1,
    })
    expect(await runCopy(mdb, { apply: true })).toEqual({
      posts: 0,
      users: 0,
      comments: 0,
    })
    await mdb
      .collection('posts')
      .insertOne({ content: 'late', date: new Date() })
    expect(await runCopy(mdb, { apply: true })).toEqual({
      posts: 1,
      users: 0,
      comments: 0,
    })
  })

  it('copy never overwrites an existing createdAt', async () => {
    const b = at('2022-01-01T00:00:00.000Z')
    await mdb
      .collection('posts')
      .insertOne({ date: at('2020-01-01T00:00:00.000Z'), createdAt: b })
    expect((await runCopy(mdb, { apply: true })).posts).toBe(0)
    const [doc] = await all('posts')
    expect((doc!.createdAt as Date).toISOString()).toBe(b.toISOString())
  })

  it('documents with neither field are left alone', async () => {
    await mdb.collection('posts').insertOne({ content: 'bare' })
    await runCopy(mdb, { apply: true })
    const result = await runCleanup(mdb, { apply: true })
    expect(result.stranded.posts).toBe(0)
    const [doc] = await all('posts')
    expect(doc).not.toHaveProperty('createdAt')
    expect(doc).not.toHaveProperty('date')
  })
})

describe('runCleanup', () => {
  it('cleanup removes date only where createdAt exists', async () => {
    const created = at('2021-03-04T05:06:07.008Z')
    const both = await mdb
      .collection('posts')
      .insertOne({ date: created, createdAt: created })
    const dateOnly = await mdb
      .collection('posts')
      .insertOne({ date: at('2020-01-01T00:00:00.000Z') })

    const dry = await runCleanup(mdb, { apply: false })
    expect(dry.unset.posts).toBe(1)
    expect(dry.stranded.posts).toBe(1)
    expect(
      await mdb.collection('posts').countDocuments({ date: { $exists: true } }),
    ).toBe(2)

    const applied = await runCleanup(mdb, { apply: true })
    expect(applied.unset.posts).toBe(1)
    const first = await mdb
      .collection<Raw>('posts')
      .findOne({ _id: both.insertedId })
    expect(first).not.toHaveProperty('date')
    expect((first!.createdAt as Date).toISOString()).toBe(created.toISOString())
    const second = await mdb
      .collection<Raw>('posts')
      .findOne({ _id: dateOnly.insertedId })
    expect(second).toHaveProperty('date')
  })

  it('cleanup drops the old index and is safe to repeat', async () => {
    const posts = mdb.collection('posts')
    await posts.createIndex({ date: -1 })
    const names = async () => (await posts.indexes()).map((i) => i.name)

    expect((await runCleanup(mdb, { apply: false })).dateIndex).toBe(true)
    expect(await names()).toContain('date_-1')

    expect((await runCleanup(mdb, { apply: true })).dateIndex).toBe(true)
    expect(await names()).not.toContain('date_-1')

    expect((await runCleanup(mdb, { apply: true })).dateIndex).toBe(false)
  })
})
