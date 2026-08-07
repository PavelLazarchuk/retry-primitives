export interface HeaderBag {
    get(name: string): string | null | undefined;
}

export function parseRetryAfter(value: string | null | undefined, now: number): number | undefined {
    if (value === null || value === undefined) return undefined;

    const header = value.trim();

    if (header === '') return undefined;
    if (/^\d+$/.test(header)) return Number(header) * 1000;
    if (!/^[A-Za-z]{3,9},? /.test(header)) return undefined;

    const at = Date.parse(header);

    return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

export function retryAfterOf(
    headers: HeaderBag | null | undefined,
    now: number
): number | undefined {
    return parseRetryAfter(headers?.get('retry-after'), now);
}
