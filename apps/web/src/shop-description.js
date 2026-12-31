export function installDescription(name, description) {
  const requested = typeof description === 'string' ? description.trim() : '';
  return requested || `Imagine and explore ${name}`;
}
