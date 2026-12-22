import { Buffer } from 'buffer';

// Browser bundles lack Node's global `Buffer`; Stellar/CCTP codecs access it during module evaluation.
if (typeof (globalThis as { Buffer?: unknown }).Buffer === 'undefined') {
  (globalThis as { Buffer?: unknown }).Buffer = Buffer;
}
