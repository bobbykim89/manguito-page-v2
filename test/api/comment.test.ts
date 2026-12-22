import mongoose from 'mongoose'
import { describe, expect, it } from 'vitest'
import { api, expectApiError } from '../utils/api'
import { insertUser } from '../utils/auth'
import { db } from '../utils/db'

describe('POST /api/comment/:postId', () => {
  it('a comment on a missing post gets 404', async () => {
    const { token } = await insertUser()
    const postId = new mongoose.Types.ObjectId()
    const res = await api('POST', `/api/comment/${postId}`, {
      token,
      body: { text: 'hello?' },
    })
    expectApiError(res, 'NOT_FOUND', 'Post not found')
    const stored = await (
      await db()
    ).connection
      .collection('comments')
      .countDocuments({ post: postId })
    expect(stored).toBe(0)
  })
})

describe('GET /api/comment/:postId', () => {
  it('a comment answers createdAt, as does its populated post', async () => {
    const { id } = await insertUser()
    const conn = (await db()).connection
    const post = await conn.collection('posts').insertOne({
      content: 'a post',
      imageId: 'fake-folder/p',
      author: new mongoose.Types.ObjectId(id),
      createdAt: new Date('2021-01-01T00:00:00.001Z'),
      updatedAt: new Date('2021-01-01T00:00:00.001Z'),
    })
    await conn.collection('comments').insertOne({
      text: 'cute bird',
      author: new mongoose.Types.ObjectId(id),
      post: post.insertedId,
      createdAt: new Date('2021-01-02T00:00:00.002Z'),
    })
    const got = await api('GET', `/api/comment/${post.insertedId}`)
    expect(got.status).toBe(200)
    const [comment] = got.json.data
    expect(comment.createdAt).toBe('2021-01-02T00:00:00.002Z')
    expect('date' in comment).toBe(false)
    expect(comment.post.createdAt).toBe('2021-01-01T00:00:00.001Z')
    expect('date' in comment.post).toBe(false)
  })
})
