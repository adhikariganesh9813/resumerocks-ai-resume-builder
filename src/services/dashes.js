// Generated resumes and cover letters never contain long dashes (em dash,
// en dash and look-alikes). The prompts ask the model not to use them; this is
// the safety net for anything that slips through, including the user's own
// profile text and resumes generated before this rule existed.

const LONG_DASH = /[\u2012\u2013\u2014\u2015\u2212\uFE58\uFE63\uFF0D]/;
const LONG_DASHES = /[\u2012\u2013\u2014\u2015\u2212\uFE58\uFE63\uFF0D]/g;
const D = '[\\u2012\\u2013\\u2014\\u2015\\u2212\\uFE58\\uFE63\\uFF0D]';

function noLongDashes(text) {
  if (typeof text !== 'string' || !LONG_DASH.test(text)) return text;
  return (
    text
      // A dash used as a list marker at the start: just drop it.
      .replace(new RegExp(`^\\s*${D}+\\s*`), '')
      // Number and date ranges: 2019–2021, 10–20%, Jan 2020 – Present.
      .replace(new RegExp(`(\\d)\\s*${D}\\s*(?=\\d)`, 'g'), '$1-')
      .replace(new RegExp(`(\\d{4})\\s*${D}\\s*(?=(present|current|now|today|ongoing|expected|[a-z]{3,9}\\.?\\s+\\d{4})\\b)`, 'gi'), '$1 - ')
      // An unspaced en dash joining two words is a compound: data–driven.
      .replace(/(\p{L})\u2013(?=\p{L})/gu, '$1-')
      // Any other dash between words reads as a pause: use a comma.
      .replace(new RegExp(`\\s*${D}+\\s*`, 'g'), ', ')
      // Tidy what that can leave behind.
      .replace(/,\s*([,.;:!?)])/g, '$1')
      .replace(/\(\s*,\s*/g, '(')
      .replace(/,\s*$/, '')
      .replace(/ {2,}/g, ' ')
      .replace(LONG_DASHES, '-')
  );
}

// Applies noLongDashes to every string inside an object or array.
function noLongDashesDeep(value) {
  if (typeof value === 'string') return noLongDashes(value);
  if (Array.isArray(value)) return value.map(noLongDashesDeep);
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value).forEach((k) => {
      out[k] = noLongDashesDeep(value[k]);
    });
    return out;
  }
  return value;
}

module.exports = { noLongDashes, noLongDashesDeep };
