import { ORDER_STATES } from '@parcel/contracts';
import { formatTotal } from '../../api/src/db/orders.mjs';
export const renderOrder = ({ id, status, total }) =>
  `<li data-state="${ORDER_STATES.indexOf(status)}">${id}: ${formatTotal(total)}</li>`;
