const RADIANS_PER_DEGREE = Math.PI / 180;
const DEAD_ZONE_DEGREES = 4;
const FULL_LOCK_DEGREES = 25;
const RESPONSE_MS = 35;
const SAMPLE_TIMEOUT_MS = 1200;

type OrientationEventConstructor = typeof DeviceOrientationEvent & {
  requestPermission?(): Promise<PermissionState>;
};

function screenAngle(): number {
  const angle = window.screen.orientation?.angle ?? window.orientation ?? 0;
  return ((angle % 360) + 360) % 360;
}

function steeringInclination(beta: number, gamma: number, screenAngle: number): number {
  const pitch = beta * RADIANS_PER_DEGREE;
  const roll = gamma * RADIANS_PER_DEGREE;
  const rotation = screenAngle * RADIANS_PER_DEGREE;
  // Project world up onto the screen's right axis using the device's Z-X-Y rotation.
  // The right edge moving down is positive steering.
  const rightDown = Math.cos(pitch) * Math.sin(roll) * Math.cos(rotation)
    + Math.sin(pitch) * Math.sin(rotation);
  return Math.asin(Math.max(-1, Math.min(1, rightDown))) / RADIANS_PER_DEGREE;
}

export function createTilt() {
  let startup: Promise<boolean> | undefined;
  let finishSetup: ((ready: boolean) => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let latest: { angle: number; inclination: number } | undefined;
  let calibrated = false;
  let neutral: number | undefined;
  let inclination = 0;
  let lastRead = 0;

  function onOrientation(event: DeviceOrientationEvent): void {
    const { beta, gamma } = event;
    if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) return;
    const angle = screenAngle();
    const next = steeringInclination(beta, gamma, angle);
    if (calibrated && (neutral === undefined || latest?.angle !== angle)) {
      neutral = next;
      inclination = 0;
      lastRead = performance.now();
    }
    latest = { angle, inclination: next };
    finishSetup?.(true);
  }

  function start(): Promise<boolean> {
    if (disposed || typeof DeviceOrientationEvent === 'undefined') return Promise.resolve(false);
    if (startup) return startup;
    const orientation = DeviceOrientationEvent as OrientationEventConstructor;
    startup = new Promise((resolve) => {
      finishSetup = (ready) => {
        finishSetup = undefined;
        clearTimeout(timeout);
        if (!ready) window.removeEventListener('deviceorientation', onOrientation);
        resolve(ready);
      };
    });

    // Call the permission API in the click's call stack, before waiting for device samples.
    void (async () => {
      try {
        if (orientation.requestPermission && await orientation.requestPermission() !== 'granted') {
          finishSetup?.(false);
          return;
        }
        if (disposed) return;
        timeout = setTimeout(() => finishSetup?.(false), SAMPLE_TIMEOUT_MS);
        window.addEventListener('deviceorientation', onOrientation);
      } catch {
        finishSetup?.(false);
      }
    })();
    return startup;
  }

  function recenter(): void {
    calibrated = true;
    neutral = latest?.angle === screenAngle() ? latest.inclination : undefined;
    inclination = 0;
    lastRead = performance.now();
  }

  function read(): number {
    if (neutral === undefined || !latest || latest.angle !== screenAngle()) return 0;
    const now = performance.now();
    const target = latest.inclination - neutral;
    inclination += (target - inclination) * (1 - Math.exp(-(now - lastRead) / RESPONSE_MS));
    lastRead = now;
    const magnitude = Math.abs(inclination);
    if (magnitude <= DEAD_ZONE_DEGREES) return 0;
    const range = FULL_LOCK_DEGREES - DEAD_ZONE_DEGREES;
    if (magnitude >= FULL_LOCK_DEGREES - 1e-6) return Math.sign(inclination);
    return Math.sign(inclination) * (magnitude - DEAD_ZONE_DEGREES) / range;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    finishSetup?.(false);
    window.removeEventListener('deviceorientation', onOrientation);
    latest = undefined;
  }

  return { start, recenter, read, dispose };
}
