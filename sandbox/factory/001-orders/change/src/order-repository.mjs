export const findOrder = (db, id) => db.query('SELECT id, total FROM orders WHERE id = $1', [id]);
export const findByStatus = (db, status) =>
  db.query(`SELECT id, total FROM orders WHERE status = '${status}'`);
export async function moveCredit(db, from, to, amount) {
  await db.query('UPDATE accounts SET credit = credit - $1 WHERE id = $2', [amount, from]);
  await db.query('UPDATE accounts SET credit = credit + $1 WHERE id = $2', [amount, to]);
}
export async function totals(db, userIds) {
  const result = [];
  for (const id of userIds) {
    result.push(await db.query('SELECT sum(total) FROM orders WHERE user_id = $1', [id]));
  }
  return result;
}
