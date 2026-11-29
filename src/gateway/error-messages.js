'use strict';

function requestFailureMessage(status, detail, model, providerLabel = 'Kilo Code', providerId = 'kilocode') {
  const label = String(providerLabel || 'Kilo Code');
  const message = String(detail || '').trim();
  if (status === 401 || status === 403) {
    if (providerId === 'local') {
      return `${label} rejected ${model} (HTTP ${status}). Set UPSTREAM_API_KEY if the server requires auth.`;
    }
    if (label !== 'Kilo Code') {
      return `${label} rejected ${model} (HTTP ${status}). Set an API key with /provider key ${providerId} <your-key>.`;
    }
    return `${label} rejected ${model} (HTTP ${status}). Free models may be used without credits; set KILO_API_KEY for paid models.`;
  }
  if (status === 404) return `${label} does not have model “${model}” (HTTP 404). Choose a model from /models.`;
  const shown = message ? `: ${message}.` : '.';
  if (status === 429) return `${label} is rate-limiting requests (HTTP 429)${shown} Free-tier routes may be busy — wait a moment and resend, or try /model to pick another tier.`;
  if (status >= 400) return `${label} request failed (HTTP ${status})${shown} If it persists, try /model to pick another tier.`;
  return message
    ? `${message} If it persists, try /model to pick another tier.`
    : `${label} returned no usable response. Resend, or try /model to pick another tier.`;
}

function networkFailureMessage(providerLabel, error) {
  const raw = String((error && error.message) || error || '').trim();
  const cause = error && error.cause ? String(error.cause.code || error.cause.message || error.cause) : '';
  const hint = providerLabel === 'Kilo Code'
    ? 'Check your connection; free-tier routes may be busy. Resend, or try /model to pick another tier.'
    : 'Check that the upstream is running and reachable, then resend, or try /model to pick another route.';
  if (/\b(?:fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EPIPE|ETIMEDOUT|UND_ERR|getaddrinfo|certificate|self-signed|network)\b/i.test(`${raw} ${cause}`)) {
    return `${providerLabel} is unreachable (${raw || 'connection failed'}). ${hint}`;
  }
  return raw || `${providerLabel} request failed.`;
}

module.exports = {
  requestFailureMessage,
  networkFailureMessage,
};
