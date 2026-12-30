import { useEffect, useMemo, useState } from 'react';
import { CheckCircleIcon, CircleIcon, WarningCircleIcon, ArrowsClockwiseIcon, MinusCircleIcon } from '@phosphor-icons/react';
import type { WalletState } from '../wallet/freighter';
import { loadNetworkConfig } from '../config/network';
import { baseExplorerTxUrl, connectEvmWallet, evmChainFor, injectedEvmProvider } from '../wallet/evm';
import {
  MEMO_MAX_CHARS,
  describePreview,
  isBusyStep,
  outboundRows,
  type OutboundRowId,
  type OutboundRowStatus,
  type OutboundState,
} from '../catalog/outboundMachine';
import { useOutboundFlow } from './useOutboundFlow';

interface OutboundPanelProps {
  wallet: WalletState;
  onConnectWallet: () => void;
}

const LABELS: Record<OutboundRowId, string> = {
  approve: 'Approve USDC',
  burn: 'Burn on Stellar',
  attest: 'Circle attestation',
  mint: 'Mint on Base',
};

const INPUT =
  'w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-mono text-white focus:ring-2 focus:ring-[#3E6BFF] focus:border-[#3E6BFF] outline-none transition-all disabled:opacity-50';
const LABEL = 'text-[11px] font-bold text-slate-400 uppercase tracking-wider';
const BUTTON =
  'w-full py-3.5 rounded-xl bg-[#2553E8] hover:bg-[#1E45C9] text-white font-extrabold text-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8FB0FF]';

function stellarTxUrl(network: 'testnet' | 'mainnet', hash: string): string {
  return `https://stellar.expert/explorer/${network === 'mainnet' ? 'public' : 'testnet'}/tx/${hash}`;
}

function shortHash(h: string): string {
  return h.length > 18 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h;
}

function StatusIcon({ status }: { status: OutboundRowStatus }) {
  const cls = 'w-5 h-5 shrink-0';
  if (status === 'done') return <CheckCircleIcon className={`${cls} text-emerald-400`} weight="fill" aria-hidden="true" />;
  if (status === 'active') return <ArrowsClockwiseIcon className={`${cls} text-[#8FB0FF] animate-spin`} aria-hidden="true" />;
  if (status === 'skipped') return <MinusCircleIcon className={`${cls} text-slate-500`} aria-hidden="true" />;
  return <CircleIcon className={`${cls} text-slate-600`} aria-hidden="true" />;
}

const STATUS_TEXT: Record<OutboundRowStatus, string> = {
  done: 'done',
  active: 'in progress',
  skipped: 'not needed, allowance is enough',
  pending: 'waiting',
};

function rowHash(
  id: OutboundRowId,
  s: OutboundState,
  net: 'testnet' | 'mainnet',
): { hash: string; url: string } | null {
  if (id === 'approve' && s.approveTxHash) return { hash: s.approveTxHash, url: stellarTxUrl(net, s.approveTxHash) };
  if (id === 'burn' && s.burnTxHash) return { hash: s.burnTxHash, url: stellarTxUrl(net, s.burnTxHash) };
  if (id === 'mint' && s.mintTxHash) return { hash: s.mintTxHash, url: baseExplorerTxUrl(net, s.mintTxHash) };
  return null;
}

function liveMessage(s: OutboundState): string {
  switch (s.step) {
    case 'initiating': return 'Preparing the transaction.';
    case 'awaiting-approve-signature': return 'Ready: sign the approve in Freighter.';
    case 'submitting-approve': return 'Submitting the approve to Stellar.';
    case 'awaiting-burn-signature': return 'Ready: sign the burn in Freighter.';
    case 'submitting-burn': return 'Submitting the burn to Stellar.';
    case 'attesting': return `Waiting for Circle's attestation (check ${String(s.attempts + 1)}).`;
    case 'attested': return 'Attestation ready. Mint on Base from your EVM wallet.';
    case 'awaiting-mint-signature': return 'Connecting your EVM wallet.';
    case 'minting': return 'Confirm the mint in your EVM wallet.';
    case 'minted': return s.alreadyMinted ? 'Already minted on Base.' : 'Minted on Base. Transfer complete.';
    case 'error': return 'Something went wrong.';
    default: return '';
  }
}

/** Bridge Kit style outbound transfer: Stellar (Freighter) to Base (user's EVM wallet). */
export function OutboundPanel({ wallet, onConnectWallet }: OutboundPanelProps) {
  const config = useMemo(() => {
    try { return loadNetworkConfig(); } catch { return null; }
  }, []);
  const network = config?.network ?? null;
  const flow = useOutboundFlow(wallet.address, network);
  const { state } = flow;
  const [amount, setAmount] = useState('');
  const [recipient, setRecipient] = useState('');
  const [memo, setMemo] = useState('');
  const [evmNote, setEvmNote] = useState<string | null>(null);

  // Prefill the recipient from an already-approved EVM account (no wallet prompt).
  useEffect(() => {
    const provider = injectedEvmProvider();
    if (!provider) return;
    let cancelled = false;
    provider
      .request({ method: 'eth_accounts' })
      .then((a) => {
        const first = Array.isArray(a) ? (a[0] as unknown) : undefined;
        if (!cancelled && typeof first === 'string') setRecipient((prev) => prev || first);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const editable = state.step === 'idle' || state.step === 'error';
  const busy = isBusyStep(state.step);
  const rows = outboundRows(state);
  const preview = state.preview ? describePreview(state.preview) : null;
  const baseChain = network ? evmChainFor(network) : null;
  const signStep = state.step === 'awaiting-approve-signature' || state.step === 'awaiting-burn-signature';

  const pickEvmWallet = async () => {
    if (!network) return;
    try {
      const { address } = await connectEvmWallet(injectedEvmProvider(), network);
      setRecipient(address);
      setEvmNote(null);
    } catch (e) {
      setEvmNote(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section id="send" aria-labelledby="send-heading" className="py-16 lg:py-24 relative w-full">
      <div className="w-full max-w-[1700px] mx-auto px-6 sm:px-10 lg:px-16 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
        <div className="lg:col-span-4 space-y-4">
          <p className="font-mono text-xs font-bold uppercase tracking-[0.3em] text-[#6B93FF]">Stellar to Base</p>
          <h2 id="send-heading" className="text-4xl xl:text-5xl font-black text-white tracking-tighter leading-[0.95]">
            Send USDC to Base
          </h2>
          <p className="text-slate-400 text-sm font-medium leading-relaxed">
            Approve (only if needed), burn on Stellar with Freighter, wait for Circle&apos;s attestation, then mint
            on Base from your own EVM wallet. The demo server never holds a key.
          </p>
        </div>

        <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-12 gap-6 items-stretch">
          <div className="md:col-span-7 rounded-3xl bg-[#0B1120]/94 border border-[#6B93FF]/25 p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
              <span className="font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-[#8FB0FF]">
                Outbound Burn
              </span>
              <span className="rounded-full bg-[#2553E8]/20 border border-[#6B93FF]/30 px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#8FB0FF]">
                Stellar → {baseChain ? baseChain.name : 'Base'}
              </span>
            </div>
            {!config && (
              <p role="alert" className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs font-mono text-amber-300">
                Network config invalid: copy apps/demo/.env.testnet.example to apps/demo/.env and restart the dev server.
              </p>
            )}
            <div className="space-y-1.5">
              <label htmlFor="send-amount" className={LABEL}>Amount (USDC, up to 7 decimals)</label>
              <input id="send-amount" inputMode="decimal" autoComplete="off" placeholder="10.5" value={amount}
                onChange={(e) => { setAmount(e.target.value); }} disabled={!editable} className={INPUT} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="send-recipient" className={LABEL}>
                Base recipient{baseChain ? ` (${baseChain.name})` : ''}
              </label>
              <input id="send-recipient" autoComplete="off" spellCheck={false} placeholder="0x…" value={recipient}
                onChange={(e) => { setRecipient(e.target.value); }} disabled={!editable} className={`${INPUT} text-xs`} />
              <button type="button" onClick={() => { void pickEvmWallet(); }} disabled={!editable || !network}
                className="text-[11px] font-bold text-[#8FB0FF] underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[#8FB0FF]">
                Use my EVM wallet
              </button>
              {evmNote && <p role="alert" className="text-[11px] font-mono text-amber-300">{evmNote}</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="send-memo" className={LABEL}>Memo (optional)</label>
              <input id="send-memo" autoComplete="off" maxLength={MEMO_MAX_CHARS} value={memo}
                onChange={(e) => { setMemo(e.target.value); }} disabled={!editable} aria-describedby="send-memo-hint" className={INPUT} />
              <p id="send-memo-hint" className="text-[11px] font-mono text-slate-400">
                {memo.length}/{MEMO_MAX_CHARS} characters, carried in the CCTP hook data.
              </p>
            </div>

            {preview && (
              <dl aria-label="Transfer preview" className="rounded-xl bg-slate-950/60 border border-slate-800 px-3 py-2 text-[11px] font-mono space-y-1">
                <div className="flex justify-between gap-2"><dt className="text-slate-400">You send</dt><dd className="text-white font-bold">{preview.sendAmount} USDC</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-slate-400">Dust kept on Stellar</dt><dd className="text-white font-bold">{preview.dust} USDC</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-slate-400">Max fee ({preview.feeBps} bps)</dt><dd className="text-white font-bold">{preview.maxFee} USDC</dd></div>
              </dl>
            )}

            {!wallet.connected ? (
              <button type="button" className={BUTTON} onClick={onConnectWallet}>Connect Freighter</button>
            ) : signStep ? (
              <button type="button" className={BUTTON} onClick={() => { void flow.sign(); }}>
                {state.step === 'awaiting-approve-signature' ? 'Approve in Freighter' : 'Burn in Freighter'}
              </button>
            ) : state.step === 'attested' ? (
              <button type="button" className={BUTTON} onClick={() => { void flow.mint(); }}>Mint on Base</button>
            ) : state.step === 'minted' ? (
              <button type="button" className={BUTTON} onClick={() => { flow.reset(); }}>Send another</button>
            ) : state.step === 'error' ? (
              <button type="button" className={BUTTON} onClick={() => {
                if (state.resumeStep === 'idle') flow.reset(); else flow.retry();
              }}>
                {state.resumeStep === 'idle' ? 'Start over' : 'Try again'}
              </button>
            ) : state.step === 'idle' ? (
              <button type="button" className={BUTTON} disabled={!network}
                onClick={() => { void flow.start({ amount, recipient, memo }); }}>
                Preview transfer
              </button>
            ) : (
              <button type="button" className={BUTTON} disabled>
                {busy && <ArrowsClockwiseIcon className="w-4 h-4 animate-spin" aria-hidden="true" />}
                Working…
              </button>
            )}
          </div>

          <div className="md:col-span-5 rounded-3xl bg-[#070B14]/90 border border-slate-800/90 p-6 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
                <h3 className="text-lg font-extrabold text-white tracking-tight">Execution Rail</h3>
                <span className="font-mono text-[11px] text-slate-400">4 steps</span>
              </div>
              <ol className="relative space-y-4 before:absolute before:left-[9px] before:top-2 before:bottom-2 before:w-px before:bg-slate-800">
                {rows.map((row, idx) => {
                  const link = network && baseChain ? rowHash(row.id, state, network) : null;
                  return (
                    <li key={row.id} className="relative flex items-start gap-3.5 pl-0.5">
                      <span className="relative z-10 rounded-full bg-[#070B14]">
                        <StatusIcon status={row.status} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm font-extrabold ${row.status === 'pending' ? 'text-slate-400' : 'text-white'}`}>
                          <span className="font-mono text-[11px] text-slate-500 mr-1.5">0{idx + 1}</span>
                          {LABELS[row.id]} <span className="sr-only">: {STATUS_TEXT[row.status]}</span>
                        </p>
                        {link && (
                          <a href={link.url} target="_blank" rel="noopener noreferrer"
                            className="block truncate text-[11px] font-mono text-[#8FB0FF] underline">
                            {shortHash(link.hash)}
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
            <div className="space-y-2 pt-3 border-t border-slate-800/80">
              <p role="status" aria-live="polite" className="text-xs font-mono text-slate-300 min-h-[1.25rem]">
                {liveMessage(state) || 'Ready for transfer details.'}
              </p>
              {state.step === 'error' && state.error && (
                <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-[11px] font-mono text-rose-300 space-y-1">
                  <p className="flex items-start gap-1.5 font-bold">
                    <WarningCircleIcon className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                    {state.error.code}: {state.error.message}
                  </p>
                  {state.error.remediation !== state.error.message && <p className="text-rose-200/80">{state.error.remediation}</p>}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
