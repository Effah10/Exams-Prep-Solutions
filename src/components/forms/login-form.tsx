import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function LoginForm() {
  return (
    <form className="space-y-4" aria-describedby="login-foundation-note">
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
          autoComplete="current-password"
          required
          disabled
        />
      </div>
      <Button type="submit" disabled className="w-full">
        Log in
      </Button>
      <p id="login-foundation-note" className="text-sm leading-6 text-muted">
        Sign-in is not connected yet. Authentication will be enabled in the next
        approved stage.
      </p>
    </form>
  );
}
