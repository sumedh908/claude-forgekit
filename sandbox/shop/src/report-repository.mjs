/** Finance counts orders with total 0 as refunded. */
export const refundedCount = (db) => db.query('SELECT count(*) FROM orders WHERE total = 0');
