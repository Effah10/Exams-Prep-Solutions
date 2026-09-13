import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function ContactForm() {
  return (
    <form className="space-y-4" aria-describedby="contact-foundation-note">
      <div>
        <Label htmlFor="name">Name</Label>
        <Input id="name" name="name" type="text" autoComplete="name" required disabled />
      </div>
      <div>
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required disabled />
      </div>
      <div>
        <Label htmlFor="message">Message</Label>
        <Textarea id="message" name="message" required disabled />
      </div>
      <Button type="submit" disabled>
        Send message
      </Button>
      <p id="contact-foundation-note" className="text-sm leading-6 text-muted">
        The contact form is a layout placeholder. Messages are not submitted yet.
      </p>
    </form>
  );
}
