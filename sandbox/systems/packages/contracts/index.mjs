export const ORDER_STATES = Object.freeze(['new', 'paid', 'packed', 'sent', 'cancelled']);
export const isOrderPaid = (event) => event.type === 'order.paid' && typeof event.orderId === 'string';
