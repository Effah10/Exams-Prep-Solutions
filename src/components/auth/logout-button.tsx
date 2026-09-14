"use client";

import { useFormStatus } from "react-dom";

import { logoutAction } from "@/lib/auth/actions";
import { Button } from "@/components/ui/button";

function LogoutSubmit() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="ghost" pending={pending} className="w-full sm:w-auto">
      Log out
    </Button>
  );
}

export function LogoutButton() {
  return (
    <form action={logoutAction}>
      <LogoutSubmit />
    </form>
  );
}
