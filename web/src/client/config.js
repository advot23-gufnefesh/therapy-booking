// Shown in the confirmation sheet only. The sum that is really charged is set in the Peach campaign:
// change both together. (PAYMENT_SUM in lib.js is a different setting and stays as it is.)
export const PRICE_ILS = 40;
export const HOLD_MS = 15 * 60_000;       // one timer, from choosing a time until paying (matches hold_slot)
export const CHANGE_MS = 24 * 3600_000;   // moving and canceling are possible until this long before the treatment
export const WEEKS = 8;                   // how many weeks ahead can be booked, this one included
