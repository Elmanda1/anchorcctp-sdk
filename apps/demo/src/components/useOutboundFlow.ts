import { useCallback, useEffect, useReducer, useRef } from 'react';
import {
  buildInitiateRequest,
  initialOutbound,
  nextStatusDelay,
  reduceOutbound,
  type OutboundState,
} from '../catalog/outboundMachine';
import { fetchSendStatus, initiateSend, OutboundApiError, submitSend } from '../catalog/outboundApi';
import { signWithFreighter } from '../wallet/freighter';
import { connectEvmWallet, injectedEvmProvider, mintOnBase, MintCodeUnavailableError, preloadMint, type DemoNetwork } from '../wallet/evm';
import { ensureBuffer } from '../polyfills';

export interface OutboundDraft {
  amount: string;
  recipient: string;
  memo: string;
}

export interface OutboundFlow {
  state: OutboundState;
  start(draft: OutboundDraft): Promise<void>;
  sign(): Promise<void>;
  mint(): Promise<void>;
  retry(): void;
  reset(): void;
}

/** The Stellar SDK, loaded on demand once `Buffer` exists for it. */
async function loadStellarSdk() {
  await ensureBuffer();
  return import('@stellar/stellar-sdk');
}

async function stellarTxHash(signedXdr: string, passphrase: string): Promise<string> {
  const { TransactionBuilder } = await loadStellarSdk();
  return TransactionBuilder.fromXDR(signedXdr, passphrase).hash().toString('hex');
}

/** Wires the pure outbound machine to the server API, Freighter and the user's EVM wallet. */
export function useOutboundFlow(sourceAccount: string | null, network: DemoNetwork | null): OutboundFlow {
  const [state, dispatch] = useReducer(reduceOutbound, initialOutbound);
  // The envelope Freighter signed, kept so a retried submit re-sends the same bytes.
  const signedRef = useRef<{ xdr: string; signed: string } | null>(null);
  const passphraseRef = useRef('');

  const fail = useCallback((e: unknown, code: string, remediation: string) => {
    if (e instanceof OutboundApiError) {
      dispatch({ type: 'failed', code: e.code, message: e.remediation, remediation: e.remediation });
      return;
    }
    dispatch({ type: 'failed', code, message: e instanceof Error ? e.message : String(e), remediation });
  }, []);

  const start = useCallback(
    async (draft: OutboundDraft) => {
      const event = { type: 'start', ...draft } as const;
      const next = reduceOutbound(initialOutbound, event);
      dispatch(event);
      if (next.step !== 'initiating' || !sourceAccount) return;
      signedRef.current = null;
      try {
        const r = await initiateSend(fetch, buildInitiateRequest(next, sourceAccount));
        passphraseRef.current = r.networkPassphrase;
        dispatch({ type: 'initiated', intentId: r.intentId, step: r.step, xdr: r.xdr, preview: r.preview });
      } catch (e) {
        fail(e, 'INITIATE_FAILED', 'Check your connection and try again.');
      }
    },
    [sourceAccount, fail],
  );

  const sign = useCallback(async () => {
    const { xdr, intentId } = state;
    if (!xdr || !intentId) return;
    // The approve step needs the SDK for its hash: download it while the user is signing.
    if (state.step === 'awaiting-approve-signature') void loadStellarSdk().catch(() => undefined);
    let signed: string;
    try {
      const cached = signedRef.current;
      if (cached?.xdr === xdr) {
        signed = cached.signed;
      } else {
        signed = await signWithFreighter(xdr, passphraseRef.current);
        signedRef.current = { xdr, signed };
      }
    } catch (e) {
      fail(e, 'SIGN_FAILED', 'Approve the request in Freighter (on the matching network), then try again.');
      return;
    }
    dispatch({ type: 'signed' });
    try {
      const r = await submitSend(fetch, intentId, signed);
      if (r.step === 'burn') {
        const approveTxHash = await stellarTxHash(signed, passphraseRef.current).catch(() => undefined);
        dispatch({ type: 'submitted', step: 'burn', xdr: r.xdr, ...(approveTxHash ? { approveTxHash } : {}) });
      } else {
        dispatch({ type: 'submitted', step: 'attesting', burnTxHash: r.burnTxHash });
      }
    } catch (e) {
      fail(e, 'SUBMIT_FAILED', 'Check your connection and retry; the same signed transaction is reused.');
    }
  }, [state, fail]);

  const mint = useCallback(async () => {
    const { message, attestation } = state;
    if (!message || !attestation || !network) return;
    dispatch({ type: 'mint-requested' });
    try {
      await connectEvmWallet(injectedEvmProvider(), network);
      dispatch({ type: 'mint-sent' });
      const r = await mintOnBase(injectedEvmProvider(), network, message, attestation);
      dispatch({ type: 'minted', ...(r.txHash ? { txHash: r.txHash } : {}), alreadyMinted: r.alreadyMinted === true });
    } catch (e) {
      // A failed code download has nothing to do with the wallet, so its message is the whole advice.
      const hint = e instanceof MintCodeUnavailableError
        ? e.message
        : 'Check your wallet is on the right Base network and holds ETH for gas, then retry.';
      fail(e, 'MINT_FAILED', hint);
    }
  }, [state, network, fail]);

  const { step, attempts, intentId } = state;
  // Fetch the mint code while attestation is pending, so the mint click does not wait for it.
  useEffect(() => {
    if (step === 'attesting' && intentId) preloadMint();
  }, [step, intentId]);

  useEffect(() => {
    if (step !== 'attesting' || !intentId) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchSendStatus(fetch, intentId)
        .then((r) => {
          if (cancelled) return;
          dispatch(
            r.status === 'attested'
              ? { type: 'status', status: 'attested', message: r.message, attestation: r.attestation }
              : { type: 'status', status: 'attesting' },
          );
        })
        .catch((e: unknown) => {
          if (!cancelled) fail(e, 'STATUS_FAILED', 'Retry; the burn is already confirmed and nothing is lost.');
        });
    }, nextStatusDelay(attempts));
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [step, attempts, intentId, fail]);

  return {
    state,
    start,
    sign,
    mint,
    retry: () => { dispatch({ type: 'retry' }); },
    reset: () => { signedRef.current = null; dispatch({ type: 'reset' }); },
  };
}
