/** Called when the carrier has collected a parcel. */
export async function markSent(db, { orderId, trackingCode }) {
  await db.query('INSERT INTO shipments (order_id, tracking_code) VALUES ($1, $2)', [orderId, trackingCode]);
  await db.query("UPDATE orders SET status = 'sent' WHERE id = $1", [orderId]);
}
