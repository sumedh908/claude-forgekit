// Used by the nightly job until the new refund flow is live
export const refundOrder = (db, id) => db.query('UPDATE orders SET total = 0 WHERE id = $1', [id]);
