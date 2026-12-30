// Phone orientation and microphone. Both need permission, and browsers only ask after a tap.

export async function allowMotion() {
  const { DeviceOrientationEvent: Motion } = window;
  if (!Motion) return false;
  if (!Motion.requestPermission) return true;
  try { return (await Motion.requestPermission()) === 'granted'; } catch { return false; }
}

/** Calls back with { alpha, beta, gamma } in radians. Returns a function that stops it. */
export function watchMotion(callback) {
  const listener = ({ alpha, beta, gamma }) => {
    if (beta == null || gamma == null) return; // a computer without sensors sends one empty event
    const rad = Math.PI / 180;
    callback({ alpha: (alpha ?? 0) * rad, beta: beta * rad, gamma: gamma * rad });
  };
  window.addEventListener('deviceorientation', listener);
  return () => window.removeEventListener('deviceorientation', listener);
}

/** The down direction as seen from the screen: x to its right, y to its top. Each is -1 to 1. */
export function screenGravity({ beta, gamma }, angle = window.screen?.orientation?.angle ?? window.orientation ?? 0) {
  const x = Math.cos(beta) * Math.sin(gamma), y = -Math.sin(beta);
  const a = (angle * Math.PI) / 180;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
}

/** Where the back of the phone points: yaw is clockwise seen from above, pitch is up. In radians. */
export function lookDirection({ alpha, beta, gamma }) {
  const { sin, cos } = Math;
  const x = -(cos(alpha) * sin(gamma) + sin(alpha) * sin(beta) * cos(gamma));
  const y = -(sin(alpha) * sin(gamma) - cos(alpha) * sin(beta) * cos(gamma));
  const z = -cos(beta) * cos(gamma);
  return { yaw: Math.atan2(x, y), pitch: Math.asin(Math.min(Math.max(z, -1), 1)), steady: Math.hypot(x, y) > 0.2 };
}

/** Measures loudness in decibels ten times a second. Resolves to a function that stops it. */
export async function measureLoudness(callback) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not offer the microphone to web pages.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const context = new (window.AudioContext ?? window.webkitAudioContext)();
  await context.resume();
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    callback(10 * Math.log10(samples.reduce((sum, s) => sum + s * s, 0) / samples.length + 1e-9));
  }, 100);
  return () => {
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    context.close();
  };
}
