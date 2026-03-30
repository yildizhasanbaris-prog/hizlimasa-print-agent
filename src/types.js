/**
 * @typedef {object} OrderItem
 * @property {string} id
 * @property {string} productId
 * @property {string} productName
 * @property {string} [productCategory]
 * @property {number} quantity
 * @property {number} unitPrice
 * @property {string} [note]
 * @property {number} lineTotal
 */

/**
 * @typedef {object} Order
 * @property {string} id
 * @property {string} tableId
 * @property {string} tableLabel
 * @property {string} source
 * @property {string} status
 * @property {string} createdAt
 * @property {string} updatedAt
 * @property {number} total
 * @property {OrderItem[]} items
 */

export {};
