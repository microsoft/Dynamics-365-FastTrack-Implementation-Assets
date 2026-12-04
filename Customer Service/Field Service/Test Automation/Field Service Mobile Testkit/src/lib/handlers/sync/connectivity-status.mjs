export function classifyConnectivityStatus(label) {
  const value = String(label || '');
  if (/\bError\b/i.test(value)) return 'error';
  if (/\bNot\s+connected\b/i.test(value)) return 'not-connected';
  if (/\bPending\s+changes\s+to\s+upload\b/i.test(value)) return 'pending-changes';
  if (/\bRefreshing\b/i.test(value)) return 'refreshing';
  if (/\bConnected\b/i.test(value)) return 'connected';
  return 'unknown';
}

export function isConnectivityConnected(label) {
  return classifyConnectivityStatus(label) === 'connected';
}

export function isConnectivityRefreshing(label) {
  return classifyConnectivityStatus(label) === 'refreshing';
}

export function isConnectivityError(label) {
  return classifyConnectivityStatus(label) === 'error';
}
