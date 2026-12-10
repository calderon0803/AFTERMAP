/** Number formats of the interface, Spanish style. */

export const formatNumber = (value: number, digits = 0): string =>
  value.toLocaleString('es-ES', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** A service lever's value with its unit: "3 días/semana", "2,50 por 100 hab.". */
export const formatLever = (lever: { step: number; unit: string }, value: number): string => {
  const decimals = lever.step < 1 ? (String(lever.step).split('.')[1]?.length ?? 1) : 0;
  return `${formatNumber(value, decimals)} ${lever.unit}`;
};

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
