import styles from "@/components/student/student-checkout.module.css";

function VisaLogo() {
  return (
    <svg viewBox="0 0 48 30" className={styles.brandLogo} role="img" aria-label="Visa">
      <rect width="48" height="30" rx="4" fill="#fff" />
      <text
        x="24"
        y="20.5"
        textAnchor="middle"
        fontFamily="Arial, Helvetica, sans-serif"
        fontSize="13"
        fontStyle="italic"
        fontWeight="900"
        fill="#1a1f71"
        letterSpacing="-0.3"
      >
        VISA
      </text>
    </svg>
  );
}

function MastercardLogo() {
  return (
    <svg viewBox="0 0 48 30" className={styles.brandLogo} role="img" aria-label="Mastercard">
      <rect width="48" height="30" rx="4" fill="#fff" />
      <circle cx="19.5" cy="15" r="8.5" fill="#eb001b" />
      <circle cx="28.5" cy="15" r="8.5" fill="#f79e1b" />
      <path d="M24 7.8a8.5 8.5 0 0 1 0 14.4a8.5 8.5 0 0 1 0-14.4z" fill="#ff5f00" />
    </svg>
  );
}

function MtnLogo() {
  return (
    <svg viewBox="0 0 48 30" className={styles.brandLogo} role="img" aria-label="MTN MoMo">
      <rect width="48" height="30" rx="4" fill="#ffcc00" />
      <ellipse cx="24" cy="15" rx="15" ry="8.5" fill="none" stroke="#1d1d1b" strokeWidth="1.6" />
      <text
        x="24"
        y="18.6"
        textAnchor="middle"
        fontFamily="Arial, Helvetica, sans-serif"
        fontSize="9.5"
        fontWeight="900"
        fill="#1d1d1b"
      >
        MTN
      </text>
    </svg>
  );
}

function TelecelLogo() {
  return (
    <svg viewBox="0 0 48 30" className={styles.brandLogo} role="img" aria-label="Telecel Cash">
      <rect width="48" height="30" rx="4" fill="#e30613" />
      <text
        x="24"
        y="18.8"
        textAnchor="middle"
        fontFamily="Arial, Helvetica, sans-serif"
        fontSize="9.5"
        fontWeight="800"
        fill="#fff"
      >
        telecel
      </text>
    </svg>
  );
}

function AirtelTigoLogo() {
  return (
    <svg viewBox="0 0 48 30" className={styles.brandLogo} role="img" aria-label="AirtelTigo Money">
      <rect width="48" height="30" rx="4" fill="#fff" />
      <text
        x="24"
        y="18"
        textAnchor="middle"
        fontFamily="Arial, Helvetica, sans-serif"
        fontSize="7.6"
        fontWeight="900"
      >
        <tspan fill="#e40000">Airtel</tspan>
        <tspan fill="#0033a1">Tigo</tspan>
      </text>
    </svg>
  );
}

export function CardBrandLogos() {
  return (
    <span className={styles.brandRow}>
      <VisaLogo />
      <MastercardLogo />
    </span>
  );
}

export function MobileMoneyBrandLogos() {
  return (
    <span className={styles.brandRow}>
      <MtnLogo />
      <TelecelLogo />
      <AirtelTigoLogo />
    </span>
  );
}
