/** Cancels an order that was not sent yet. */
export async function cancelOrder(db, id) {
  const { rows } = await db.query('SELECT status FROM orders WHERE id = $1', [id]);
  if (rows[0].status === 'sent') throw new Error('Already sent');
  await db.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [id]);
}
