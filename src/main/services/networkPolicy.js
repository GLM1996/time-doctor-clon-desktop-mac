// Node tries each resolved address for only 250 ms before cancelling it and moving on
// ("happy eyeballs"). On a network with broken IPv6 and an IPv4 round trip above
// 250 ms every attempt is cancelled, and the request fails after the last one times
// out (~21 s on Windows) with an AggregateError whose message is empty.
export const NETWORK_ATTEMPT_TIMEOUT_MS = 2500;

export function configureNetworkFamily({ dns, net }) {
  // IPv4 first: it works wherever the app works today; IPv6 stays as a fallback.
  dns.setDefaultResultOrder?.('ipv4first');
  net.setDefaultAutoSelectFamily?.(true);
  net.setDefaultAutoSelectFamilyAttemptTimeout?.(NETWORK_ATTEMPT_TIMEOUT_MS);
}

// Readable text for errors whose message is empty (AggregateError from a failed
// connection), so logs show e.g. "ETIMEDOUT (ETIMEDOUT 2606:4700::1:443, ...)".
export function describeNetworkError(error) {
  if (!error) return 'Error desconocido';
  if (error.message) return error.message;
  const nested = [error.errors, error.cause?.errors].find(Array.isArray) || [];
  const attempts = nested
    .map(item => [item?.code, item?.address && `${item.address}${item.port ? `:${item.port}` : ''}`].filter(Boolean).join(' '))
    .filter(Boolean);
  const code = error.code || error.cause?.code || error.name || 'Error de red sin detalle';
  return attempts.length ? `${code} (${attempts.join(', ')})` : code;
}
