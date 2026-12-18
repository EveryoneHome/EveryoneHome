// Bridge to the native iOS / Android shell. The web app is the brain (keys,
// screens); the shell does what only an app can: background location,
// geofences, scanning QR codes and showing notifications. Messages are JSON.

export type ToNative =
  | { type: 'session'; server: string; token: string; circleId: string; memberId: string; epoch: number; keys: Record<string, string>; role: string; deviceD?: string; devicePub?: string }
  | { type: 'signout' }
  | { type: 'places'; places: { id: string; name: string; lat: number; lon: number; r: number }[] }
  | { type: 'people'; people: Record<string, string>; lang: string }
  | { type: 'sharing'; paused: boolean; onMap?: boolean }
  | { type: 'scan' }
  | { type: 'sos'; active: boolean }
  | { type: 'requestLocation' }
  | { type: 'batterySettings' }
  | { type: 'open'; url: string }
  | { type: 'haptic' };

export type FromNative =
  | { type: 'scanResult'; text: string | null }
  | { type: 'location'; lat: number; lon: number; acc: number; bat?: number; charging?: boolean; t: number; mode?: string }
  | { type: 'permission'; location: 'always' | 'foreground' | 'denied' | 'unknown'; notifications: boolean; battery?: 'ok' | 'limited' }
  | { type: 'resume' }
  | { type: 'platform'; platform: 'ios' | 'android'; version: string };

interface Bridge {
  postMessage(json: string): void;
}

declare global {
  interface Window {
    webkit?: { messageHandlers?: { eh?: { postMessage(m: unknown): void } } };
    EHAndroid?: Bridge;
    __ehNative?: { receive(json: string): void };
  }
}

const handlers = new Set<(m: FromNative) => void>();

export function nativePlatform(): 'ios' | 'android' | null {
  if (typeof window === 'undefined') return null;
  if (window.webkit?.messageHandlers?.eh) return 'ios';
  if (window.EHAndroid) return 'android';
  return null;
}

export function isNative(): boolean {
  return nativePlatform() !== null;
}

export function toNative(m: ToNative) {
  const json = JSON.stringify(m);
  if (window.webkit?.messageHandlers?.eh) window.webkit.messageHandlers.eh.postMessage(json);
  else window.EHAndroid?.postMessage(json);
}

export function onNative(f: (m: FromNative) => void): () => void {
  handlers.add(f);
  return () => handlers.delete(f);
}

if (typeof window !== 'undefined') {
  window.__ehNative = {
    receive(json: string) {
      let m: FromNative;
      try {
        m = JSON.parse(json);
      } catch {
        return;
      }
      handlers.forEach((h) => h(m));
    },
  };
}

/** Ask the shell to scan a QR code; resolves with the text or null. */
export function scanWithNative(): Promise<string | null> {
  return new Promise((resolve) => {
    const off = onNative((m) => {
      if (m.type === 'scanResult') {
        off();
        resolve(m.text);
      }
    });
    toNative({ type: 'scan' });
  });
}
