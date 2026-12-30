import { useMemo, useRef } from 'react';
import { ArrowDownLeftIcon, ArrowUpRightIcon, SealCheckIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { CCTP_DOMAINS } from '@anchor-cctp/core-sdk/domains';
import { loadNetworkConfig } from '../config/network';
import type { DemoNetwork } from '../wallet/evm';
import { formatRelayAmount, hookDetails, shortHash, txLink } from '../catalog/relayView';
import type { RelayDelivery } from '../../server/kv';
import { useRelayFeed } from './useRelayFeed';
import type { RelayFeedStatus } from './useRelayFeed';

const STATUS_TEXT: Record<RelayFeedStatus, string> = {
  connecting: 'Connecting to the feed.',
  live: 'Live: new deliveries appear as they arrive.',
  polling: 'Live updates unavailable, refreshing every few seconds.',
};

function domainName(id: number): string {
  return CCTP_DOMAINS[id]?.name ?? `Domain ${String(id)}`;
}

function HashLink({ domain, hash, network, label }: { domain: number; hash: string; network: DemoNetwork | null; label: string }) {
  const url = txLink(domain, hash, network);
  return (
    <div className="flex items-baseline justify-between gap-3 min-w-0">
      <dt className="text-slate-400 shrink-0">{label}</dt>
      <dd className="min-w-0 truncate font-mono">
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" className="text-[#8FB0FF] underline" title={hash}>
            {shortHash(hash)}<span className="sr-only"> (opens the explorer)</span>
          </a>
        ) : (
          <span className="text-white" title={hash}>{shortHash(hash)}</span>
        )}
      </dd>
    </div>
  );
}

/** One verified delivery. The badge states verification in words and an icon, not colour alone. */
function DeliveryItem({ delivery, network }: { delivery: RelayDelivery; network: DemoNetwork | null }) {
  const t = delivery.transfer;
  const outbound = t.direction === 'outbound';
  const Arrow = outbound ? ArrowUpRightIcon : ArrowDownLeftIcon;
  const rows = hookDetails(t.hook.metadata);
  const memo = rows.find((r) => r.label.startsWith('Memo'));
  return (
    <li className="rounded-2xl bg-slate-950/60 border border-slate-800 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-extrabold text-white">
          <Arrow className="w-4 h-4 text-[#8FB0FF]" aria-hidden="true" />
          {outbound ? 'Outbound' : 'Inbound'}
          <span className="font-mono font-bold text-slate-300">
            {formatRelayAmount(t.amount, t.direction)} USDC
          </span>
        </p>
        <p className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-bold text-emerald-200">
          <SealCheckIcon className="w-3.5 h-3.5" weight="fill" aria-hidden="true" />
          Signature verified
        </p>
      </div>
      <p className="text-xs text-slate-300">
        {domainName(t.sourceDomain)} to {domainName(t.destinationDomain)}
        {memo ? <> · {memo.label.toLowerCase()}: <span className="font-mono text-white">{memo.value}</span></> : null}
      </p>
      <dl className="text-[11px] space-y-1">
        <HashLink domain={t.sourceDomain} hash={t.sourceTxHash} network={network} label="Source tx" />
        <HashLink domain={t.destinationDomain} hash={t.settlementTxHash} network={network} label="Settlement tx" />
      </dl>
      <details className="text-[11px] group">
        <summary className="cursor-pointer font-bold text-[#8FB0FF] underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8FB0FF]">
          Hook data and transfer details
        </summary>
        <dl className="mt-2 space-y-1 font-mono">
          {rows.length === 0 && <div className="text-slate-400">No hook metadata on this transfer.</div>}
          {rows.map((r) => (
            <div key={r.label} className="flex justify-between gap-3">
              <dt className="text-slate-400 shrink-0">{r.label}</dt>
              <dd className="min-w-0 break-all text-right text-white">{r.value}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400 shrink-0">Recipient</dt>
            <dd className="min-w-0 break-all text-right text-white">{t.recipient}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400 shrink-0">Webhook id</dt>
            <dd className="min-w-0 break-all text-right text-white">{delivery.webhookId}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400 shrink-0">Received</dt>
            <dd className="text-right text-white"><time dateTime={delivery.receivedAt}>{delivery.receivedAt}</time></dd>
          </div>
        </dl>
      </details>
    </li>
  );
}

/** The feed itself, free of hooks so it renders from plain data. */
export function RelayDeliveryList({ deliveries, network, sinkUrl }: { deliveries: RelayDelivery[]; network: DemoNetwork | null; sinkUrl: string }) {
  if (deliveries.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-700 p-6 space-y-3 text-sm text-slate-300">
        <p className="font-extrabold text-white">Nothing has arrived yet.</p>
        <p>
          Point a relay route at this demo and every settled transfer it signs will show up here, checked
          against the shared secret before it is listed. In your relay config:
        </p>
        <pre className="overflow-x-auto rounded-xl bg-slate-950 border border-slate-800 p-3 text-[11px] font-mono text-slate-200">{`{ "id": "demo", "url": "${sinkUrl}", "secretEnv": "DEMO_SINK_SECRET" }`}</pre>
        <p className="text-xs text-slate-400">
          Use the same whsec_ value as this deployment&apos;s RELAY_SINK_SECRET. Unsigned or tampered webhooks are
          refused and never listed.
        </p>
      </div>
    );
  }
  return (
    <ul className="space-y-3" aria-label="Verified relay deliveries, newest first">
      {deliveries.map((d) => <DeliveryItem key={d.webhookId} delivery={d} network={network} />)}
    </ul>
  );
}

/** Live view of what a relay delivered to this demo's webhook sink. */
export function RelayPanel() {
  const network = useMemo<DemoNetwork | null>(() => {
    try { return loadNetworkConfig().network; } catch { return null; }
  }, []);
  const sectionRef = useRef<HTMLElement>(null);
  const { deliveries, status, error } = useRelayFeed(sectionRef);
  const sinkUrl = `${typeof window === 'undefined' ? '' : window.location.origin}/api/relay/sink`;

  return (
    <section ref={sectionRef} id="relay" aria-labelledby="relay-heading" className="py-16 lg:py-24 relative w-full">
      <div className="w-full max-w-[1700px] mx-auto px-6 sm:px-10 lg:px-16 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
        <div className="lg:col-span-4 space-y-4">
          <p className="font-mono text-xs font-bold uppercase tracking-[0.3em] text-[#6B93FF]">Relay</p>
          <h2 id="relay-heading" className="text-4xl xl:text-5xl font-black text-white tracking-tighter leading-[0.95]">
            Settled transfers, as your anchor hears about them
          </h2>
          <p className="text-slate-400 text-sm font-medium leading-relaxed">
            The relay signs each settled transfer and posts it to your webhook. This is a webhook of ours:
            it checks the signature, then lists what it accepted, hook data decoded.
          </p>
          <p role="status" aria-live="polite" className="text-xs font-mono text-slate-300">{STATUS_TEXT[status]}</p>
        </div>
        <div className="lg:col-span-8 rounded-2xl overflow-hidden bg-[#060911]/95 border border-emerald-500/25">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-slate-950/90 border-b border-white/10">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${status === 'live' ? 'bg-emerald-400' : status === 'polling' ? 'bg-amber-400' : 'bg-slate-500'}`}
              />
              <span className="font-mono text-xs font-bold text-slate-200">POST /api/relay/sink</span>
            </div>
            <span className="rounded-md bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
              {deliveries.length} verified
            </span>
          </div>
          <div className="p-6 space-y-4">
            {error && (
              <p role="alert" className="flex items-start gap-1.5 rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-[11px] font-mono text-rose-300">
                <WarningCircleIcon className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                {error}
              </p>
            )}
            <RelayDeliveryList deliveries={deliveries} network={network} sinkUrl={sinkUrl} />
          </div>
        </div>
      </div>
    </section>
  );
}
