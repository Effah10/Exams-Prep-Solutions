import Link from "next/link";

import { BrandLogo } from "@/components/layouts/brand-logo";
import chrome from "@/components/layouts/public-site.module.css";
import { appConfig } from "@/lib/config";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";

const exploreLinks = [
  { href: publicRoutes.home, label: "Home" },
  { href: publicRoutes.howItWorks, label: "How it works" },
  { href: publicRoutes.subjects, label: "Subjects" },
  { href: publicRoutes.pricing, label: "Pricing" },
];

const studentLinks = [
  { href: authRoutes.login, label: "Log in" },
  { href: authRoutes.register, label: "Create an account" },
  { href: publicRoutes.faq, label: "FAQs" },
  { href: publicRoutes.contact, label: "Contact" },
];

export function PublicFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className={chrome.footer}>
      <div className={chrome.footerInner}>
        <div className={chrome.footerGrid}>
          <div className={chrome.footerBrand}>
            <span className={chrome.footerLogoPlate}>
              <BrandLogo variant="horizontal" width={176} eager />
            </span>
            <p className={chrome.footerAbout}>
              WASSCE preparation with practice questions, mock exams, clear explanations and
              learning support.
            </p>
            <p className={chrome.footerTagline}>Learn today, lead tomorrow.</p>
          </div>

          <nav aria-labelledby="footer-explore-heading">
            <p id="footer-explore-heading" className={chrome.footerHeading}>
              Explore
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
              Student access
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
            <p className={chrome.footerHeading}>Contact</p>
            <address className={chrome.footerAddress}>{appConfig.address}</address>
            <Link href={publicRoutes.contact} className={chrome.footerLink}>
              Contact us
            </Link>
          </div>
        </div>

        <div className={chrome.footerBottom}>
          <p>
            &copy; {year} Exam Prep Solutions. All rights reserved.
          </p>
          <p>Developed by {appConfig.organisation}</p>
        </div>
      </div>
    </footer>
  );
}
