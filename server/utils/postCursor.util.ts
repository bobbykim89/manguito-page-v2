import mongoose, { type Types } from 'mongoose'

/**
 * Posts are listed newest first: `createdAt` descending, then `_id`
 * descending to break ties. These filters select the posts strictly after
 * (older) or strictly before (newer) a given position in that order.
 */
export const olderThan = (createdAt: Date, id: Types.ObjectId) => ({
  $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: id } }],
})

export const newerThan = (createdAt: Date, id: Types.ObjectId) => ({
  $or: [{ createdAt: { $gt: createdAt } }, { createdAt, _id: { $gt: id } }],
})

/**
 * A page boundary: the last listed post's createdAt and id. It carries the
 * time itself, so it stays valid when that post is deleted.
 */
export const encodePostCursor = (post: {
  createdAt: Date
  _id: Types.ObjectId
}): string => `${post.createdAt.getTime()}_${post._id.toString()}`

/** Reads a cursor already checked against `POST_CURSOR_PATTERN`. */
export const decodePostCursor = (
  cursor: string,
): { createdAt: Date; id: Types.ObjectId } => {
  const [ms, id] = cursor.split('_') as [string, string]
  return {
    createdAt: new Date(Number(ms)),
    id: new mongoose.Types.ObjectId(id),
  }
}
