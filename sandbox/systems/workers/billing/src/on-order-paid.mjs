import { isOrderPaid } from '@parcel/contracts';
/** Credits the seller when an order is paid. */
export async function onOrderPaid(db, channel, message) {
  const event = JSON.parse(message.content);
  if (!isOrderPaid(event)) return channel.ack(message);
  await db.query('UPDATE sellers SET balance = balance + $1 WHERE id = $2', [event.total, event.sellerId]);
  channel.ack(message);
}
