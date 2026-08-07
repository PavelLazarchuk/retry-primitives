function fail(name: string, requirement: string, value: unknown): never {
    throw new TypeError(
        `retry-primitives: ${name} must be ${requirement}, received ${String(value)}`
    );
}

export function assertPositive(value: number, name: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        fail(name, 'a finite number greater than 0', value);
    }
    return value;
}

export function assertDuration(value: number, name: string): number {
    if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
        fail(name, 'a number >= 0', value);
    }
    return value;
}

export function assertBound(value: number, name: string): number {
    if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) {
        fail(name, 'a number greater than 0 (Infinity allowed)', value);
    }
    return value;
}

export function assertCount(value: number, name: string): number {
    if (value === Infinity) return value;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        fail(name, 'an integer >= 1 (Infinity allowed)', value);
    }
    return value;
}

export function assertRatio(value: number, name: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) {
        fail(name, 'a number greater than 0 and at most 1', value);
    }
    return value;
}
