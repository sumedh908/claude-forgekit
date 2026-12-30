/** Finds one order. */
export const findOrder = (db, id) => db.query('SELECT id, total FROM orders WHERE id = $1', [id]);
