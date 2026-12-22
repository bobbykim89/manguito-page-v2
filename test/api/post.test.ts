import mongoose from 'mongoose'
import { beforeEach, describe, expect, it } from 'vitest'
import { api } from '../utils/api'
import { insertUser } from '../utils/auth'
import { clearContent, insertPost } from '../utils/content'
import { db } from '../utils/db'

beforeEach(clearContent)

describe('author fields', () => {
  it('lists posts without author emails', async () => {
    const { id } = await insertUser('MANAGER')
    await insertPost(id)
    const res = await api('GET', '/api/post')
    expect(res.status).toBe(200)
    expect(Object.keys(res.json.data.posts[0].author).sort()).toEqual([
      '_id',
      'name',
    ])
  })

  it('lists trimmed posts with no author at all', async () => {
    const { id } = await insertUser('MANAGER')
    await insertPost(id)
    const res = await api('GET', '/api/post/trimmed')
    expect(res.status).toBe(200)
    expect(Object.keys(res.json.data[0]).sort()).toEqual(['_id', 'imageId'])
  })
})

describe('createdAt', () => {
  it('answers createdAt with the stored value and no date', async () => {
    const { id } = await insertUser('MANAGER')
    const res = await (await db()).connection.collection('posts').insertOne({
      content: 'an old post',
      imageId: 'fake-folder/old',
      author: new mongoose.Types.ObjectId(id),
      createdAt: new Date('2021-02-03T04:05:06.007Z'),
      updatedAt: new Date('2021-02-03T04:05:06.007Z'),
    })
    const got = await api('GET', `/api/post/${res.insertedId}`)
    expect(got.status).toBe(200)
    expect(got.json.data.post.createdAt).toBe('2021-02-03T04:05:06.007Z')
    expect('date' in got.json.data.post).toBe(false)
  })

  it('the current user answers createdAt with the stored value and no date', async () => {
    const { id, token } = await insertUser()
    await (await db()).connection.collection('users').updateOne(
      { _id: new mongoose.Types.ObjectId(id) },
      {
        $set: { createdAt: new Date('2019-09-09T09:09:09.009Z') },
        $unset: { date: '' },
      },
    )
    const got = await api('GET', '/api/auth', { token })
    expect(got.status).toBe(200)
    expect(got.json.data.createdAt).toBe('2019-09-09T09:09:09.009Z')
    expect('date' in got.json.data).toBe(false)
  })
})

describe('documents the old version wrote (date only, before copy runs again)', () => {
  it('a post and its comment answer their stored date as createdAt', async () => {
    const { id } = await insertUser('MANAGER')
    const conn = (await db()).connection
    const post = await conn.collection('posts').insertOne({
      content: 'written by the old version',
      imageId: 'fake-folder/old',
      author: new mongoose.Types.ObjectId(id),
      date: new Date('2022-03-04T05:06:07.008Z'),
      updatedAt: new Date('2022-03-04T05:06:07.008Z'),
    })
    await conn.collection('comments').insertOne({
      text: 'old comment',
      author: new mongoose.Types.ObjectId(id),
      post: post.insertedId,
      date: new Date('2022-03-05T00:00:00.000Z'),
    })
    const got = await api('GET', `/api/post/${post.insertedId}`)
    expect(got.json.data.post.createdAt).toBe('2022-03-04T05:06:07.008Z')
    const comments = await api('GET', `/api/comment/${post.insertedId}`)
    expect(comments.json.data[0].createdAt).toBe('2022-03-05T00:00:00.000Z')
    expect(comments.json.data[0].post.createdAt).toBe(
      '2022-03-04T05:06:07.008Z',
    )
  })
})
