import Link from "next/link";

import { BrandMark } from "@/components/layouts/brand-mark";
import { appConfig } from "@/lib/config";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";

const footerLinks = [
  { href: publicRoutes.pricing, label: "Pricing" },
  { href: publicRoutes.faq, label: "FAQ" },
  { href: publicRoutes.contact, label: "Contact" },
  { href: authRoutes.login, label: "Log in" },
];

export function PublicFooter() {
  return (
    <footer className="mt-auto border-t border-border bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-sm">
          <BrandMark />
          <p className="mt-3 text-sm leading-6 text-muted">{appConfig.description}</p>
          <p className="mt-3 text-sm text-muted">{appConfig.address}</p>
        </div>
        <nav aria-label="Footer">
          <ul className="flex flex-col gap-2">
            {footerLinks.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="text-sm font-medium text-foreground hover:text-sea-blue focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
