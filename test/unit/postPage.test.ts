import { mountSuspended } from '@nuxt/test-utils/runtime'
import type { Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CommentInput from '@/components/posts/CommentInput.vue'
import ContentBlock from '@/components/posts/ContentBlock.vue'
import PostPage from '@/pages/posts/[id].vue'
import { useAlertStore, usePostStore, useUserStore } from '@/stores'
import {
  clearApiMocks,
  failEnvelope,
  mockApi,
  okEnvelope,
  resetState,
} from './helpers'

const me = { _id: 'u1', name: 'mango', email: 'm@example.test', role: 'USER' }
const post = {
  _id: 'p1',
  content: 'hi',
  imageId: 'fake/p1',
  author: { _id: 'u9', name: 'kiwi' },
  createdAt: '2026-11-20T00:00:00.000Z',
  updatedAt: '2026-11-20T00:00:00.000Z',
}

describe('post page comments', () => {
  let reads = 0
  beforeEach(() => {
    resetState()
    reads = 0
    useAuthToken().value = 'Bearer live'
    const pinia = useNuxtApp().$pinia as Pinia
    useUserStore(pinia).$patch({
      currentUser: me as never,
    })
    mockApi('GET', '/api/post/p1', () =>
      okEnvelope({ post, prevId: 'p0', nextId: 'p2' }),
    )
    mockApi('GET', '/api/comment/p1', () => {
      reads += 1
      return okEnvelope([])
    })
  })
  afterEach(() => {
    clearApiMocks()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('alerts a failed comment instead of success', async () => {
    mockApi('POST', '/api/comment/p1', (e) =>
      failEnvelope(e, 'INTERNAL', 'Something went wrong, please try again.'),
    )
    const wrapper = await mountSuspended(PostPage, { route: '/posts/p1' })
    const readsBefore = reads
    wrapper.findComponent(CommentInput).vm.$emit('submit-comment', 'hello')
    await new Promise((resolve) => setTimeout(resolve, 50))
    const alertStore = useAlertStore(useNuxtApp().$pinia as Pinia)
    expect(alertStore.alertMessage).toBe(
      'Something went wrong, please try again.',
    )
    expect(reads).toBe(readsBefore)
  })

  it('deleting the open post alerts once and goes to /posts', async () => {
    const pinia = useNuxtApp().$pinia as Pinia
    useUserStore(pinia).$patch({
      currentUser: { ...me, role: 'ADMIN' } as never,
    })
    mockApi('DELETE', '/api/post/p1', () => okEnvelope({ id: 'p1' }))
    vi.stubGlobal('confirm', () => true)
    const wrapper = await mountSuspended(PostPage, { route: '/posts/p1' })
    const push = vi.spyOn(useRouter(), 'push')
    const alertStore = useAlertStore(pinia)
    const setAlert = vi.spyOn(alertStore, 'setAlert')
    wrapper
      .findComponent(ContentBlock)
      .vm.$emit('on-delete', new Event('click'))
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(setAlert.mock.calls.map((c) => c[0])).toEqual([
      'Successfully deleted post!',
    ])
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith({ path: '/posts' })
  })

  it("prev and next go to the server's neighbours", async () => {
    const wrapper = await mountSuspended(PostPage, { route: '/posts/p1' })
    const push = vi.spyOn(useRouter(), 'push').mockResolvedValue(undefined)
    await wrapper.find('button[aria-label="previous post"]').trigger('click')
    expect(push).toHaveBeenLastCalledWith({ path: '/posts/p0' })
    await wrapper.find('button[aria-label="next post"]').trigger('click')
    expect(push).toHaveBeenLastCalledWith({ path: '/posts/p2' })
  })

  it('saving an edit shows the new caption', async () => {
    const pinia = useNuxtApp().$pinia as Pinia
    useUserStore(pinia).$patch({
      currentUser: { ...me, _id: post.author._id } as never,
    })
    usePostStore(pinia).$patch({ posts: [] })
    vi.stubGlobal('confirm', () => true)
    mockApi('PUT', '/api/post/p1', () =>
      okEnvelope({ ...post, content: 'new words' }),
    )
    const wrapper = await mountSuspended(PostPage, { route: '/posts/p1' })
    wrapper.findComponent(ContentBlock).vm.$emit('on-save', 'new words')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(wrapper.text()).toContain('new words')
    expect(usePostStore(pinia).posts).toEqual([])
  })
})
