import { useEffect, useState } from 'react';

export function useDebouncedValue(value, delayMs = 160, ctx = null) {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		if (typeof ctx?.setTimeout === 'function') {
			const cancel = ctx.setTimeout(() => setDebounced(value), delayMs);
			return () => {
				if (typeof cancel === 'function') cancel();
			};
		}
		const timer = setTimeout(() => setDebounced(value), delayMs);
		return () => clearTimeout(timer);
	}, [value, delayMs, ctx]);
	return debounced;
}
