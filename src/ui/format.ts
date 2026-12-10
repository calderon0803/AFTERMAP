/** Number formats of the interface, Spanish style. */

export const formatNumber = (value: number, digits = 0): string =>
  value.toLocaleString('es-ES', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/**
 * Euros, short: "12,4 M€", "850 k€", "512 €".
 * @param signed prefix a plus sign to positive amounts
 */
export const formatMoney = (value: number, signed = false): string => {
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  const amount = Math.abs(value);
  if (amount >= 1e6) return `${sign}${formatNumber(amount / 1e6, amount >= 1e8 ? 0 : 1)} M€`;
  if (amount >= 1e4) return `${sign}${formatNumber(amount / 1e3)} k€`;
  return `${sign}${formatNumber(amount)} €`;
};

/** Escapes text for innerHTML. */
export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
