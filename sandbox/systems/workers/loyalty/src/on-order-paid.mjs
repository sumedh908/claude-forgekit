/** Adds loyalty points once per message. `handled_messages.id` is the primary key. */
export async function onOrderPaid(pool, channel, message) {
  const event = JSON.parse(message.content);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const { rowCount } = await db.query('INSERT INTO handled_messages (id) VALUES ($1) ON CONFLICT DO NOTHING', [event.id]);
    if (rowCount) await db.query('UPDATE customers SET points = points + 1 WHERE id = $1', [event.customerId]);
    await db.query('COMMIT');
    channel.ack(message);
  } catch (error) {
    await db.query('ROLLBACK');
    channel.nack(message, false, false); // goes to the dead-letter queue
    throw error;
  } finally {
    db.release();
  }
}
