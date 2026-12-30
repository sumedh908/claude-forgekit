/** Adds the points of a paid order to its user. The queue calls this for each message. */
export async function onOrderPaid(db, { userId, total }) {
  if (!Number.isInteger(total) || total < 0) throw new RangeError('total must be a positive number of cents');
  await db.query('UPDATE users SET points = points + $1 WHERE id = $2', [Math.floor(total / 100), userId]);
}
