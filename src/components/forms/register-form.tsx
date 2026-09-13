import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { appConfig } from "@/lib/config";

export function RegisterForm() {
  return (
    <form className="space-y-4" aria-describedby="register-foundation-note">
      <div>
        <Label htmlFor="fullName">Full name</Label>
        <Input id="fullName" name="fullName" type="text" autoComplete="name" required disabled />
      </div>
      <div>
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required disabled />
      </div>
      <div>
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          disabled
        />
      </div>
      <Button type="submit" disabled className="w-full">
        Start {appConfig.trialDays}-day trial
      </Button>
      <p id="register-foundation-note" className="text-sm leading-6 text-muted">
        Registration is not connected yet. Account creation will be enabled in
        the authentication stage.
      </p>
    </form>
  );
}
