import type { SaralBridge } from '../../shared/ipc';

declare global {
  interface Window {
    saral: SaralBridge;
  }
}
