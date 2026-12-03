const DEFAULT_SERIAL = {
  enabled: false,
  path: '',
  baudRate: 9600,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
  unit: 'kg',
};

const BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const DATA_BITS = [7, 8];
const STOP_BITS = [1, 2];
const PARITIES = ['none', 'even', 'odd'];

function normalizeSerialConfig(value) {
  const raw = value && typeof value === 'object' ? value : {};
  const baudRate = Number(raw.baudRate);
  const dataBits = Number(raw.dataBits);
  const stopBits = Number(raw.stopBits);
  return {
    enabled: raw.enabled === true,
    path: String(raw.path || '').trim().toUpperCase().slice(0, 40),
    baudRate: BAUD_RATES.includes(baudRate) ? baudRate : DEFAULT_SERIAL.baudRate,
    dataBits: DATA_BITS.includes(dataBits) ? dataBits : DEFAULT_SERIAL.dataBits,
    stopBits: STOP_BITS.includes(stopBits) ? stopBits : DEFAULT_SERIAL.stopBits,
    parity: PARITIES.includes(String(raw.parity || '').toLowerCase())
      ? String(raw.parity).toLowerCase()
      : DEFAULT_SERIAL.parity,
    unit: String(raw.unit || '').toLowerCase() === 'g' ? 'g' : 'kg',
  };
}

function parseWeightKg(text, unit = 'kg') {
  const source = String(text || '').trim();
  if (!source) return null;
  const matches = source.match(/[-+]?\d+(?:[.,]\d+)?/g);
  if (!matches || !matches.length) return null;
  const numeric = Number(String(matches[matches.length - 1]).replace(',', '.'));
  if (!Number.isFinite(numeric) || Math.abs(numeric) > 100000) return null;
  const hasKg = /(?:^|[^a-z])kg(?:[^a-z]|$)/i.test(source);
  const hasGram = /(?:^|[^a-z])g(?:[^a-z]|$)/i.test(source) && !hasKg;
  return hasKg ? numeric : hasGram || unit === 'g' ? numeric / 1000 : numeric;
}

module.exports = {
  BAUD_RATES,
  DATA_BITS,
  DEFAULT_SERIAL,
  PARITIES,
  STOP_BITS,
  normalizeSerialConfig,
  parseWeightKg,
};
