import { getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import { publicRoutes } from "@/lib/constants/routes";

export default async function NotFound() {
  const t = await getTranslations("common");

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="text-xl font-semibold text-foreground">{t("notFoundTitle")}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{t("notFoundDescription")}</p>
      <div className="mt-6">
        <Button href={publicRoutes.home}>{t("backHome")}</Button>
      </div>
    </main>
  );
}
