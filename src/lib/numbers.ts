export function clamp(value: number, min: number, max: number) {
	return Math.max(min, Math.min(max, value));
}

export function parseIntSafe(value: unknown, fallback = 0) {
	const number = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
	return Number.isFinite(number) ? Math.trunc(number) : fallback;
}
