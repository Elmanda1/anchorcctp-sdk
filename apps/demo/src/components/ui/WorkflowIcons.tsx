import React from 'react';

interface IconProps {
  className?: string;
}

/** 26+ Circle CCTP Domains: orbital mesh rings */
export const DomainsOrbitIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    <circle cx="24" cy="24" r="18" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.5" strokeDasharray="3 3" />
    <ellipse cx="24" cy="24" rx="18" ry="7.5" transform="rotate(-24 24 24)" stroke="currentColor" strokeWidth="1.75" />
    <ellipse cx="24" cy="24" rx="18" ry="7.5" transform="rotate(24 24 24)" stroke="#60A5FA" strokeOpacity="0.7" strokeWidth="1.5" />
    <circle cx="24" cy="24" r="3.5" fill="#3E6BFF" stroke="#DCE8FF" strokeWidth="1.25" />
    <circle cx="9.5" cy="17.5" r="2.25" fill="#60A5FA" />
    <circle cx="38.5" cy="30.5" r="2.25" fill="#60A5FA" />
  </svg>
);

/** Cryptographic Proof Verification: Iris attestation crest */
export const IrisProofIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    <path
      d="M24 6L38 11.5V23C38 31.8 31.9 39.1 24 42C16.1 39.1 10 31.8 10 23V11.5L24 6Z"
      fill="#3E6BFF"
      fillOpacity="0.1"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
    <path
      d="M17.5 24.5L22 29L31 19.5"
      stroke="#DCE8FF"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="24" cy="13" r="1.5" fill="#60A5FA" />
  </svg>
);

/** Lossless 6-to-7 Decimal Scaling: precision step bridge */
export const DecimalScaleIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    <rect x="6" y="15" width="14" height="18" rx="4" fill="#3E6BFF" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.75" />
    <rect x="28" y="11" width="14" height="26" rx="4" fill="#3E6BFF" fillOpacity="0.2" stroke="#60A5FA" strokeWidth="1.75" />
    <path d="M20 24H28M25.5 21L28.5 24L25.5 27" stroke="#DCE8FF" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M10.5 24H15.5M32.5 24H37.5M35 21.5V26.5" stroke="#93C5FD" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** Soroban Forwarder Contract: hexagonal node core */
export const SorobanNodeIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    <path
      d="M24 6L39.6 15V33L24 42L8.4 33V15L24 6Z"
      fill="#3E6BFF"
      fillOpacity="0.1"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
    <path
      d="M24 14L32.7 19V29L24 34L15.3 29V19L24 14Z"
      stroke="#60A5FA"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <circle cx="24" cy="24" r="3" fill="#DCE8FF" />
    <path d="M24 6V14M39.6 15L32.7 19M39.6 33L32.7 29M24 42V34M8.4 33L15.3 29M8.4 15L15.3 19" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.25" />
  </svg>
);

/** Replay Guard & Idempotency: dual hash lock */
export const ReplayGuardIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    <rect x="9" y="19" width="22" height="20" rx="5" fill="#3E6BFF" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.75" />
    <path d="M14 19V14.5C14 11.2 16.7 8.5 20 8.5C23.3 8.5 26 11.2 26 14.5V19" stroke="#60A5FA" strokeWidth="1.75" strokeLinecap="round" />
    <circle cx="20" cy="29" r="2.75" fill="#DCE8FF" />
    <path d="M35 16L39 20M39 16L35 20" stroke="#60A5FA" strokeWidth="2" strokeLinecap="round" />
    <circle cx="37" cy="18" r="7" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.4" />
  </svg>
);

/** SEP-CCTP Ecosystem Standards: Stellar-linked spec sheet */
export const SepStandardIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    <rect x="10" y="7" width="28" height="34" rx="5" fill="#3E6BFF" fillOpacity="0.1" stroke="currentColor" strokeWidth="1.75" />
    <path d="M17 17H31M17 23H27M17 29H23" stroke="#93C5FD" strokeWidth="1.75" strokeLinecap="round" />
    <circle cx="32" cy="30" r="6.5" fill="#070C18" stroke="#60A5FA" strokeWidth="1.75" />
    <path d="M27.5 32.5L36.5 27.5" stroke="#DCE8FF" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);
