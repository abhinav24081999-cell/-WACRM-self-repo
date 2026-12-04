import { redirect } from 'next/navigation';

// Emailed password-reset links are no longer offered: an admin resets passwords (docs/password-resets.md).
// Old links land on the page that says so.
export default function ResetPasswordPage() {
  redirect('/forgot-password');
}
