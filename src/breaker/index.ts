export { consecutiveBreaker } from './consecutiveBreaker';
export type { ConsecutiveBreakerOptions, ConsecutiveBreakerState } from './consecutiveBreaker';

export { rollingBreaker } from './rollingBreaker';
export type { RollingBreakerOptions, RollingBreakerState } from './rollingBreaker';

export { CircuitOpenError, isCircuitOpenError } from './errors';

export { close as forceClose, open as forceOpen } from './machine';
export type { BreakerCore, RecoveryOptions } from './machine';

export type { Breaker, BreakerStatus, BreakerVerdict } from '../core/types';
