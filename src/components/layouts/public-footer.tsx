import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { BrandLogo } from "@/components/layouts/brand-logo";
import chrome from "@/components/layouts/public-site.module.css";
import { appConfig } from "@/lib/config";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";

export async function PublicFooter() {
  const t = await getTranslations("footer");
  const tNav = await getTranslations("nav");
  const year = new Date().getFullYear();

  const exploreLinks = [
    { href: publicRoutes.home, label: tNav("home") },
    { href: publicRoutes.howItWorks, label: tNav("howItWorks") },
    { href: publicRoutes.subjects, label: tNav("subjects") },
    { href: publicRoutes.pricing, label: tNav("pricing") },
  ];

  const studentLinks = [
    { href: authRoutes.login, label: tNav("login") },
    { href: authRoutes.register, label: t("createAccount") },
    { href: publicRoutes.faq, label: tNav("faq") },
    { href: publicRoutes.contact, label: tNav("contact") },
  ];

  return (
    <footer className={chrome.footer}>
      <div className={chrome.footerInner}>
        <div className={chrome.footerGrid}>
          <div className={chrome.footerBrand}>
            <span className={chrome.footerLogoPlate}>
              <BrandLogo variant="horizontal" width={176} eager />
            </span>
            <p className={chrome.footerAbout}>{t("about")}</p>
            <p className={chrome.footerTagline}>{t("tagline")}</p>
          </div>

          <nav aria-labelledby="footer-explore-heading">
            <p id="footer-explore-heading" className={chrome.footerHeading}>
              {t("explore")}
            </p>
            <ul className={chrome.footerLinks}>
              {exploreLinks.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className={chrome.footerLink}>
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <nav aria-labelledby="footer-student-heading">
            <p id="footer-student-heading" className={chrome.footerHeading}>
              {t("studentAccess")}
            </p>
            <ul className={chrome.footerLinks}>
              {studentLinks.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className={chrome.footerLink}>
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div>
            <p className={chrome.footerHeading}>{t("contact")}</p>
            <ul className={chrome.footerLinks}>
              <li>
                <a href={`mailto:${appConfig.supportEmail}`} className={chrome.footerLink}>
                  {appConfig.supportEmail}
                </a>
              </li>
              <li>
                <a href={`tel:${appConfig.supportPhoneTel}`} className={chrome.footerLink}>
                  {appConfig.supportPhoneDisplay}
                </a>
              </li>
              <li>
                <address className={chrome.footerAddress}>{appConfig.address}</address>
              </li>
              <li>
                <Link href={publicRoutes.contact} className={chrome.footerLink}>
                  {t("contactUs")}
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className={chrome.footerBottom}>
          <p>{t("copyright", { year })}</p>
          <p>{t("developedBy", { organisation: appConfig.organisation })}</p>
        </div>
      </div>
    </footer>
  );
}
