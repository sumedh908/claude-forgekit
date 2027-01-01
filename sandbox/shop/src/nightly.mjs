import { refundOrder } from './legacy-refund.mjs';
export const run = (db, ids) => Promise.all(ids.map((id) => refundOrder(db, id)));
