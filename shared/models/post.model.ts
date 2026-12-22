import { Schema, model, type HydratedDocument, type Types } from 'mongoose'
import { LIMITS } from '../dto/limits'
import { createdAtDefault } from './createdAtDefault'

const modelName: string = 'post'

export interface PostModel {
  _id: Types.ObjectId
  content: string
  imageId: string
  author: Types.ObjectId
  createdAt: Date
  updatedAt: Date
}
export type PostDocument = HydratedDocument<PostModel>

const postSchema: Schema<PostModel> = new Schema<PostModel>({
  content: {
    type: String,
    required: true,
    maxlength: LIMITS.caption,
  },
  imageId: {
    type: String,
    required: true,
  },
  author: {
    type: Schema.Types.ObjectId,
    ref: 'user',
  },
  createdAt: {
    type: Date,
    default: createdAtDefault,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
})

// every list sorts by createdAt, newest first
postSchema.index({ createdAt: -1 })

export const Post = model<PostModel>(modelName, postSchema)

// autoIndex builds indexes in the background and swallows a failure (e.g. a
// duplicate blocking a unique index); log it so it shows in the server logs
Post.on('index', (err?: Error) => {
  if (err) console.error('[post] index build failed:', err)
})
