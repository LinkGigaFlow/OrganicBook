import { Capacitor } from '@capacitor/core';

/** Dónde corre la app: navegador (PWA), app de Android o iOS (Capacitor) o escritorio (Tauri). */
export type Platform = 'web' | 'android' | 'ios' | 'desktop';

export function platform(): Platform {
  if (typeof window === 'undefined') return 'web';
  if ('__TAURI_INTERNALS__' in window) return 'desktop';
  if (Capacitor.isNativePlatform()) {
    return Capacitor.getPlatform() === 'ios' ? 'ios' : 'android';
  }
  return 'web';
}

export const isNativeApp = () => platform() !== 'web';
