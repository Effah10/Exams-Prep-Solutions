"use client";

import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import styles from "@/components/auth/wrong-portal-alert.module.css";

type WrongPortalAlertProps = {
  message: string;
  href: string;
  linkLabel: string;
};

export function WrongPortalAlert({ message, href, linkLabel }: WrongPortalAlertProps) {
  return (
    <Alert variant="error">
      <p>{message}</p>
      <Link href={href} className={styles.link}>
        {linkLabel}
      </Link>
    </Alert>
  );
}

export function isWrongPortalError(code?: string) {
  return (
    code === "portalMismatch" ||
    code === "portalMismatchStudent" ||
    code === "portalMismatchAdmin" ||
    code === "adminOnly"
  );
}
